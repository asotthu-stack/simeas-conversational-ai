import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { adminPendingLogins, adminRecoveryCodes, adminSessions, adminUsers } from "../../db/schema.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { matchRecoveryCodeHash } from "../../lib/admin/accounts.js";
import { dummyPasswordHash, verifyPassword } from "../../lib/admin/passwords.js";
import {
  ADMIN_COOKIE_OPTIONS,
  ADMIN_CSRF_COOKIE,
  ADMIN_CSRF_COOKIE_OPTIONS,
  ADMIN_PENDING_LOGIN_TTL_MS,
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  generateAdminToken,
  hashAdminToken,
  truncateUserAgent,
} from "../../lib/admin/session.js";
import { verifyTotpCode } from "../../lib/admin/totp.js";
import { decryptTotpSecret } from "../../lib/admin/crypto.js";
import { requireAdminTotpKey } from "../../lib/admin/accounts.js";
import { errorBody } from "../../lib/errors.js";
import { hashIp } from "../../lib/tickets.js";
import { verifyOrigin } from "./guards.js";

const FAILED_ATTEMPT_LIMIT = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

const LoginBodySchema = z.object({ username: z.string().min(1), password: z.string().min(1) });
const TotpBodySchema = z
  .object({ pendingToken: z.string().min(1), code: z.string().min(1).optional(), recoveryCode: z.string().min(1).optional() })
  .refine((data) => Boolean(data.code) !== Boolean(data.recoveryCode), { message: "Entweder code oder recoveryCode angeben, nicht beides." });

const LOGIN_RATE_LIMIT = { max: 10, timeWindow: "1 minute" };

function genericLoginError(reply: FastifyReply): void {
  // Auftrag E7-01 §1: "einheitliche Fehlermeldung ohne Hinweis, ob Benutzer existiert".
  reply.status(401).send(errorBody("invalid_credentials", "Benutzername, Passwort oder Code ungültig."));
}

async function registerFailedAttempt(deps: RouteDeps, adminUserId: string, currentFailedAttempts: number): Promise<void> {
  const nextAttempts = currentFailedAttempts + 1;
  const locked = nextAttempts >= FAILED_ATTEMPT_LIMIT;
  await deps.db
    .update(adminUsers)
    .set({ failedAttempts: locked ? 0 : nextAttempts, lockedUntil: locked ? new Date(Date.now() + LOCKOUT_MS) : null })
    .where(eq(adminUsers.id, adminUserId));
  if (locked) {
    await insertAudit(deps.db, { adminUserId, actorRole: "owner", action: "admin.locked", reason: "5 Fehlversuche in Folge" });
  }
}

/** Öffentliche Login-Kette (Auftrag E7-01 §1): kein `requireAdminSession`, aber Origin-Prüfung + IP-Rate-Limit. */
export function registerAdminAuthPublicRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { db, config } = deps;

  app.post(
    "/api/admin/login",
    { preHandler: [verifyOrigin(config)], config: { rateLimit: LOGIN_RATE_LIMIT } },
    async (request, reply) => {
      const parsed = LoginBodySchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
        return;
      }
      const ipHash = hashIp(request.ip);
      const [user] = await db.select().from(adminUsers).where(eq(adminUsers.username, parsed.data.username)).limit(1);

      // Auftrag E7-01e §4: der Agentenzugang (role="agent", kein password_hash) kann über
      // diese Route nie erfolgreich sein - derselbe generische Pfad wie "Benutzername
      // unbekannt" (Enumeration-Schutz, verrät nicht, ob ein Agentenzugang existiert).
      if (!user || user.role !== "owner") {
        // Zeitkonstantes Verhalten: gegen einen festen Dummy-Hash prüfen statt sofort abzulehnen.
        await verifyPassword(await dummyPasswordHash(), parsed.data.password);
        await insertAudit(db, { adminUserId: null, actorRole: "owner", action: "admin.login_failed", reason: "unbekannter Benutzername", ipHash });
        genericLoginError(reply);
        return;
      }

      if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
        await insertAudit(db, { adminUserId: user.id, actorRole: "owner", action: "admin.login_failed", reason: "Konto gesperrt", ipHash });
        genericLoginError(reply);
        return;
      }

      // user.passwordHash ist für role="owner" nie NULL (DB-Constraint admin_users_role_auth_kind_chk, db/schema.ts).
      const passwordOk = await verifyPassword(user.passwordHash!, parsed.data.password);
      if (!passwordOk) {
        await registerFailedAttempt(deps, user.id, user.failedAttempts);
        await insertAudit(db, { adminUserId: user.id, actorRole: "owner", action: "admin.login_failed", reason: "falsches Passwort", ipHash });
        genericLoginError(reply);
        return;
      }

      const pendingToken = generateAdminToken();
      await db.insert(adminPendingLogins).values({
        adminUserId: user.id,
        tokenHash: hashAdminToken(pendingToken),
        expiresAt: new Date(Date.now() + ADMIN_PENDING_LOGIN_TTL_MS),
      });
      reply.send({ ok: true, pendingToken, expiresAt: new Date(Date.now() + ADMIN_PENDING_LOGIN_TTL_MS).toISOString() });
    },
  );

  app.post(
    "/api/admin/login/totp",
    { preHandler: [verifyOrigin(config)], config: { rateLimit: LOGIN_RATE_LIMIT } },
    async (request, reply) => {
      const parsed = TotpBodySchema.safeParse(request.body);
      if (!parsed.success) {
        reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
        return;
      }
      const ipHash = hashIp(request.ip);
      const pendingTokenHash = hashAdminToken(parsed.data.pendingToken);
      const [pending] = await db.select().from(adminPendingLogins).where(eq(adminPendingLogins.tokenHash, pendingTokenHash)).limit(1);
      if (!pending || pending.expiresAt.getTime() <= Date.now()) {
        genericLoginError(reply);
        return;
      }
      const [user] = await db.select().from(adminUsers).where(eq(adminUsers.id, pending.adminUserId)).limit(1);
      if (!user) {
        genericLoginError(reply);
        return;
      }
      if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
        genericLoginError(reply);
        return;
      }

      let success = false;
      let auditAction = "admin.login_totp_failed";

      if (parsed.data.code) {
        const totpKey = requireAdminTotpKey(config);
        // user.totpSecretEncrypted ist für role="owner" nie NULL (siehe passwordHash oben);
        // /api/admin/login legt adminPendingLogins nur für Inhaber-Konten an.
        const secret = decryptTotpSecret(user.totpSecretEncrypted!, totpKey);
        const matchedStep = verifyTotpCode(parsed.data.code, secret);
        // Auftrag E7-01 §1: "Wiederverwendung desselben Codes verhindert" - derselbe Zeitschritt
        // darf nicht zweimal akzeptiert werden, auch wenn der Code selbst noch im ±1-Fenster läge.
        if (matchedStep !== null && matchedStep !== user.totpLastStep) {
          await db.update(adminUsers).set({ totpLastStep: matchedStep }).where(eq(adminUsers.id, user.id));
          success = true;
          auditAction = "admin.login_success";
        }
      } else if (parsed.data.recoveryCode) {
        const codeHash = matchRecoveryCodeHash(parsed.data.recoveryCode);
        const [recovery] = await db
          .select()
          .from(adminRecoveryCodes)
          .where(and(eq(adminRecoveryCodes.adminUserId, user.id), eq(adminRecoveryCodes.codeHash, codeHash), isNull(adminRecoveryCodes.usedAt)))
          .limit(1);
        if (recovery) {
          await db.update(adminRecoveryCodes).set({ usedAt: new Date() }).where(eq(adminRecoveryCodes.id, recovery.id));
          success = true;
          auditAction = "admin.login_success_recovery";
        }
      }

      if (!success) {
        await registerFailedAttempt(deps, user.id, user.failedAttempts);
        await insertAudit(db, { adminUserId: user.id, actorRole: "owner", action: auditAction, ipHash });
        genericLoginError(reply);
        return;
      }

      await db.delete(adminPendingLogins).where(eq(adminPendingLogins.id, pending.id));
      await db.update(adminUsers).set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(adminUsers.id, user.id));

      const sessionToken = generateAdminToken();
      const csrfToken = generateAdminToken();
      await db.insert(adminSessions).values({
        adminUserId: user.id,
        tokenHash: hashAdminToken(sessionToken),
        expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_MS),
        ipHash,
        userAgent: truncateUserAgent(typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : undefined) ?? undefined,
      });
      await insertAudit(db, { adminUserId: user.id, actorRole: "owner", action: auditAction, ipHash });

      reply.setCookie(ADMIN_SESSION_COOKIE, sessionToken, ADMIN_COOKIE_OPTIONS);
      reply.setCookie(ADMIN_CSRF_COOKIE, csrfToken, ADMIN_CSRF_COOKIE_OPTIONS);
      reply.send({ ok: true, username: user.username });
    },
  );
}

/** Geschützte Konto-Routen (Auftrag E7-01 §1): innerhalb der `requireAdminAuth`-Gruppe registriert. */
export function registerAdminAuthProtectedRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { db, config } = deps;

  app.post("/api/admin/logout", { preHandler: [verifyOrigin(config)] }, async (request, reply) => {
    // Auftrag E7-01e §3: der Agentenzugang hat keine Sitzung (sessionId === null) - nichts zu
    // löschen, kein Audit-Eintrag (ein no-op-Logout ist keine Aktion). Cookies werden trotzdem
    // geräumt (harmlos, der Agent hat ohnehin nie welche gesetzt bekommen).
    if (request.adminSession?.sessionId) {
      await db.delete(adminSessions).where(eq(adminSessions.id, request.adminSession.sessionId));
      await insertAudit(db, { adminUserId: request.adminSession.adminUserId, actorRole: request.adminSession.role, action: "admin.logout" });
    }
    reply.clearCookie(ADMIN_SESSION_COOKIE, { path: "/api/admin" });
    // Path muss exakt zum ursprünglichen Set-Cookie passen (lib/admin/session.ts
    // ADMIN_CSRF_COOKIE_OPTIONS, Auftrag E7-02 Befund), sonst löscht der Browser die
    // falsche (nicht existierende) Cookie-Instanz und das alte Cookie bleibt bestehen.
    reply.clearCookie(ADMIN_CSRF_COOKIE, { path: "/" });
    reply.send({ ok: true });
  });

  app.get("/api/admin/me", async (request, reply) => {
    reply.send({ username: request.adminSession?.username, role: request.adminSession?.role });
  });
}
