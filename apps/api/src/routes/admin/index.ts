import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "../session.js";
import type { MailTransport } from "../../lib/mail.js";
import { registerAdminAnalysisRoutes } from "./analysis.js";
import { registerAdminAuthProtectedRoutes, registerAdminAuthPublicRoutes } from "./auth.js";
import { registerAdminDataRoutes } from "./data.js";
import { registerAdminFindingRoutes } from "./findings.js";
import { requireAdminAuth, requireAdminConfigured } from "./guards.js";
import { registerAdminOpsRoutes } from "./ops.js";
import { registerAdminRetentionRoutes } from "./retention.js";
import { registerAdminSettingsRoutes } from "./settings.js";
import { registerAdminTranscriptRoutes } from "./transcripts.js";
import { registerAdminVersionRoutes } from "./versions.js";

export interface AdminRouteDeps extends RouteDeps {
  /** Nur für Tests (analog `TicketRouteDeps`): ersetzt den echten SMTP-Transport (Admin-Neuversand). */
  mailTransport?: MailTransport;
}

/**
 * Registriert alle `/api/admin/*`-Routen (Auftrag E7-01). Zwei verschachtelte
 * Fastify-Kontexte:
 *  - äußerer Kontext (`adminApp`): `ADMIN_TOTP_KEY`-Gate (503 "not_configured") und
 *    `Cache-Control: no-store` für ALLE Admin-Antworten, plus die öffentliche
 *    Login-Kette (`/login`, `/login/totp`).
 *  - innerer Kontext (`protectedApp`): zusätzlich `requireAdminAuth` als `preHandler`
 *    (Auftrag E7-01e §3: Inhaber-Cookie ODER Agenten-Token, siehe `guards.ts`) - jede hier
 *    registrierte Route landet automatisch in `app.adminProtectedRoutes` (per `onRoute`-Hook
 *    gesammelt), die Grundlage für den Test "jede Admin-Route ohne Cookie/Token -> 401"
 *    (Auftrag E7-01 §1/§5).
 */
export function registerAdminRoutes(app: FastifyInstance, deps: AdminRouteDeps): void {
  app.decorate("adminProtectedRoutes", []);

  // Kein `{prefix: "/api/admin"}` hier: alle Unterrouten (`routes/admin/*.ts`) registrieren
  // bereits vollständige Pfade (`/api/admin/login` usw.), wie im übrigen Repository üblich
  // (siehe `routes/session.ts`/`routes/ticket.ts` - kein Präfix-Plugin-Muster). Ein zusätzliches
  // Präfix würde zu `/api/admin/api/admin/login` doppeln.
  app.register(async (adminApp) => {
    adminApp.addHook("preHandler", requireAdminConfigured(deps.config));
    adminApp.addHook("onSend", (_request, reply, payload, done) => {
      reply.header("cache-control", "no-store");
      done(null, payload);
    });

    registerAdminAuthPublicRoutes(adminApp, deps);

    await adminApp.register(async (protectedApp) => {
      // Auftrag E7-01 §1/§5: sammelt jede hier registrierte Route automatisch - Login
      // (`/login`, `/login/totp`) ist bewusst NICHT in diesem Kontext registriert
      // (siehe oben, `adminApp`), taucht deshalb hier nie auf.
      protectedApp.addHook("onRoute", (routeOptions) => {
        const methods = Array.isArray(routeOptions.method) ? routeOptions.method : [routeOptions.method];
        for (const method of methods) {
          app.adminProtectedRoutes.push({ method: String(method), url: routeOptions.url });
        }
      });
      protectedApp.addHook("preHandler", requireAdminAuth(deps.db));

      registerAdminAuthProtectedRoutes(protectedApp, deps);
      registerAdminSettingsRoutes(protectedApp, deps);
      registerAdminOpsRoutes(protectedApp, deps);
      registerAdminDataRoutes(protectedApp, deps);
      registerAdminRetentionRoutes(protectedApp, deps);
      registerAdminTranscriptRoutes(protectedApp, deps);
      registerAdminAnalysisRoutes(protectedApp, deps);
      registerAdminFindingRoutes(protectedApp, deps);
      registerAdminVersionRoutes(protectedApp, deps);
    });
  });
}
