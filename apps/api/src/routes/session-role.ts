import type { ReleasedWebLanguage, ScenarioId } from "@simeas/shared";
import { ReleasedWebLanguageSchema, ScenarioIdSchema, SessionRoleSelectRequestSchema } from "@simeas/shared";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { resetEmotiveForRole } from "../lib/emotive.js";
import { emotiveAppointmentLabel } from "../lib/i18n/texts.js";
import { requireActiveSessionById } from "../lib/events.js";
import { getRoleForSession, listRolesForScenario, selectRoleForSession } from "../lib/roles.js";
import { requireUuidParam } from "../lib/uuid-guard.js";
import { EMOTIVE_CANCELLED_APPOINTMENT, EMOTIVE_PATIENT_DEMO_ID, EMOTIVE_PATIENT_DISPLAY_NAME } from "../seed-data/emotive.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

/**
 * Generische Rollenwahl (Auftrag E8-01 §2, Briefing §0.3): gilt für `support`/`techsupport`/
 * `hotel`/`emotive`. Der Shop behält seine eigene Route (`POST /api/session/:id/shop/customer`,
 * `routes/shop-session.ts`) unverändert - beide koexistieren, kein gemeinsamer Alias, da die
 * Shop-Sperrlogik (an den Auftragsstatus gebunden) fachlich von der generischen
 * "nach erster Schreibaktion gesperrt"-Regel abweicht (Auftrag E8-01 §2).
 */
export function registerSessionRoleRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor `gate`, damit eine ungültige UUID
  // keine Datenbankabfrage auslöst.
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  // Öffentliche Startkarten-Liste (Auftrag E8-02 §2, Briefing §0.3/§1.4/§2.4/§3.4): keine
  // Sitzung nötig, bewusst nicht hinter `gate` (Notstopp betrifft laufende Sitzungen/Werkzeuge,
  // nicht das reine Anzeigen der Rollenwahl vor Gesprächsbeginn - wie `GET /api/session/mode`).
  app.get<{ Querystring: { scenario?: string; language?: string } }>("/api/session/roles", async (request, reply) => {
    const parsed = ScenarioIdSchema.safeParse(request.query.scenario);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültiges oder fehlendes Szenario."));
      return;
    }
    const language: ReleasedWebLanguage = ReleasedWebLanguageSchema.safeParse(request.query.language).success ? (request.query.language as ReleasedWebLanguage) : "de";
    const roles = await listRolesForScenario(db, parsed.data, language);
    // Auftrag E15-04a: Demo-Identität der Patientin vor Sitzungsbeginn (nur `emotive`), aus denselben
    // Seed-Konstanten wie der spätere Sitzungszustand - nie im Frontend festgeschrieben.
    const demoIdentity =
      parsed.data === "emotive"
        ? { patientName: EMOTIVE_PATIENT_DISPLAY_NAME, patientId: EMOTIVE_PATIENT_DEMO_ID, cancelledAppointmentLabel: emotiveAppointmentLabel(EMOTIVE_CANCELLED_APPOINTMENT.label, language) }
        : undefined;
    reply.send(demoIdentity ? { roles, demoIdentity } : { roles });
  });

  app.post<{ Params: { id: string } }>("/api/session/:id/role", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const parsed = SessionRoleSelectRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }

    const result = await selectRoleForSession(db, id, session.scenario as ScenarioId, parsed.data.roleId);
    if (!result.ok) {
      if (result.error === "role_not_found") {
        reply.status(404).send(errorBody("role_not_found", "Unbekannte Rolle für dieses Szenario."));
        return;
      }
      reply.status(409).send(errorBody("role_locked", "Rolle ist nach einer Schreibaktion gesperrt; nur ein neuer Szenariodurchlauf kann sie ändern."));
      return;
    }
    // Auftrag E15-01 §1.5: `emotive` materialisiert Patientin/Termine/Slots passend zur gewählten
    // Karte; `hideHintFromAgent` (Erkennungstest) hält den Spielhinweis vom Agenten fern.
    if (session.scenario === "emotive") {
      await resetEmotiveForRole(db, id, { hideHint: parsed.data.hideHintFromAgent === true });
    }
    reply.send({ ok: true, role: result.role });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/role", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = request.query.token ?? bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const { role, locked } = await getRoleForSession(db, id);
    reply.send({ role, locked });
  });
}
