import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { sessions } from "../db/schema.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { recordEvent, requireActiveSessionById } from "../lib/events.js";
import { localeFor } from "../lib/i18n/dates.js";
import { DEMO_CONFIRMATION_LABEL, techCallbackOutboxDetail, techTicketOutboxDetail } from "../lib/i18n/texts.js";
import { hashToken, safeEqual } from "../lib/session-token.js";
import { getTechSessionState, relocateNode } from "../lib/tech-simulator.js";
import { requireUuidParam } from "../lib/uuid-guard.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

/**
 * Sitzungsrouten des technischen Supports (Auftrag E8-05 §4). Getrennt in zwei
 * Berechtigungsstufen:
 * - `POST .../relocate-node` (Besucheraktion "Standortwechsel"): nur im aktiven Gespräch
 *   (`requireActiveSessionById`, wie jede andere Schreibaktion), nur wenn die Rolle aktuell
 *   SIM-W01 zeigt.
 * - `GET .../state`: bewusst OHNE `state==="active"`-Einschränkung (Auftrag E8-05 §4: "im
 *   Nachgespräch weiterhin lesbar") - ein gültiges Sitzungstoken genügt, unabhängig vom
 *   Sitzungsstatus, analog `POST /api/session/:id/consent` (E7-03 §3: Widerruf muss auch kurz
 *   nach Gesprächsende noch möglich sein).
 */
export function registerTechsupportSessionRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor `gate`, damit eine ungültige UUID
  // keine Datenbankabfrage auslöst.
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  app.post<{ Params: { id: string } }>("/api/session/:id/techsupport/relocate-node", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session || session.scenario !== "techsupport") {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const result = await relocateNode(db, id, session.language);
    if (!result.ok) {
      reply.status(409).send(errorBody("not_applicable", "Für diese Rolle ist aktuell kein Standortwechsel möglich."));
      return;
    }

    // Auftrag E8-05 §4: als Besucheraktion gekennzeichnetes Ereignis, kein Werkzeugerfolg
    // (`actor:"visitor"` im Anzeigeobjekt - die bestehenden WorkflowEvent-Statuswerte
    // requested/running/succeeded/failed/skipped werden nicht erweitert, Briefing §4.1).
    await recordEvent(db, id, {
      eventId: `visitor:${id}:tech_visitor_relocate:${Date.now()}`,
      toolCallId: "visitor-action",
      executionId: "backend",
      workflowVersion: "1",
      stepId: "tech_visitor_relocate",
      attempt: 1,
      sourceSequence: 0,
      timestamp: new Date().toISOString(),
      status: "succeeded",
      display: { schritt: "Knoten im Simulator umgestellt", actor: "visitor", deviceId: result.device.deviceId },
    });

    reply.send({ ok: true, device: result.device });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/techsupport/state", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = request.query.token ?? bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token)) || session.scenario !== "techsupport") {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const state = await getTechSessionState(db, id, session.language);
    const outbox = [
      ...state.tickets.map((ticket) => ({
        label: DEMO_CONFIRMATION_LABEL[session.language],
        detail: techTicketOutboxDetail(ticket.ticketId, ticket.priority, session.language),
      })),
      ...state.tickets
        .filter((ticket) => ticket.status === "callback_scheduled" && ticket.callback)
        .map((ticket) => ({
          label: DEMO_CONFIRMATION_LABEL[session.language],
          detail: techCallbackOutboxDetail(
            ticket.ticketId,
            ticket.callback!.weekdayLabel,
            new Date(ticket.callback!.start).toLocaleDateString(localeFor(session.language)),
            session.language,
          ),
        })),
    ];

    reply.send({
      role: state.role,
      devices: state.devices,
      diagnostics: state.diagnostics,
      diagnosisState: state.diagnosisState,
      actions: state.actions,
      tickets: state.tickets,
      outbox,
      t0Date: state.t0Date,
    });
  });
}

