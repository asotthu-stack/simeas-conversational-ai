import type {
  EmotiveBookAppointmentResult,
  EmotiveCreateCaseResult,
  EmotiveFindAppointmentsResult,
  EmotiveGetContextResult,
  EmotiveRequestHandoffResult,
  ReleasedWebLanguage,
} from "@simeas/shared";
import {
  EmotiveBookAppointmentRequestSchema,
  EmotiveBookAppointmentResultSchema,
  EmotiveCreateCaseRequestSchema,
  EmotiveCreateCaseResultSchema,
  EmotiveFindAppointmentsRequestSchema,
  EmotiveFindAppointmentsResultSchema,
  EmotiveGetContextRequestSchema,
  EmotiveGetContextResultSchema,
  EmotiveRequestHandoffRequestSchema,
  EmotiveRequestHandoffResultSchema,
} from "@simeas/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { EMOTIVE_BOOK_UNAVAILABLE, EMOTIVE_CASE_UNAVAILABLE, EMOTIVE_CONTEXT_UNAVAILABLE, EMOTIVE_FIND_UNAVAILABLE, EMOTIVE_HANDOFF_UNAVAILABLE } from "../lib/i18n/texts.js";
import { callScenarioWebhook } from "../lib/n8n.js";
import { registerScenarioTool } from "../lib/scenario-tools.js";

/**
 * Die fünf Werkzeuge des Patientenservice "SIMEAS DemoCare" (Auftrag E15-01 §3, Szenario
 * `emotive`) über `registerScenarioTool` - Pfade `/api/tools/emotive/<name>`, Sitzungsbindung über
 * `session_token`. Alle laufen über n8n (`callScenarioWebhook`), das nach der HMAC-Prüfung den
 * internen Rückruf `/api/internal/emotive/*` (`routes/emotive-internal.ts`) ansteuert; die
 * Fachlogik liegt ausschließlich in `lib/emotive.ts`.
 *
 * HMAC-KANON: die signierte Zeichenkette ist `JSON.stringify` des Objekts in GENAU dieser
 * Feldreihenfolge (optionale Felder entfallen, wenn nicht gesetzt) - der n8n-Workflow
 * (E15-02, Code-Knoten "Build request body") muss sein `canonical`-Objekt in derselben
 * Reihenfolge aufbauen, sonst scheitert die Signatur mit 401:
 *
 * | Werkzeug (Webhook-Schlüssel)            | Feldreihenfolge                                                        |
 * |-----------------------------------------|------------------------------------------------------------------------|
 * | emotive_get_context (context)           | sessionId, toolCallId                                                  |
 * | emotive_find_appointments (find-appointments) | sessionId, toolCallId, fromDate?, timeOfDay?                     |
 * | emotive_book_appointment (book-appointment)   | sessionId, toolCallId, offerId, slotId, expectedVersion          |
 * | emotive_create_case (create-case)       | sessionId, toolCallId, kind, summary, idempotencyKey?                  |
 * | emotive_request_handoff (request-handoff) | sessionId, toolCallId, note?                                         |
 *
 * Schritt-Kennungen der Prozessansicht: siehe `lib/emotive-steps.ts` (`EMOTIVE_STEP_IDS`).
 */

const CONTEXT_UNAVAILABLE = (lang: ReleasedWebLanguage): EmotiveGetContextResult => ({ found: false, error: "tool_unavailable", message: EMOTIVE_CONTEXT_UNAVAILABLE[lang] });
const FIND_UNAVAILABLE = (lang: ReleasedWebLanguage): EmotiveFindAppointmentsResult => ({ found: false, error: "tool_unavailable", message: EMOTIVE_FIND_UNAVAILABLE[lang] });
const BOOK_UNAVAILABLE = (lang: ReleasedWebLanguage): EmotiveBookAppointmentResult => ({ ok: false, error: "tool_unavailable", message: EMOTIVE_BOOK_UNAVAILABLE[lang] });
const CASE_UNAVAILABLE = (lang: ReleasedWebLanguage): EmotiveCreateCaseResult => ({ ok: false, error: "tool_unavailable", message: EMOTIVE_CASE_UNAVAILABLE[lang] });
const HANDOFF_UNAVAILABLE = (lang: ReleasedWebLanguage): EmotiveRequestHandoffResult => ({ ok: false, error: "tool_unavailable", message: EMOTIVE_HANDOFF_UNAVAILABLE[lang] });

/**
 * Auftrag E15-01 §3: "ohne gültiges Sitzungstoken -> 401". Der generische Rahmen beantwortet eine
 * Schema-Verletzung mit 400; ein FEHLENDES/unbrauchbares `session_token` ist aber ein
 * Authentifizierungsfehler und wird deshalb vorab als 401 abgewiesen (vor dem Notstopp-Gate).
 */
export function registerEmotiveToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const emergencyGate = emergencyStopGate(db);
  const gate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const token = (request.body as { session_token?: unknown } | null | undefined)?.session_token;
    if (typeof token !== "string" || token.length < 32) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    await emergencyGate(request, reply);
  };
  const deps = { db, config, gate };

  registerScenarioTool(app, deps, {
    scenario: "emotive",
    name: "emotive_get_context",
    requestSchema: EmotiveGetContextRequestSchema,
    unavailableResponse: CONTEXT_UNAVAILABLE,
    stepId: "emotive_context",
    handler: async ({ session, toolCallId }) => callScenarioWebhook(config, "emotive", "context", { sessionId: session.id, toolCallId }, EmotiveGetContextResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "emotive",
    name: "emotive_find_appointments",
    requestSchema: EmotiveFindAppointmentsRequestSchema,
    unavailableResponse: FIND_UNAVAILABLE,
    stepId: "emotive_search",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "emotive",
        "find-appointments",
        { sessionId: session.id, toolCallId, fromDate: body.from_date, timeOfDay: body.time_of_day },
        EmotiveFindAppointmentsResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "emotive",
    name: "emotive_book_appointment",
    requestSchema: EmotiveBookAppointmentRequestSchema,
    unavailableResponse: BOOK_UNAVAILABLE,
    stepId: "emotive_booking",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "emotive",
        "book-appointment",
        { sessionId: session.id, toolCallId, offerId: body.offer_id, slotId: body.slot_id, expectedVersion: body.expected_version },
        EmotiveBookAppointmentResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "emotive",
    name: "emotive_create_case",
    requestSchema: EmotiveCreateCaseRequestSchema,
    unavailableResponse: CASE_UNAVAILABLE,
    stepId: "emotive_case",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "emotive",
        "create-case",
        { sessionId: session.id, toolCallId, kind: body.kind, summary: body.summary, idempotencyKey: body.idempotency_key },
        EmotiveCreateCaseResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "emotive",
    name: "emotive_request_handoff",
    requestSchema: EmotiveRequestHandoffRequestSchema,
    unavailableResponse: HANDOFF_UNAVAILABLE,
    stepId: "emotive_handoff",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(config, "emotive", "request-handoff", { sessionId: session.id, toolCallId, note: body.note }, EmotiveRequestHandoffResultSchema),
  });
}
