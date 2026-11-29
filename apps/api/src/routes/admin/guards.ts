import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { adminSessions, adminUsers } from "../../db/schema.js";
import { findAgentByTokenHash } from "../../lib/admin/accounts.js";
import { errorBody } from "../../lib/errors.js";
import { isLoopbackAddress } from "../../lib/loopback.js";
import { safeEqual } from "../../lib/session-token.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { ADMIN_AGENT_TOKEN_HEADER, ADMIN_CSRF_COOKIE, ADMIN_CSRF_HEADER, ADMIN_SESSION_COOKIE, ADMIN_SESSION_IDLE_MS, hashAdminToken } from "../../lib/admin/session.js";

/** Auftrag E7-01 §1: bis `ADMIN_TOTP_KEY` gesetzt ist, antworten ALLE `/api/admin/*`-Routen 503. */
export function requireAdminConfigured(config: Config) {
  return async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!config.ADMIN_TOTP_KEY) {
      reply.status(503).send(errorBody("not_configured", "Admin-Backend ist noch nicht eingerichtet (ADMIN_TOTP_KEY fehlt)."));
    }
  };
}

function unauthorized(reply: FastifyReply): void {
  reply.status(401).send(errorBody("unauthorized", "Admin-Anmeldung erforderlich."));
}

/**
 * Prüft die Inhaber-Sitzung (Auftrag E7-01 §1): Cookie vorhanden, Hash bekannt,
 * absolute Laufzeit (`expires_at`) und Leerlaufgrenze (`last_seen_at` +30min)
 * nicht überschritten. Bei Erfolg wird `last_seen_at` verlängert (Sliding-
 * Idle-Timeout, analog `sessions.last_seen_at` in `lib/events.ts`) und
 * `request.adminSession` gesetzt.
 */
async function authenticateOwnerSession(db: Db, request: FastifyRequest, reply: FastifyReply, token: string): Promise<void> {
  const tokenHash = hashAdminToken(token);
  const [session] = await db.select().from(adminSessions).where(eq(adminSessions.tokenHash, tokenHash)).limit(1);
  const now = new Date();
  if (!session || session.expiresAt.getTime() <= now.getTime() || session.lastSeenAt.getTime() + ADMIN_SESSION_IDLE_MS <= now.getTime()) {
    reply.status(401).send(errorBody("unauthorized", "Admin-Sitzung ungültig oder abgelaufen."));
    return;
  }
  const [user] = await db.select({ id: adminUsers.id, username: adminUsers.username }).from(adminUsers).where(eq(adminUsers.id, session.adminUserId)).limit(1);
  if (!user) {
    reply.status(401).send(errorBody("unauthorized", "Admin-Sitzung ungültig."));
    return;
  }
  await db.update(adminSessions).set({ lastSeenAt: now }).where(eq(adminSessions.id, session.id));
  request.adminSession = { sessionId: session.id, adminUserId: session.adminUserId, username: user.username, role: "owner" };
}

/**
 * Prüft den Agentenzugang (Auftrag E7-01e §3): Header `x-simeas-admin-token` gegen den
 * gespeicherten Hash - ohne Sitzung/Cookie/CSRF, dafür NUR über die echte Socket-Adresse
 * (`request.socket.remoteAddress`, nie `request.ip` - Fastify läuft mit `trustProxy: true`,
 * `server.ts`, und würde sonst einem von nginx durchgereichten, gefälschten
 * `X-Forwarded-For`-Header vertrauen).
 *
 * WICHTIG, live am 23.09.2026 gefunden (siehe Bericht E7-01e Abschnitt 10): dieser
 * Socket-Check allein reicht NICHT, um den Agentenzugang aus dem Internet zu sperren -
 * nginx proxyt `/api/` lokal an `127.0.0.1:3100`/`3110` (ADR-001), die Gegenstelle des
 * Node-Prozesses ist für JEDE öffentlich hereingekommene Anfrage deshalb strukturell immer
 * `127.0.0.1` (nginx selbst), nicht der ursprüngliche Client - unabhängig von
 * `X-Forwarded-For`. Der eigentliche Schutz gegen öffentliche Erreichbarkeit sitzt deshalb
 * auf nginx-Ebene: `deploy/nginx/simeas.org.conf` entfernt den Header
 * `x-simeas-admin-token` auf beiden öffentlichen `/api/`-Blocks
 * (`proxy_set_header x-simeas-admin-token "";`) - der Header erreicht diese Funktion für
 * eine über `simeas.org`/`test.simeas.org` hereingekommene Anfrage nie. Der Socket-Check
 * hier ist die zweite Verteidigungslinie (schützt z. B., falls `HOST` je versehentlich auf
 * `0.0.0.0` gesetzt würde) - bei einer künftigen Änderung an der nginx-Konfiguration muss
 * diese Kopplung erhalten bleiben, sonst greift nur noch diese (dann unwirksame) Zeile.
 *
 * Ein Fehlversuch (nicht-loopback, kein Agentenzugang eingerichtet, falsches Token)
 * antwortet immer mit demselben generischen 401 ohne Details und wird protokolliert
 * (`admin.agent_auth_failed`); ein Erfolg wird NICHT protokolliert (sonst würde jeder
 * einzelne gelesene Admin-Aufruf das Änderungsprotokoll fluten) - die eigentlichen
 * Aktionen des Agenten sind über `actorRole` an ihren jeweiligen `admin_audit`-Einträgen
 * erkennbar (`settings.update`, `ticket.block`, ...).
 */
/**
 * Auftrag E7-02 Punkt 0: zweite, von nginx unabhängige Verteidigungslinie zum Socket-Check
 * oben. E7-01e Abschnitt 5 hat gezeigt, dass `request.socket.remoteAddress` allein eine
 * öffentlich hereingekommene Anfrage nicht von einer echten lokalen Anfrage unterscheiden
 * kann, weil nginx `/api/` lokal proxyt - der eigentliche Schutz sitzt in
 * `deploy/nginx/simeas.org.conf` (`proxy_set_header x-simeas-admin-token "";` auf beiden
 * öffentlichen vhosts). Diese Prüfung hängt nicht von jener nginx-Konfiguration ab: eine
 * direkt an den Node-Prozess gerichtete Anfrage, die trotzdem einen
 * Weiterleitungs-Header trägt (`x-forwarded-for`/`x-forwarded-host`/`x-forwarded-proto`/
 * `x-real-ip`), kann strukturell nicht direkt von der Maschine selbst stammen (ein lokaler
 * Aufrufer hat keinen Grund, einen dieser Header zu setzen) und wird verworfen, auch wenn
 * die Socket-Adresse loopback ist - z. B. falls ein künftiger lokaler Reverse-Proxy diese
 * Header setzt, ohne den Agenten-Header selbst zu entfernen.
 */
const AGENT_FORWARDING_HEADER_NAMES = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"] as const;

function hasForwardingHeader(request: FastifyRequest): boolean {
  return AGENT_FORWARDING_HEADER_NAMES.some((name) => request.headers[name] !== undefined);
}

async function authenticateAgentToken(db: Db, request: FastifyRequest, reply: FastifyReply, token: string): Promise<void> {
  if (!isLoopbackAddress(request.socket.remoteAddress)) {
    await insertAudit(db, { adminUserId: null, actorRole: "agent", action: "admin.agent_auth_failed", reason: "nicht loopback" });
    unauthorized(reply);
    return;
  }
  if (hasForwardingHeader(request)) {
    await insertAudit(db, { adminUserId: null, actorRole: "agent", action: "admin.agent_auth_failed", reason: "Weiterleitungs-Header vorhanden" });
    unauthorized(reply);
    return;
  }

  const agent = await findAgentByTokenHash(db, hashAdminToken(token));
  if (!agent) {
    await insertAudit(db, { adminUserId: null, actorRole: "agent", action: "admin.agent_auth_failed", reason: "ungültiges oder fehlendes Token" });
    unauthorized(reply);
    return;
  }

  request.adminSession = { sessionId: null, adminUserId: agent.id, username: agent.username, role: "agent" };
}

/**
 * Vereinigt Inhaber- (Cookie) und Agentenauthentifizierung (Header) hinter einem
 * gemeinsamen `preHandler` (Auftrag E7-01e §3): ein Sitzungscookie hat Vorrang, sonst
 * greift der Token-Header. Ohne beides: generisches 401 (wie zuvor).
 */
export function requireAdminAuth(db: Db) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const sessionCookie = request.cookies[ADMIN_SESSION_COOKIE];
    if (sessionCookie) {
      await authenticateOwnerSession(db, request, reply, sessionCookie);
      return;
    }

    const tokenHeader = request.headers[ADMIN_AGENT_TOKEN_HEADER];
    if (typeof tokenHeader === "string" && tokenHeader.length > 0) {
      await authenticateAgentToken(db, request, reply, tokenHeader);
      return;
    }

    unauthorized(reply);
  };
}

function requestOrigin(request: FastifyRequest): string | undefined {
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    return origin;
  }
  const referer = request.headers.referer;
  if (typeof referer === "string" && referer.length > 0) {
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Auftrag E7-01 §1: Origin-/Referer-Prüfung gegen `PUBLIC_BASE_URL`, für alle
 * zustandsändernden Admin-Routen (auch Login). Auftrag E7-01e §3: der Agentenzugang hat
 * keinen Browserpfad ("ohne CSRF") - für ihn greift ausschließlich Loopback+Token
 * (`requireAdminAuth`, bereits gelaufen und setzt `request.adminSession.role`, bevor diese
 * Funktion als nachfolgender `preHandler` ausgeführt wird). Auf den Login-Routen (noch kein
 * `adminSession`) bleibt die Prüfung unverändert scharf.
 */
export function verifyOrigin(config: Config) {
  const expected = new URL(config.PUBLIC_BASE_URL).origin;
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.adminSession?.role === "agent") {
      return;
    }
    const origin = requestOrigin(request);
    if (!origin || origin !== expected) {
      reply.status(403).send(errorBody("forbidden", "Ungültiger Origin."));
    }
  };
}

/**
 * Auftrag E7-01 §1: Double-Submit-Token-Header `x-simeas-csrf` gegen das nicht-httpOnly
 * CSRF-Cookie. Auftrag E7-01e §3: übersprungen für den Agentenzugang (kein Cookie, siehe
 * `verifyOrigin` oben - derselbe Grund).
 */
export function verifyCsrf() {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.adminSession?.role === "agent") {
      return;
    }
    const cookieValue = request.cookies[ADMIN_CSRF_COOKIE];
    const headerRaw = request.headers[ADMIN_CSRF_HEADER];
    const headerValue = typeof headerRaw === "string" ? headerRaw : undefined;
    if (!cookieValue || !headerValue || !safeEqual(cookieValue, headerValue)) {
      reply.status(403).send(errorBody("forbidden", "CSRF-Prüfung fehlgeschlagen."));
    }
  };
}

/**
 * Auftrag E7-04 §3: die Agentenschnittstelle der Analyse-Warteschlange (`POST
 * /api/admin/analysis/claim`, `.../result`, `.../fail`) ist explizit als "(agent, loopback)"
 * beschrieben - ein claimender/abliefernder Aufruf ist eine Automatisierungsaktion, keine
 * Dashboard-Handlung des Inhabers. `requireAdminAuth` hat den Agentenzugang bereits über
 * Loopback+Token geprüft (`authenticateAgentToken` oben); dieser zusätzliche `preHandler`
 * lehnt lediglich eine (technisch mögliche, aber hier bewusst nicht vorgesehene) Inhaber-
 * Cookie-Sitzung auf denselben drei Routen ab.
 */
export function requireAgentRole() {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.adminSession?.role !== "agent") {
      reply.status(403).send(errorBody("forbidden", "Nur für den Agentenzugang."));
    }
  };
}

/**
 * Umkehrung von `requireAgentRole` (Auftrag E8-10b §2): `POST /api/admin/tickets/test` ist
 * ausschließlich eine Handlung des Inhabers (eigene Hotline-Tests, außerhalb der öffentlichen
 * Tageskontingente) - der Agentenzugang bekommt hier bewusst ein generisches 403, keine eigene
 * Testticket-Berechtigung.
 */
export function requireOwnerRole() {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.adminSession?.role !== "owner") {
      reply.status(403).send(errorBody("forbidden", "Nur für den Inhaberzugang."));
    }
  };
}
