import type { ReleasedWebLanguage } from "@simeas/shared";
import {
  TechBookCallbackRequestSchema,
  TechBookCallbackResultSchema,
  TechCreateTicketRequestSchema,
  TechCreateTicketResultSchema,
  TechFindCallbackSlotsRequestSchema,
  TechFindCallbackSlotsResultSchema,
  TechGetContextRequestSchema,
  TechGetContextResultSchema,
  TechRestartNodeRequestSchema,
  TechRestartNodeResultSchema,
  TechRunDiagnosticsRequestSchema,
  TechRunDiagnosticsResultSchema,
  TechSearchKnowledgeRequestSchema,
  TechSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { recordEvent } from "../lib/events.js";
import {
  knowledgeHitsMessage,
  TECH_CALLBACK_UNAVAILABLE,
  TECH_CONTEXT_UNAVAILABLE,
  TECH_DIAGNOSTICS_UNAVAILABLE,
  TECH_KNOWLEDGE_NOT_FOUND,
  TECH_KNOWLEDGE_UNAVAILABLE,
  TECH_NO_CALLBACK_SLOTS,
  TECH_RESTART_UNAVAILABLE,
  TECH_SLOTS_UNAVAILABLE,
  TECH_TICKET_UNAVAILABLE,
  techCallbackSlotsFoundMessage,
} from "../lib/i18n/texts.js";
import { findTechCallbackSlots } from "../lib/tech-simulator.js";
import { searchKnowledge } from "../lib/knowledge.js";
import { callScenarioWebhook } from "../lib/n8n.js";
import { registerScenarioTool } from "../lib/scenario-tools.js";

/**
 * Die sieben Werkzeuge des technischen Supports (Auftrag E8-05 §3, Briefing §2.6) über
 * `registerScenarioTool` (Auftrag E8-01 §6). Fünf laufen über n8n (`callScenarioWebhook`);
 * `tech_search_knowledge`/`tech_find_callback_slots` laufen direkt im Handler (Briefing §4.2
 * erlaubt das ausdrücklich, sofern trotzdem ein `WorkflowEvent` entsteht - genau wie
 * `service_search_knowledge`, Auftrag E8-03 §3). Ereignisnamen exakt nach Auftrag E8-05 §3:
 * `tech_context_read`, `tech_diagnostics`/`tech_verification`, `tech_knowledge_search`,
 * `tech_restart_requested`, `tech_restart_complete`, `tech_ticket_create`, `tech_callback_book`.
 */

const CONTEXT_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false as const, error: "tool_unavailable" as const, message: TECH_CONTEXT_UNAVAILABLE[lang] });
const KNOWLEDGE_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false, results: [], message: TECH_KNOWLEDGE_UNAVAILABLE[lang] });
const DIAGNOSTICS_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false as const, error: "tool_unavailable" as const, message: TECH_DIAGNOSTICS_UNAVAILABLE[lang] });
const RESTART_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ ok: false as const, error: "tool_unavailable" as const, message: TECH_RESTART_UNAVAILABLE[lang] });
const TICKET_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ ok: false as const, error: "tool_unavailable" as const, message: TECH_TICKET_UNAVAILABLE[lang] });
const SLOTS_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false as const, error: "tool_unavailable" as const, message: TECH_SLOTS_UNAVAILABLE[lang] });
const CALLBACK_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ ok: false as const, error: "tool_unavailable" as const, message: TECH_CALLBACK_UNAVAILABLE[lang] });

/** Auftrag E8-05 §3: fremde/unbekannte ID gibt nichts preis (404), keine weitere 200-Fehlerfeld-Ablehnung. */
function unknownDeviceOr200(result: unknown): number {
  return (result as { error?: string })?.error === "unknown_device" ? 404 : 200;
}
function unknownTicketOr200(result: unknown): number {
  return (result as { error?: string })?.error === "unknown_ticket" ? 404 : 200;
}
/** Auftrag E8-05 §3: erfundene Diagnose-ID ist eine echte Eingabeablehnung (400), keine 200-Fehlerantwort. */
function unknownDiagnosticOr200(result: unknown): number {
  return (result as { error?: string })?.error === "unknown_diagnostic" ? 400 : 200;
}

export function registerTechsupportToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  const deps = { db, config, gate };

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_get_context",
    requestSchema: TechGetContextRequestSchema,
    unavailableResponse: CONTEXT_UNAVAILABLE,
    stepId: "tech_context_read",
    handler: async ({ session, toolCallId }) => callScenarioWebhook(config, "techsupport", "context", { sessionId: session.id, toolCallId }, TechGetContextResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_search_knowledge",
    requestSchema: TechSearchKnowledgeRequestSchema,
    unavailableResponse: KNOWLEDGE_UNAVAILABLE,
    stepId: "tech_knowledge_search",
    handler: async ({ db, session, toolCallId, body }) => {
      const results = searchKnowledge("techsupport", body.query, session.language);
      await recordEvent(db, session.id, {
        eventId: `${toolCallId}:tech_knowledge_search:succeeded:1`,
        toolCallId,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "tech_knowledge_search",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "succeeded",
        display: { schritt: "Wissensdatenbank durchsucht", treffer: results.length },
      });
      return TechSearchKnowledgeResultSchema.parse({
        found: results.length > 0,
        results,
        message: results.length > 0 ? knowledgeHitsMessage(results.length, session.language) : TECH_KNOWLEDGE_NOT_FOUND[session.language],
      });
    },
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_run_diagnostics",
    requestSchema: TechRunDiagnosticsRequestSchema,
    unavailableResponse: DIAGNOSTICS_UNAVAILABLE,
    stepId: "tech_diagnostics",
    resolveStatus: unknownDeviceOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(config, "techsupport", "diagnostics", { sessionId: session.id, toolCallId, deviceId: body.deviceId, testType: body.testType }, TechRunDiagnosticsResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_restart_node",
    requestSchema: TechRestartNodeRequestSchema,
    unavailableResponse: RESTART_UNAVAILABLE,
    stepId: "tech_restart_requested",
    resolveStatus: unknownDeviceOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "techsupport",
        "restart",
        { sessionId: session.id, toolCallId, deviceId: body.deviceId, confirmed: body.confirmed, expectedVersion: body.expectedVersion },
        TechRestartNodeResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_create_ticket",
    requestSchema: TechCreateTicketRequestSchema,
    unavailableResponse: TICKET_UNAVAILABLE,
    stepId: "tech_ticket_create",
    resolveStatus: unknownDiagnosticOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "techsupport",
        "ticket",
        { sessionId: session.id, toolCallId, summary: body.summary, diagnosticIds: body.diagnosticIds, contactPreference: body.contactPreference },
        TechCreateTicketResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_find_callback_slots",
    requestSchema: TechFindCallbackSlotsRequestSchema,
    unavailableResponse: SLOTS_UNAVAILABLE,
    stepId: "request_check",
    handler: async ({ db, session, toolCallId, body }) => {
      const result = await findTechCallbackSlots(db, { sessionId: session.id, earliestDate: body.earliestDate, timeOfDay: body.timeOfDay, latestDate: body.latestDate }, session.language);
      await recordEvent(db, session.id, {
        eventId: `${toolCallId}:request_check:succeeded:1`,
        toolCallId,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "request_check",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "succeeded",
        display: { schritt: "Rückrufkapazität geprüft", treffer: result.slots.length },
      });
      if (result.slots.length === 0) {
        return TechFindCallbackSlotsResultSchema.parse({
          found: false,
          reason: "no_slots_in_range",
          alternatives: result.alternatives.length > 0 ? result.alternatives : undefined,
          message: TECH_NO_CALLBACK_SLOTS[session.language],
        });
      }
      return TechFindCallbackSlotsResultSchema.parse({ found: true, slots: result.slots, message: techCallbackSlotsFoundMessage(result.slots.length, session.language) });
    },
  });

  registerScenarioTool(app, deps, {
    scenario: "techsupport",
    name: "tech_book_callback",
    requestSchema: TechBookCallbackRequestSchema,
    unavailableResponse: CALLBACK_UNAVAILABLE,
    stepId: "tech_callback_book",
    resolveStatus: unknownTicketOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "techsupport",
        "callback",
        { sessionId: session.id, toolCallId, ticketId: body.ticketId, expectedVersion: body.expectedVersion, slotId: body.slotId },
        TechBookCallbackResultSchema,
      ),
  });
}
