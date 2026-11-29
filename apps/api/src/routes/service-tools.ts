import type { ReleasedWebLanguage } from "@simeas/shared";
import {
  ServiceCommitAppointmentRequestSchema,
  ServiceCommitAppointmentResultSchema,
  ServiceFindSlotsRequestSchema,
  ServiceFindSlotsResultSchema,
  ServiceGetContextRequestSchema,
  ServiceGetContextResultSchema,
  ServiceOpenCaseRequestSchema,
  ServiceOpenCaseResultSchema,
  ServiceSearchKnowledgeRequestSchema,
  ServiceSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { recordEvent } from "../lib/events.js";
import {
  knowledgeHitsMessage,
  SERVICE_CASE_UNAVAILABLE,
  SERVICE_COMMIT_UNAVAILABLE,
  SERVICE_CONTEXT_UNAVAILABLE,
  SERVICE_KNOWLEDGE_NOT_FOUND,
  SERVICE_KNOWLEDGE_UNAVAILABLE,
  SERVICE_SLOTS_UNAVAILABLE,
} from "../lib/i18n/texts.js";
import { searchKnowledge } from "../lib/knowledge.js";
import { callScenarioWebhook } from "../lib/n8n.js";
import { registerScenarioTool } from "../lib/scenario-tools.js";

/**
 * Die fünf Werkzeuge der Service-Hotline (Auftrag E8-03 §3, Briefing §1.6) über
 * `registerScenarioTool` (Auftrag E8-01 §6). Vier laufen wie beim Shop über n8n
 * (`callScenarioWebhook`); `service_search_knowledge` läuft direkt im Handler (Briefing §4.2
 * erlaubt das ausdrücklich, sofern trotzdem ein `WorkflowEvent` entsteht - sonst dürfte
 * "Wissensdatenbank durchsucht" nie erscheinen).
 */

const CONTEXT_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false as const, error: "tool_unavailable" as const, message: SERVICE_CONTEXT_UNAVAILABLE[lang] });
const KNOWLEDGE_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false, results: [], message: SERVICE_KNOWLEDGE_UNAVAILABLE[lang] });
const SLOTS_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ found: false as const, error: "tool_unavailable" as const, message: SERVICE_SLOTS_UNAVAILABLE[lang] });
const COMMIT_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ ok: false as const, error: "tool_unavailable" as const, message: SERVICE_COMMIT_UNAVAILABLE[lang] });
const CASE_UNAVAILABLE = (lang: ReleasedWebLanguage) => ({ ok: false as const, error: "tool_unavailable" as const, message: SERVICE_CASE_UNAVAILABLE[lang] });

function unknownOrderOr200(result: unknown): number {
  const error = (result as { error?: string })?.error;
  return error === "unknown_order" || error === "unknown_case" ? 404 : 200;
}

export function registerServiceToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  const deps = { db, config, gate };

  registerScenarioTool(app, deps, {
    scenario: "support",
    name: "service_get_context",
    requestSchema: ServiceGetContextRequestSchema,
    unavailableResponse: CONTEXT_UNAVAILABLE,
    stepId: "service_customer_lookup",
    handler: async ({ session, toolCallId }) =>
      callScenarioWebhook(config, "support", "context", { sessionId: session.id, toolCallId }, ServiceGetContextResultSchema),
  });

  registerScenarioTool(app, deps, {
    scenario: "support",
    name: "service_search_knowledge",
    requestSchema: ServiceSearchKnowledgeRequestSchema,
    unavailableResponse: KNOWLEDGE_UNAVAILABLE,
    stepId: "service_knowledge_search",
    handler: async ({ db, session, toolCallId, body }) => {
      const results = searchKnowledge("support", body.query, session.language);
      await recordEvent(db, session.id, {
        eventId: `${toolCallId}:service_knowledge_search:succeeded:1`,
        toolCallId,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "service_knowledge_search",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "succeeded",
        display: { schritt: "Wissensdatenbank durchsucht", treffer: results.length },
      });
      return ServiceSearchKnowledgeResultSchema.parse({
        found: results.length > 0,
        results,
        message: results.length > 0 ? knowledgeHitsMessage(results.length, session.language) : SERVICE_KNOWLEDGE_NOT_FOUND[session.language],
      });
    },
  });

  registerScenarioTool(app, deps, {
    scenario: "support",
    name: "service_find_slots",
    requestSchema: ServiceFindSlotsRequestSchema,
    unavailableResponse: SLOTS_UNAVAILABLE,
    stepId: "service_slots_read",
    resolveStatus: unknownOrderOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "support",
        "find-slots",
        {
          sessionId: session.id,
          toolCallId,
          serviceKind: body.serviceKind,
          orderRef: body.orderRef,
          earliestDate: body.earliestDate,
          timeOfDay: body.timeOfDay,
          latestDate: body.latestDate,
        },
        ServiceFindSlotsResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "support",
    name: "service_commit_appointment",
    requestSchema: ServiceCommitAppointmentRequestSchema,
    unavailableResponse: COMMIT_UNAVAILABLE,
    stepId: "service_appointment_commit",
    resolveStatus: unknownOrderOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "support",
        "commit-appointment",
        {
          sessionId: session.id,
          toolCallId,
          action: body.action,
          slotId: body.slotId,
          orderRef: body.orderRef,
          expectedVersion: body.expectedVersion,
          serviceKind: body.serviceKind,
          caseId: body.caseId,
        },
        ServiceCommitAppointmentResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "support",
    name: "service_open_case",
    requestSchema: ServiceOpenCaseRequestSchema,
    unavailableResponse: CASE_UNAVAILABLE,
    stepId: "service_case_create",
    resolveStatus: unknownOrderOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "support",
        "open-case",
        { sessionId: session.id, toolCallId, kind: body.kind, orderRef: body.orderRef, description: body.description, customerMood: body.customerMood },
        ServiceOpenCaseResultSchema,
      ),
  });
}
