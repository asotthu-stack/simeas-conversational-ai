import { z } from "zod";
import { AppointmentStatusSchema } from "./calendar.js";
import { KnowledgeSearchResultSchema } from "./knowledge.js";

/**
 * Verträge des technischen Supports "SIMEAS Connect" (Auftrag E8-05, Briefing §2). Zwei
 * Gerätearten (Hub H1/Node N1, `lib/tech-simulator.ts`/`lib/scenario-rules.ts` TECH_RULES ist
 * die eine Quelle für Zeiten/Codes), sieben Werkzeuge über `registerScenarioTool`
 * (`lib/scenario-tools.ts`, Auftrag E8-01 §6). Alle Werkzeuganfragen tragen `session_token`
 * (ElevenLabs-Konvention, wie bei `service.ts`); Gerätekontext kommt ausschließlich aus der
 * Sitzung, nie aus einem frei übergebenen Feld (Briefing §0.3).
 */

export const TechDeviceKindSchema = z.enum(["hub_h1", "node_n1"]);
export type TechDeviceKind = z.infer<typeof TechDeviceKindSchema>;

export const TechDeviceStatusSchema = z.enum(["online", "offline", "hung"]);
export type TechDeviceStatus = z.infer<typeof TechDeviceStatusSchema>;

/** Fiktive Diagnosecodes (Briefing §2.3): SIM-W01 schwaches Signal N1, SIM-N02 Knoten hängt, SIM-U03 bekannte Anschlussstörung. */
export const TechDiagnosticCodeSchema = z.enum(["SIM-W01", "SIM-N02", "SIM-U03"]);
export type TechDiagnosticCode = z.infer<typeof TechDiagnosticCodeSchema>;

export const TechTestTypeSchema = z.enum(["connection", "signal", "speed", "status"]);
export type TechTestType = z.infer<typeof TechTestTypeSchema>;

/** Diagnosezustand je Sitzung (Briefing §2.8). */
export const TechDiagnosisStateSchema = z.enum(["unexamined", "diagnosed", "action_pending", "verified", "escalated"]);
export type TechDiagnosisState = z.infer<typeof TechDiagnosisStateSchema>;

export const TechActionStatusSchema = z.enum(["in_progress", "done"]);
export type TechActionStatus = z.infer<typeof TechActionStatusSchema>;

export const TechTicketStatusSchema = z.enum(["open", "callback_scheduled"]);
export type TechTicketStatus = z.infer<typeof TechTicketStatusSchema>;

export const TechContactPreferenceSchema = z.enum(["phone", "email"]);
export type TechContactPreference = z.infer<typeof TechContactPreferenceSchema>;

export const TechTicketPrioritySchema = z.enum(["normal", "high"]);
export type TechTicketPriority = z.infer<typeof TechTicketPrioritySchema>;

/** Rückruf-Tageszeit (Briefing/E8-04c-Muster) - eigene, kleine Kopie statt Kopplung an `service.ts`. */
export const TechTimeOfDaySchema = z.enum(["morning", "afternoon"]);
export type TechTimeOfDay = z.infer<typeof TechTimeOfDaySchema>;

const DateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Fachliche Ablehnungen der Technik-Werkzeuge, zusätzlich zu `CalendarRejectionSchema` (Briefing §2.6/§2.8). */
export const TechRejectionSchema = z.enum(["unknown_device", "not_confirmed", "action_in_progress", "unknown_diagnostic", "unknown_ticket", "no_role_selected"]);
export type TechRejection = z.infer<typeof TechRejectionSchema>;

const SessionTokenField = { session_token: z.string().min(32) };

export const TechDeviceViewSchema = z.object({
  deviceId: z.string(),
  kind: TechDeviceKindSchema,
  status: TechDeviceStatusSchema,
  signalLevel: z.number().int().nullable(),
  location: z.string().nullable(),
  version: z.number().int().positive(),
});
export type TechDeviceView = z.infer<typeof TechDeviceViewSchema>;

export const TechDiagnosticValuesSchema = z.record(z.string(), z.union([z.string(), z.number()]));

export const TechDiagnosticViewSchema = z.object({
  diagnosticId: z.string(),
  deviceId: z.string(),
  testType: TechTestTypeSchema,
  code: TechDiagnosticCodeSchema.nullable(),
  values: TechDiagnosticValuesSchema,
  simulated: z.literal(true),
  createdAt: z.string(),
});
export type TechDiagnosticView = z.infer<typeof TechDiagnosticViewSchema>;

export const TechCallbackViewSchema = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  weekdayLabel: z.string(),
  status: AppointmentStatusSchema,
  version: z.number().int().positive(),
});
export type TechCallbackView = z.infer<typeof TechCallbackViewSchema>;

export const TechTicketViewSchema = z.object({
  ticketId: z.string(),
  summary: z.string(),
  diagnosticIds: z.array(z.string()),
  stepsTaken: z.array(z.string()),
  contactPreference: TechContactPreferenceSchema,
  priority: TechTicketPrioritySchema,
  status: TechTicketStatusSchema,
  version: z.number().int().positive(),
  callback: TechCallbackViewSchema.nullable(),
});
export type TechTicketView = z.infer<typeof TechTicketViewSchema>;

// --- tech_get_context -------------------------------------------------------------------------

export const TechGetContextRequestSchema = z.object(SessionTokenField);
export type TechGetContextRequest = z.infer<typeof TechGetContextRequestSchema>;

export const TechGetContextResultSchema = z.union([
  z.object({
    found: z.literal(true),
    role: z.object({ id: z.string(), displayName: z.string(), summary: z.string(), contractRef: z.string() }),
    devices: z.array(TechDeviceViewSchema),
    tickets: z.array(TechTicketViewSchema),
    diagnosisState: TechDiagnosisStateSchema,
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.literal("no_role_selected"), message: z.string() }),
  z.object({ found: z.literal(false), error: z.literal("tool_unavailable"), message: z.string() }),
]);
export type TechGetContextResult = z.infer<typeof TechGetContextResultSchema>;

// --- tech_search_knowledge ----------------------------------------------------------------------

export const TechSearchKnowledgeRequestSchema = z.object({ ...SessionTokenField, query: z.string().min(1).max(200), deviceKind: TechDeviceKindSchema.optional() });
export type TechSearchKnowledgeRequest = z.infer<typeof TechSearchKnowledgeRequestSchema>;

export const TechSearchKnowledgeResultSchema = z.object({
  found: z.boolean(),
  results: z.array(KnowledgeSearchResultSchema),
  message: z.string(),
});
export type TechSearchKnowledgeResult = z.infer<typeof TechSearchKnowledgeResultSchema>;

// --- tech_run_diagnostics ------------------------------------------------------------------------

export const TechRunDiagnosticsRequestSchema = z.object({ ...SessionTokenField, deviceId: z.string().min(1), testType: TechTestTypeSchema });
export type TechRunDiagnosticsRequest = z.infer<typeof TechRunDiagnosticsRequestSchema>;

export const TechRunDiagnosticsResultSchema = z.union([
  z.object({
    found: z.literal(true),
    diagnosticId: z.string(),
    deviceId: z.string(),
    testType: TechTestTypeSchema,
    code: TechDiagnosticCodeSchema.nullable(),
    values: TechDiagnosticValuesSchema,
    simulated: z.literal(true),
    createdAt: z.string(),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.union([TechRejectionSchema, z.literal("tool_unavailable")]), message: z.string() }),
]);
export type TechRunDiagnosticsResult = z.infer<typeof TechRunDiagnosticsResultSchema>;

// --- tech_restart_node ----------------------------------------------------------------------------

export const TechRestartNodeRequestSchema = z.object({
  ...SessionTokenField,
  deviceId: z.string().min(1),
  /** Zustimmung des Anrufers vor der Aktion (Briefing §0.3/§2.2) - ohne `true` keine Aktion. */
  confirmed: z.boolean(),
  expectedVersion: z.number().int().positive(),
});
export type TechRestartNodeRequest = z.infer<typeof TechRestartNodeRequestSchema>;

export const TechRestartNodeResultSchema = z.object({
  ok: z.boolean(),
  status: TechActionStatusSchema.optional(),
  actionId: z.string().optional(),
  device: TechDeviceViewSchema.optional(),
  error: z.union([TechRejectionSchema, z.literal("stale_version"), z.literal("tool_unavailable")]).optional(),
  message: z.string(),
});
export type TechRestartNodeResult = z.infer<typeof TechRestartNodeResultSchema>;

// --- tech_create_ticket ----------------------------------------------------------------------------

export const TechCreateTicketRequestSchema = z.object({
  ...SessionTokenField,
  summary: z.string().min(1).max(500),
  /** Nur tatsächlich vorhandene Diagnose-IDs dieser Sitzung (Auftrag E8-05 §3) - sonst 400. */
  diagnosticIds: z.array(z.string().min(1)).min(1),
  contactPreference: TechContactPreferenceSchema,
  /** Zustimmung des Anrufers (Briefing §0.3), muss vorher eingeholt worden sein. */
  consent: z.literal(true),
});
export type TechCreateTicketRequest = z.infer<typeof TechCreateTicketRequestSchema>;

export const TechCreateTicketResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([TechRejectionSchema, z.literal("tool_unavailable")]).optional(),
  ticketId: z.string().optional(),
  ticket: TechTicketViewSchema.optional(),
  message: z.string(),
});
export type TechCreateTicketResult = z.infer<typeof TechCreateTicketResultSchema>;

// --- tech_find_callback_slots -------------------------------------------------------------------

export const TechFindCallbackSlotsRequestSchema = z.object({
  ...SessionTokenField,
  earliestDate: DateStringSchema.optional(),
  timeOfDay: TechTimeOfDaySchema.optional(),
  latestDate: DateStringSchema.optional(),
});
export type TechFindCallbackSlotsRequest = z.infer<typeof TechFindCallbackSlotsRequestSchema>;

export const TechCallbackSlotViewSchema = z.object({
  slotId: z.string(),
  date: z.string(),
  weekdayLabel: z.string(),
  startTime: z.string(),
  endTime: z.string(),
});
export type TechCallbackSlotView = z.infer<typeof TechCallbackSlotViewSchema>;

export const TechFindCallbackSlotsResultSchema = z.union([
  z.object({ found: z.literal(true), slots: z.array(TechCallbackSlotViewSchema), message: z.string() }),
  z.object({ found: z.literal(false), reason: z.literal("no_slots_in_range"), alternatives: z.array(TechCallbackSlotViewSchema).optional(), message: z.string() }),
  z.object({ found: z.literal(false), error: z.literal("tool_unavailable"), message: z.string() }),
]);
export type TechFindCallbackSlotsResult = z.infer<typeof TechFindCallbackSlotsResultSchema>;

// --- tech_book_callback ----------------------------------------------------------------------------

export const TechBookCallbackRequestSchema = z.object({
  ...SessionTokenField,
  ticketId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  slotId: z.string().min(1),
});
export type TechBookCallbackRequest = z.infer<typeof TechBookCallbackRequestSchema>;

export const TechBookCallbackResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([z.enum(["slot_taken", "outside_hours", "too_late_to_change", "stale_version", "unknown_resource", "not_found"]), TechRejectionSchema, z.literal("tool_unavailable")]).optional(),
  ticket: TechTicketViewSchema.optional(),
  message: z.string(),
});
export type TechBookCallbackResult = z.infer<typeof TechBookCallbackResultSchema>;

// --- GET /api/session/:id/techsupport/state -----------------------------------------------------

export const TechOutboxEntrySchema = z.object({ label: z.string(), detail: z.string() });
export type TechOutboxEntry = z.infer<typeof TechOutboxEntrySchema>;

export const TechActionViewSchema = z.object({
  actionId: z.string(),
  deviceId: z.string(),
  status: TechActionStatusSchema,
  createdAt: z.string(),
});
export type TechActionView = z.infer<typeof TechActionViewSchema>;

export const TechSessionStateResponseSchema = z.object({
  role: z.object({ id: z.string(), displayName: z.string(), summary: z.string(), contractRef: z.string() }).nullable(),
  devices: z.array(TechDeviceViewSchema),
  diagnostics: z.array(TechDiagnosticViewSchema),
  diagnosisState: TechDiagnosisStateSchema,
  actions: z.array(TechActionViewSchema),
  tickets: z.array(TechTicketViewSchema),
  outbox: z.array(TechOutboxEntrySchema),
  t0Date: z.string().nullable(),
});
export type TechSessionStateResponse = z.infer<typeof TechSessionStateResponseSchema>;

// --- POST /api/session/:id/techsupport/relocate-node (Besucheraktion, Auftrag E8-05 §4) --------

/** Erfolgsform; eine nicht anwendbare Aktion antwortet `409` mit dem generischen `ApiError` (wie `role_locked` bei der Rollenwahl), nicht Teil dieses Schemas. */
export const TechRelocateNodeResponseSchema = z.object({ ok: z.literal(true), device: TechDeviceViewSchema });
export type TechRelocateNodeResponse = z.infer<typeof TechRelocateNodeResponseSchema>;

// --- interne Verträge /api/internal/techsupport/* (n8n -> Backend, HMAC, Auftrag E8-05 §5) -------

export const TechInternalContextRequestSchema = z.object({ sessionId: z.string().min(1) });
export type TechInternalContextRequest = z.infer<typeof TechInternalContextRequestSchema>;

export const TechInternalDiagnosticsRequestSchema = z.object({ sessionId: z.string().min(1), deviceId: z.string().min(1), testType: TechTestTypeSchema });
export type TechInternalDiagnosticsRequest = z.infer<typeof TechInternalDiagnosticsRequestSchema>;

export const TechInternalRestartRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  deviceId: z.string().min(1),
  confirmed: z.boolean(),
  expectedVersion: z.number().int().positive(),
});
export type TechInternalRestartRequest = z.infer<typeof TechInternalRestartRequestSchema>;

export const TechInternalTicketRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  summary: z.string().min(1).max(500),
  diagnosticIds: z.array(z.string().min(1)).min(1),
  contactPreference: TechContactPreferenceSchema,
});
export type TechInternalTicketRequest = z.infer<typeof TechInternalTicketRequestSchema>;

export const TechInternalCallbackRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  ticketId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  slotId: z.string().min(1),
});
export type TechInternalCallbackRequest = z.infer<typeof TechInternalCallbackRequestSchema>;
