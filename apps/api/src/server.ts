import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import sensible from "@fastify/sensible";
import type { HealthResponse } from "@simeas/shared";
import { HealthResponseSchema } from "@simeas/shared";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { Config } from "./config.js";
import { createDbClient, pingDatabase } from "./db/client.js";
import { errorBody } from "./lib/errors.js";
import { expireStaleSessions } from "./lib/events.js";
import { pingAgentConfig } from "./lib/elevenlabs.js";
import { getElevenLabsCreditsStatus, recordCreditsAlertSent, shouldSendCreditsAlert } from "./lib/elevenlabs-credits.js";
import { resolveAgentId } from "./lib/agents.js";
import { loadKnowledgeBase } from "./lib/knowledge.js";
import { cleanupExpiredAdminAuth } from "./lib/admin/session.js";
import { isLoopbackAddress } from "./lib/loopback.js";
import { maskEmail, expireStaleTickets } from "./lib/tickets.js";
import { createSmtpTransport, renderCreditsAlertMail, type MailTransport } from "./lib/mail.js";
import { pingN8n } from "./lib/n8n.js";
import { expireRetainedData } from "./lib/retention.js";
import { runDueElevenLabsMaintenance } from "./lib/elevenlabs-retention.js";
import { releaseExpiredReservations } from "./lib/shop.js";
import { registerAdminRoutes } from "./routes/admin/index.js";
import { registerEmotiveInternalRoutes } from "./routes/emotive-internal.js";
import { registerEmotiveSessionRoutes } from "./routes/emotive-session.js";
import { registerEmotiveToolRoutes } from "./routes/emotive-tools.js";
import { registerHotelSessionRoutes } from "./routes/hotel-session.js";
import { registerHotelToolRoutes } from "./routes/hotel-tools.js";
import { registerInternalRoutes } from "./routes/internal.js";
import { registerSessionRoutes } from "./routes/session.js";
import { registerSessionRoleRoutes } from "./routes/session-role.js";
import { registerServiceSessionRoutes } from "./routes/service-session.js";
import { registerServiceToolRoutes } from "./routes/service-tools.js";
import { registerShopExtraToolRoutes } from "./routes/shop-tools.js";
import { registerShopSessionRoutes } from "./routes/shop-session.js";
import { registerTechsupportSessionRoutes } from "./routes/techsupport-session.js";
import { registerTechsupportToolRoutes } from "./routes/techsupport-tools.js";
import { registerTicketRoutes } from "./routes/ticket.js";
import { registerToolRoutes } from "./routes/tools.js";
import { registerWebhookRoutes } from "./routes/webhooks.js";

export interface BuildServerOverrides {
  /** Nur für Tests (Auftrag E6-01 §7): ersetzt den echten SMTP-Transport durch einen Stub. */
  mailTransport?: MailTransport;
}

export async function buildServer(config: Config, overrides: BuildServerOverrides = {}): Promise<FastifyInstance> {
  // Auftrag E8-01 §5: doppelte IDs oder fehlende Pflichtfelder in knowledge/ lassen den Start
  // scheitern statt erst bei der ersten Suche unbemerkt zu bleiben.
  loadKnowledgeBase();

  const app = Fastify({
    trustProxy: true,
    bodyLimit: 256 * 1024,
    logger: {
      level: config.LOG_LEVEL,
      serializers: {
        // Befund 4 (E5-04-Pruefbericht.md §4): native EventSource kann keine Header setzen,
        // das Sitzungstoken reist deshalb zwangsläufig als Query-Parameter in der SSE-URL
        // (`/api/session/:id/events?token=…`). Fastifys/Pinos Standard-req-Serializer loggt
        // `req.url` als vollständigen Pfad+Query-String, wodurch der Redact-Pfad
        // "req.query.token" (unten) nie griff - hier wird der Query-String deshalb komplett
        // gekappt, statt ihn nur selektiv zu maskieren.
        req(request) {
          const queryIndex = request.url.indexOf("?");
          return {
            method: request.method,
            url: queryIndex === -1 ? request.url : request.url.slice(0, queryIndex),
            host: request.host,
            remoteAddress: request.ip,
            remotePort: request.socket ? request.socket.remotePort : undefined,
          };
        },
      },
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'req.headers["x-api-key"]',
          'req.headers["xi-api-key"]',
          'req.headers["x-simeas-signature"]',
          // Auftrag E6-03 §1: enthält t=<unix>,v0=<hmac> - kein Geheimnis selbst, aber
          // wie die übrigen Signaturköpfe konsequent nicht im Log.
          'req.headers["elevenlabs-signature"]',
          "req.body.session_token",
          "req.body.sessionToken",
          // Zusätzlich zur Kappung im req-Serializer oben: falls anderer Code je ein
          // geparstes Query-Objekt direkt loggt, bleibt das Token auch dort maskiert.
          "req.query.token",
          // Auftrag E6-01 §3: Ticket-Code und -Token nie im Klartext, E-Mail nur maskiert
          // (siehe censor-Funktion unten: "email" bekommt a***@domain statt [redacted]).
          "req.body.code",
          "req.body.ticketToken",
          "req.body.email",
          // Auftrag E7-01 §1: Admin-Anmeldedaten (Passwort, TOTP-/Wiederherstellungscode,
          // Zwischen-Token) nie im Journal - "req.body.code" deckt sowohl Ticketcodes
          // (oben) als auch TOTP-Codes ab (dasselbe Feld). Cookie-Header ist oben bereits
          // pauschal redigiert (deckt simeas_admin/simeas_admin_csrf mit ab).
          "req.body.password",
          "req.body.recoveryCode",
          "req.body.pendingToken",
          'req.headers["x-simeas-csrf"]',
        ],
        censor: (value: unknown, path: (string | number)[]) => {
          if (path[path.length - 1] === "email" && typeof value === "string") {
            return maskEmail(value);
          }
          return "[redacted]";
        },
      },
    },
  });

  // Bewahrt den Roh-Body als Text auf (request.rawBody), damit /api/internal/events die
  // ElevenLabs/n8n-Signatur byte-genau gegen den empfangenen Text prüfen kann; das
  // geparste JSON-Objekt bleibt für alle Routen wie gewohnt unter request.body verfügbar.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    const text = body as string;
    request.rawBody = text;
    if (text.length === 0) {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(text));
    } catch (error) {
      const parseError = error as Error & { statusCode?: number };
      parseError.statusCode = 400;
      done(parseError, undefined);
    }
  });

  const { db, close: closeDb } = createDbClient(config.DATABASE_URL);
  app.addHook("onClose", async () => {
    await closeDb();
  });

  // Auftrag E4-03 §1: periodischer Reaper, damit auch ohne neuen Startversuch
  // abgelaufene Sitzungen zeitnah `expired` werden und ihre SSE-Clients
  // `session.time_up` erhalten (statt erst beim nächsten POST /api/session/start).
  const SESSION_REAPER_INTERVAL_MS = 30_000;
  const sessionReaperTimer = setInterval(() => {
    void expireStaleSessions(db)
      .then((expiredIds) => {
        if (expiredIds.length > 0) {
          app.log.info({ count: expiredIds.length, sessionIds: expiredIds }, "Sitzungsreaper: abgelaufene Sitzungen beendet");
        }
      })
      .catch((error: unknown) => {
        app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Sitzungsreaper fehlgeschlagen");
      });
  }, SESSION_REAPER_INTERVAL_MS);
  sessionReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(sessionReaperTimer);
  });

  // Auftrag E5-01: gibt abgelaufene Warenkorb-Reservierungen unabhängig vom
  // Sitzungsstatus frei (Konzept §15.1, Standard 20 Minuten).
  const RESERVATION_REAPER_INTERVAL_MS = 30_000;
  const reservationReaperTimer = setInterval(() => {
    void releaseExpiredReservations(db)
      .then((count) => {
        if (count > 0) {
          app.log.info({ count }, "Reservierungsreaper: abgelaufene Reservierungen freigegeben");
        }
      })
      .catch((error: unknown) => {
        app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Reservierungsreaper fehlgeschlagen");
      });
  }, RESERVATION_REAPER_INTERVAL_MS);
  reservationReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(reservationReaperTimer);
  });

  // Auftrag E6-01: reine Zustandspflege (abgelaufene Tickets auf `expired`), keine
  // Sitzungswirkung - Ablauf wird an Start/Einlösung ohnehin direkt gegen expires_at geprüft.
  const TICKET_REAPER_INTERVAL_MS = 30_000;
  const ticketReaperTimer = setInterval(() => {
    void expireStaleTickets(db)
      .then((count) => {
        if (count > 0) {
          app.log.info({ count }, "Ticketreaper: abgelaufene Tickets markiert");
        }
      })
      .catch((error: unknown) => {
        app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Ticketreaper fehlgeschlagen");
      });
  }, TICKET_REAPER_INTERVAL_MS);
  ticketReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(ticketReaperTimer);
  });

  // Auftrag E7-01 §1: reine Tabellenpflege für abgelaufene Admin-Sitzungen/Zwischenzustände.
  const ADMIN_AUTH_REAPER_INTERVAL_MS = 30_000;
  const adminAuthReaperTimer = setInterval(() => {
    void cleanupExpiredAdminAuth(db).catch((error: unknown) => {
      app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Admin-Auth-Reaper fehlgeschlagen");
    });
  }, ADMIN_AUTH_REAPER_INTERVAL_MS);
  adminAuthReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(adminAuthReaperTimer);
  });

  // Auftrag E7-03 §4: löscht Transkripte/Werkzeugprotokolle/abgeleitete Ergebnisse, deren
  // 30-Tage-Frist (config.RETENTION_DAYS) abgelaufen ist - an allen betroffenen Speicherorten
  // (lokal, ElevenLabs, siehe lib/retention.ts purgeSessionData), kein Soft-Delete.
  const RETENTION_REAPER_INTERVAL_MS = 30_000;
  const retentionReaperTimer = setInterval(() => {
    void expireRetainedData(db, config)
      .then(({ sessionsPurged, roleInstancesPurged, hotelRowsPurged, emotiveRowsPurged }) => {
        if (sessionsPurged > 0) {
          app.log.info({ sessionsPurged }, "Aufbewahrungsreaper: abgelaufene Analysedaten gelöscht");
        }
        if (roleInstancesPurged > 0) {
          app.log.info({ roleInstancesPurged }, "Aufbewahrungsreaper: abgelaufene Rolleninstanzen gelöscht");
        }
        if (hotelRowsPurged > 0) {
          app.log.info({ hotelRowsPurged }, "Aufbewahrungsreaper: abgelaufene Hotel-Buchungen/Angebote/Gästewünsche gelöscht");
        }
        if (emotiveRowsPurged > 0) {
          app.log.info({ emotiveRowsPurged }, "Aufbewahrungsreaper: abgelaufene Patientenservice-Daten gelöscht");
        }
      })
      .catch((error: unknown) => {
        app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Aufbewahrungsreaper fehlgeschlagen");
      });
  }, RETENTION_REAPER_INTERVAL_MS);
  retentionReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(retentionReaperTimer);
  });

  // Auftrag E16-02 §3/§4: täglicher ElevenLabs-Aufräumlauf (nur SIMEAS_ENV=prod) und Konfigurationswächter
  // (beide Umgebungen). Die Fälligkeit (24 h, nach Fehlschlag 6 h) prüft runDueElevenLabsMaintenance selbst;
  // der Takt hier ist nur die Abfrage. Wirft nie nach außen.
  const ELEVENLABS_MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;
  const elevenLabsMaintenanceTimer = setInterval(() => {
    void runDueElevenLabsMaintenance(db, config);
  }, ELEVENLABS_MAINTENANCE_INTERVAL_MS);
  elevenLabsMaintenanceTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(elevenLabsMaintenanceTimer);
  });

  // Auftrag E12-01 §1/§4: aktualisiert den Guthaben-Zwischenspeicher proaktiv (Admin-Karte/
  // `GET /api/session/mode` zahlen dadurch nie die Live-Abruflatenz) und löst - höchstens einmal je
  // Schwellenübertritt und Tag (`shouldSendCreditsAlert`) - die Warnmail aus, wenn `OPS_ALERT_EMAIL`
  // gesetzt ist. Fehlertolerant: ein ElevenLabs-Fehler hier blockiert nie den restlichen Betrieb.
  const CREDITS_REAPER_INTERVAL_MS = 5 * 60 * 1000;
  const creditsReaperTimer = setInterval(() => {
    void (async () => {
      const { status, snapshot } = await getElevenLabsCreditsStatus(db, config);
      if (!config.OPS_ALERT_EMAIL) return;
      if (status !== "warn" && status !== "blocked") return;
      if (!(await shouldSendCreditsAlert(db, status))) return;
      const transport = overrides.mailTransport ?? createSmtpTransport(config);
      if (!transport) return;
      const message = renderCreditsAlertMail(config, {
        to: config.OPS_ALERT_EMAIL,
        status,
        percentRemaining: snapshot.percentRemaining,
        remainingCredits: snapshot.remainingCredits,
        tier: snapshot.tier,
      });
      try {
        await transport.sendMail(message);
        await recordCreditsAlertSent(db, status);
      } catch (error) {
        app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Guthaben-Warnmail fehlgeschlagen");
      }
    })().catch((error: unknown) => {
      app.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Guthaben-Reaper fehlgeschlagen");
    });
  }, CREDITS_REAPER_INTERVAL_MS);
  creditsReaperTimer.unref();
  app.addHook("onClose", () => {
    clearInterval(creditsReaperTimer);
  });

  await app.register(sensible);
  await app.register(helmet, { global: true });
  await app.register(cors, { origin: config.PUBLIC_BASE_URL });
  // Auftrag E7-01 §1: nur für die Admin-Cookies (simeas_admin/simeas_admin_csrf) benötigt -
  // kein Secret nötig, da Sitzungs-/CSRF-Token bereits eigenständig zufällig und
  // serverseitig als Hash gespeichert sind (kein signiertes Cookie erforderlich).
  await app.register(cookie);
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW,
    // Interne Routen (nur Loopback + HMAC, von n8n aufgerufen) sind vom Limit ausgenommen:
    // ein einzelner Toolaufruf erzeugt bis zu 15 Ereignis-Posts, ein Gespräch schnell > 60/min.
    allowList: (request) => request.url.startsWith("/api/internal/") && isLoopbackAddress(request.socket.remoteAddress),
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send(errorBody("not_found", "Route nicht gefunden."));
  });

  app.setErrorHandler((error: FastifyError | ZodError, request, reply) => {
    if (error instanceof ZodError || (error as FastifyError).validation) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }

    const fastifyError = error as FastifyError;
    const statusCode =
      fastifyError.statusCode && fastifyError.statusCode >= 400 && fastifyError.statusCode < 500
        ? fastifyError.statusCode
        : undefined;
    if (statusCode) {
      reply.status(statusCode).send(errorBody(fastifyError.code ?? "error", fastifyError.message));
      return;
    }

    request.log.error(error);
    reply.status(500).send(errorBody("internal_error", "Interner Fehler."));
  });

  app.get("/api/health", async () => {
    const body: HealthResponse = { ok: true, env: config.SIMEAS_ENV, version: config.version };
    return HealthResponseSchema.parse(body);
  });

  app.get("/api/ready", async (request, reply) => {
    const dbReachable = await pingDatabase(config.DATABASE_URL);

    if (config.SIMEAS_ENV !== "test") {
      if (!dbReachable) {
        reply.status(503).send(errorBody("not_ready", "Datenbank nicht erreichbar."));
        return;
      }
      reply.send({ ok: true });
      return;
    }

    // Nur in test: zusätzliche Belege für den Selbsttest-Nachweis (Auftrag E4-01 §10).
    // Auftrag E8-01 §1: weiterhin der Shop-Agent (ein einzelnes, umgebungsweites Signal).
    const [elevenlabsPing, n8nReachable] = await Promise.all([pingAgentConfig(config, resolveAgentId(config, "shop")), pingN8n(config)]);
    if (!elevenlabsPing.ok) {
      request.log.warn({ detail: elevenlabsPing.detail }, "ElevenLabs-Konfigurations-Ping fehlgeschlagen");
    }
    const allOk = dbReachable && elevenlabsPing.ok && n8nReachable;
    reply.status(allOk ? 200 : 503).send({
      ok: allOk,
      db: dbReachable ? "ok" : "error",
      elevenlabs: elevenlabsPing.ok ? "ok" : "error",
      n8n: n8nReachable ? "ok" : "error",
    });
  });

  registerSessionRoutes(app, { config, db });
  registerSessionRoleRoutes(app, { config, db });
  registerShopSessionRoutes(app, { config, db });
  registerToolRoutes(app, { config, db });
  registerShopExtraToolRoutes(app, { config, db });
  registerServiceToolRoutes(app, { config, db });
  registerServiceSessionRoutes(app, { config, db });
  registerTechsupportToolRoutes(app, { config, db });
  registerTechsupportSessionRoutes(app, { config, db });
  registerHotelToolRoutes(app, { config, db });
  registerHotelSessionRoutes(app, { config, db });
  registerEmotiveToolRoutes(app, { config, db });
  registerEmotiveSessionRoutes(app, { config, db });
  registerEmotiveInternalRoutes(app, { config, db });
  registerTicketRoutes(app, { config, db, mailTransport: overrides.mailTransport });
  registerInternalRoutes(app, { config, db });
  registerWebhookRoutes(app, { config, db });
  registerAdminRoutes(app, { config, db, mailTransport: overrides.mailTransport });

  return app;
}
