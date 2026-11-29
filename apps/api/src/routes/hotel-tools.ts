import type {
  HotelCancelBookingResult,
  HotelCommitBookingResult,
  HotelCreateGuestRequestResult,
  HotelFindAvailabilityResult,
  HotelGetContextResult,
  HotelQuoteStayResult,
  HotelSearchKnowledgeResult,
  ReleasedWebLanguage,
} from "@simeas/shared";
import {
  HotelCancelBookingRequestSchema,
  HotelCancelBookingResultSchema,
  HotelCommitBookingRequestSchema,
  HotelCommitBookingResultSchema,
  HotelCreateGuestRequestRequestSchema,
  HotelCreateGuestRequestResultSchema,
  HotelFindAvailabilityRequestSchema,
  HotelFindAvailabilityResultSchema,
  HotelGetContextRequestSchema,
  HotelGetContextResultSchema,
  HotelQuoteStayRequestSchema,
  HotelQuoteStayResultSchema,
  HotelSearchKnowledgeRequestSchema,
  HotelSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { recordEvent } from "../lib/events.js";
import {
  HOTEL_AVAILABILITY_UNAVAILABLE,
  HOTEL_CANCEL_UNAVAILABLE,
  HOTEL_COMMIT_UNAVAILABLE,
  HOTEL_CONTEXT_UNAVAILABLE,
  HOTEL_GUEST_REQUEST_UNAVAILABLE,
  HOTEL_KNOWLEDGE_NOT_FOUND,
  HOTEL_KNOWLEDGE_UNAVAILABLE,
  HOTEL_QUOTE_UNAVAILABLE,
  knowledgeHitsMessage,
} from "../lib/i18n/texts.js";
import { searchKnowledge } from "../lib/knowledge.js";
import { callScenarioWebhook } from "../lib/n8n.js";
import { registerScenarioTool } from "../lib/scenario-tools.js";

/**
 * Die sieben Werkzeuge der Hotelrezeption (Auftrag E8-07 §3, Briefing §3.6) über
 * `registerScenarioTool` (Auftrag E8-01 §6). Sechs laufen über n8n (`callScenarioWebhook`);
 * `hotel_search_knowledge` läuft direkt im Handler (Briefing §4.2 erlaubt das ausdrücklich,
 * sofern trotzdem ein `WorkflowEvent` entsteht - wie `service_search_knowledge`/
 * `tech_search_knowledge`).
 */

const CONTEXT_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelGetContextResult => ({ found: false, error: "tool_unavailable", message: HOTEL_CONTEXT_UNAVAILABLE[lang] });
const KNOWLEDGE_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelSearchKnowledgeResult => ({ found: false, results: [], message: HOTEL_KNOWLEDGE_UNAVAILABLE[lang] });
const AVAILABILITY_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelFindAvailabilityResult => ({ found: false, error: "tool_unavailable", message: HOTEL_AVAILABILITY_UNAVAILABLE[lang] });
const QUOTE_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelQuoteStayResult => ({ ok: false, error: "tool_unavailable", message: HOTEL_QUOTE_UNAVAILABLE[lang] });
const COMMIT_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelCommitBookingResult => ({ ok: false, error: "tool_unavailable", message: HOTEL_COMMIT_UNAVAILABLE[lang] });
const CANCEL_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelCancelBookingResult => ({ ok: false, error: "tool_unavailable", message: HOTEL_CANCEL_UNAVAILABLE[lang] });
const GUEST_REQUEST_UNAVAILABLE = (lang: ReleasedWebLanguage): HotelCreateGuestRequestResult => ({ ok: false, error: "tool_unavailable", message: HOTEL_GUEST_REQUEST_UNAVAILABLE[lang] });

/** Auftrag E8-07 §3: eine fremde/unbekannte Buchungs-ID gibt nichts preis (echtes 404), keine weitere 200-Fehlerfeld-Ablehnung. */
function unknownBookingOr200(result: unknown): number {
  return (result as { error?: string })?.error === "unknown_booking" ? 404 : 200;
}

export function registerHotelToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  const deps = { db, config, gate };

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_get_context",
    requestSchema: HotelGetContextRequestSchema,
    unavailableResponse: CONTEXT_UNAVAILABLE,
    stepId: "hotel_guest_lookup",
    handler: async ({ session, toolCallId }) => callScenarioWebhook(config, "hotel", "context", { sessionId: session.id, toolCallId }, HotelGetContextResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_search_knowledge",
    requestSchema: HotelSearchKnowledgeRequestSchema,
    unavailableResponse: KNOWLEDGE_UNAVAILABLE,
    stepId: "hotel_knowledge_search",
    handler: async ({ db, session, toolCallId, body }) => {
      const query = body.topic ? `${body.topic} ${body.query}` : body.query;
      const results = searchKnowledge("hotel", query, session.language);
      await recordEvent(db, session.id, {
        eventId: `${toolCallId}:hotel_knowledge_search:succeeded:1`,
        toolCallId,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "hotel_knowledge_search",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "succeeded",
        display: { schritt: "Wissensdatenbank durchsucht", treffer: results.length },
      });
      return HotelSearchKnowledgeResultSchema.parse({
        found: results.length > 0,
        results,
        message: results.length > 0 ? knowledgeHitsMessage(results.length, session.language) : HOTEL_KNOWLEDGE_NOT_FOUND[session.language],
      });
    },
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_find_availability",
    requestSchema: HotelFindAvailabilityRequestSchema,
    unavailableResponse: AVAILABILITY_UNAVAILABLE,
    stepId: "hotel_availability_check",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "hotel",
        "availability",
        {
          sessionId: session.id,
          toolCallId,
          arrivalDate: body.arrivalDate,
          departureDate: body.departureDate,
          adults: body.adults,
          childrenAges: body.childrenAges,
          accessible: body.accessible,
          parking: body.parking,
          category: body.category,
        },
        HotelFindAvailabilityResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_quote_stay",
    requestSchema: HotelQuoteStayRequestSchema,
    unavailableResponse: QUOTE_UNAVAILABLE,
    stepId: "hotel_quote_create",
    resolveStatus: unknownBookingOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "hotel",
        "quote",
        {
          // Feldreihenfolge bewusst identisch zum n8n-Kanon (workflows/hotel-quote.json "Build
          // request body"): Pflichtfelder zuerst, dann optionale Felder - JSON.stringify() und
          // damit die HMAC-Signatur sind reihenfolgeabhängig (Auftrag E8-04b-Regel), eine
          // abweichende Position (z. B. childrenAges vor statt nach parking) ergibt eine andere
          // Signatur als der n8n-Workflow neu aufbaut und scheitert mit 401.
          sessionId: session.id,
          toolCallId,
          category: body.category,
          arrivalDate: body.arrivalDate,
          departureDate: body.departureDate,
          adults: body.adults,
          breakfast: body.breakfast,
          parking: body.parking,
          childrenAges: body.childrenAges,
          accessible: body.accessible,
          bookingId: body.bookingId,
          expectedVersion: body.expectedVersion,
        },
        HotelQuoteStayResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_commit_booking",
    requestSchema: HotelCommitBookingRequestSchema,
    unavailableResponse: COMMIT_UNAVAILABLE,
    stepId: "hotel_booking_commit",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "hotel",
        "commit",
        { sessionId: session.id, toolCallId, quoteId: body.quoteId, action: body.action, consent: body.consent, bookingId: body.bookingId, expectedVersion: body.expectedVersion },
        HotelCommitBookingResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_cancel_booking",
    requestSchema: HotelCancelBookingRequestSchema,
    unavailableResponse: CANCEL_UNAVAILABLE,
    stepId: "hotel_booking_cancel",
    resolveStatus: unknownBookingOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(config, "hotel", "cancel", { sessionId: session.id, toolCallId, bookingId: body.bookingId, expectedVersion: body.expectedVersion }, HotelCancelBookingResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "hotel",
    name: "hotel_create_guest_request",
    requestSchema: HotelCreateGuestRequestRequestSchema,
    unavailableResponse: GUEST_REQUEST_UNAVAILABLE,
    stepId: "hotel_guest_request",
    resolveStatus: unknownBookingOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "hotel",
        "guest-request",
        { sessionId: session.id, toolCallId, bookingId: body.bookingId, type: body.type, description: body.description, customerMood: body.customerMood },
        HotelCreateGuestRequestResultSchema,
      ),
  });
}
