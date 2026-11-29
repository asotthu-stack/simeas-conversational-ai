import { z } from "zod";
import { AppointmentStatusSchema } from "./calendar.js";
import { KnowledgeSearchResultSchema } from "./knowledge.js";

/**
 * Verträge der Service-Hotline "SIMEAS Objektservice" (Auftrag E8-03, Briefing §1). Drei
 * Pakete (Büro-/Treppenhaus-/Fensterreinigung, `lib/scenario-rules.ts` SUPPORT_PACKAGES ist die
 * eine Quelle für Preise/Dauern), fünf Werkzeuge über `registerScenarioTool`
 * (`lib/scenario-tools.ts`, Auftrag E8-01 §6). Alle Werkzeuganfragen tragen `session_token`
 * (ElevenLabs-Konvention, wie `ShopCheckStockRequestSchema`); der Kontext (Rolle, Aufträge)
 * kommt ausschließlich aus der Sitzung, nie aus einem frei übergebenen Feld (Briefing §0.3).
 */

export const ServiceKindSchema = z.enum(["office", "stairwell", "windows"]);
export type ServiceKind = z.infer<typeof ServiceKindSchema>;

export const ServiceOrderStatusSchema = z.enum(["open", "appointment_confirmed", "manual_review", "completed"]);
export type ServiceOrderStatus = z.infer<typeof ServiceOrderStatusSchema>;

export const ServiceCaseKindSchema = z.enum(["complaint", "callback"]);
export type ServiceCaseKind = z.infer<typeof ServiceCaseKindSchema>;

export const ServiceCaseStatusSchema = z.enum(["open", "scheduled", "manual_review"]);
export type ServiceCaseStatus = z.infer<typeof ServiceCaseStatusSchema>;

/** Auftrag E8-12 §6 (B-07): Dringlichkeit eines Falls, serverseitig abgeleitet (`lib/service.ts`). */
export const ServiceCasePrioritySchema = z.enum(["normal", "high"]);
export type ServiceCasePriority = z.infer<typeof ServiceCasePrioritySchema>;

/** Optionale Stimmungsangabe des Agenten (Auftrag E8-12 §6), fließt in die Prioritätsableitung ein. */
export const CustomerMoodSchema = z.enum(["ruhig", "veraergert", "sehr_veraergert"]);
export type CustomerMood = z.infer<typeof CustomerMoodSchema>;

/** Fachliche Ablehnungen der Service-Werkzeuge, zusätzlich zu `CalendarRejectionSchema` (Briefing §1.8). */
export const ServiceRejectionSchema = z.enum([
  "unknown_order",
  "order_required",
  "order_not_open",
  "unknown_case",
  "not_eligible",
  "already_scheduled",
  "no_role_selected",
]);
export type ServiceRejection = z.infer<typeof ServiceRejectionSchema>;

const SessionTokenField = { session_token: z.string().min(32) };

export const ServiceAppointmentViewSchema = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  weekdayLabel: z.string(),
  status: AppointmentStatusSchema,
  version: z.number().int().positive(),
});
export type ServiceAppointmentView = z.infer<typeof ServiceAppointmentViewSchema>;

export const ServiceOrderViewSchema = z.object({
  orderRef: z.string(),
  serviceKind: ServiceKindSchema,
  objectLabel: z.string(),
  status: ServiceOrderStatusSchema,
  priceEur: z.number(),
  durationMinutes: z.number().int().positive(),
  version: z.number().int().positive(),
  appointment: ServiceAppointmentViewSchema.nullable(),
});
export type ServiceOrderView = z.infer<typeof ServiceOrderViewSchema>;

export const ServiceCaseViewSchema = z.object({
  caseId: z.string(),
  kind: ServiceCaseKindSchema,
  orderRef: z.string().nullable(),
  description: z.string(),
  eligible: z.boolean(),
  reason: z.string(),
  allowedServiceKind: ServiceKindSchema.nullable(),
  status: ServiceCaseStatusSchema,
  /** Auftrag E8-12 §6 (B-07). */
  priority: ServiceCasePrioritySchema,
  version: z.number().int().positive(),
  appointment: ServiceAppointmentViewSchema.nullable(),
});
export type ServiceCaseView = z.infer<typeof ServiceCaseViewSchema>;

// --- service_get_context ---------------------------------------------------------------

export const ServiceGetContextRequestSchema = z.object(SessionTokenField);
export type ServiceGetContextRequest = z.infer<typeof ServiceGetContextRequestSchema>;

export const ServiceGetContextResultSchema = z.union([
  z.object({
    found: z.literal(true),
    role: z.object({ id: z.string(), displayName: z.string(), summary: z.string(), objectLabel: z.string() }),
    orders: z.array(ServiceOrderViewSchema),
    cases: z.array(ServiceCaseViewSchema),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.literal("no_role_selected"), message: z.string() }),
  z.object({ found: z.literal(false), error: z.literal("tool_unavailable"), message: z.string() }),
]);
export type ServiceGetContextResult = z.infer<typeof ServiceGetContextResultSchema>;

// --- service_search_knowledge -----------------------------------------------------------

export const ServiceSearchKnowledgeRequestSchema = z.object({ ...SessionTokenField, query: z.string().min(1).max(200) });
export type ServiceSearchKnowledgeRequest = z.infer<typeof ServiceSearchKnowledgeRequestSchema>;

export const ServiceSearchKnowledgeResultSchema = z.object({
  found: z.boolean(),
  results: z.array(KnowledgeSearchResultSchema),
  message: z.string(),
});
export type ServiceSearchKnowledgeResult = z.infer<typeof ServiceSearchKnowledgeResultSchema>;

// --- service_find_slots ------------------------------------------------------------------

/** Vormittag = Beginn vor 12:00, Nachmittag = Beginn ab 12:00, lokale Zeit Europe/Budapest (Auftrag E8-04c §2). */
export const TimeOfDaySchema = z.enum(["morning", "afternoon"]);
export type TimeOfDay = z.infer<typeof TimeOfDaySchema>;

export const ServiceFindSlotsRequestSchema = z
  .object({
    ...SessionTokenField,
    serviceKind: ServiceKindSchema.optional(),
    /** Bestehende Auftrags-ID für eine Umbuchung - bestimmt Leistungsart/Dauer verbindlich (überschreibt `serviceKind`). */
    orderRef: z.string().min(1).optional(),
    /** Frühester gewünschter Tag (YYYY-MM-DD, lokal Europe/Budapest). Ohne Angabe: ab morgen. */
    earliestDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    /** Bevorzugte Tageszeit. Ohne Angabe: beide, gestreut (Auftrag E8-04c §2). */
    timeOfDay: TimeOfDaySchema.optional(),
    /** Spätester gewünschter Tag (YYYY-MM-DD, lokal Europe/Budapest). Ohne Angabe: `earliestDate` + 6 Tage. */
    latestDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .refine((data) => Boolean(data.serviceKind) || Boolean(data.orderRef), { message: "serviceKind oder orderRef erforderlich." });
export type ServiceFindSlotsRequest = z.infer<typeof ServiceFindSlotsRequestSchema>;

export const ServiceSlotViewSchema = z.object({
  slotId: z.string(),
  date: z.string(),
  weekdayLabel: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  team: z.string(),
});
export type ServiceSlotView = z.infer<typeof ServiceSlotViewSchema>;

export const ServiceFindSlotsResultSchema = z.union([
  z.object({ found: z.literal(true), slots: z.array(ServiceSlotViewSchema), priceEur: z.number(), durationMinutes: z.number().int().positive(), message: z.string() }),
  /** Auftrag E8-04c §2: ehrliche Antwort bei leerem Ergebnis statt found:false mit leerem slots-Array. */
  z.object({
    found: z.literal(false),
    reason: z.literal("no_slots_in_range"),
    /** Bis zu zwei Slots der jeweils anderen Tageszeit, nur wenn `timeOfDay` angegeben war. */
    alternatives: z.array(ServiceSlotViewSchema).optional(),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.union([ServiceRejectionSchema, z.literal("tool_unavailable")]), message: z.string() }),
]);
export type ServiceFindSlotsResult = z.infer<typeof ServiceFindSlotsResultSchema>;

// --- service_commit_appointment -----------------------------------------------------------

export const ServiceCommitAppointmentRequestSchema = z
  .object({
    ...SessionTokenField,
    action: z.enum(["create", "reschedule"]),
    slotId: z.string().min(1),
    /** Vom Agenten bestätigte Zusammenfassung (Briefing §0.3: Zustimmung vor jeder Schreibaktion). */
    summary: z.string().min(1).max(500),
    orderRef: z.string().min(1).optional(),
    expectedVersion: z.number().int().positive().optional(),
    serviceKind: ServiceKindSchema.optional(),
    /** Vorgangs-ID aus `service_open_case` - bucht den kostenlosen Nachbesserungstermin, nicht einen neuen Auftrag. */
    caseId: z.string().min(1).optional(),
  })
  .refine((data) => data.action !== "reschedule" || (Boolean(data.orderRef) && data.expectedVersion !== undefined), {
    message: "reschedule benötigt orderRef und expectedVersion.",
  });
export type ServiceCommitAppointmentRequest = z.infer<typeof ServiceCommitAppointmentRequestSchema>;

export const ServiceCommitAppointmentResultSchema = z.object({
  ok: z.boolean(),
  error: z
    .union([z.enum(["slot_taken", "outside_hours", "too_late_to_change", "stale_version", "unknown_resource", "not_found"]), ServiceRejectionSchema, z.literal("tool_unavailable")])
    .optional(),
  orderRef: z.string().optional(),
  order: ServiceOrderViewSchema.optional(),
  caseId: z.string().optional(),
  case: ServiceCaseViewSchema.optional(),
  appointment: ServiceAppointmentViewSchema.optional(),
  priceEur: z.number().optional(),
  freeOfCharge: z.boolean().optional(),
  message: z.string(),
});
export type ServiceCommitAppointmentResult = z.infer<typeof ServiceCommitAppointmentResultSchema>;

// --- service_open_case ---------------------------------------------------------------------

export const ServiceOpenCaseRequestSchema = z.object({
  ...SessionTokenField,
  kind: ServiceCaseKindSchema,
  orderRef: z.string().min(1).optional(),
  description: z.string().min(1).max(1000),
  /** Zustimmung des Besuchers, dass der Vorgang angelegt wird (Briefing §0.3) - muss vom Agenten vorher eingeholt worden sein. */
  consent: z.literal(true),
  /** Auftrag E8-12 §6 (B-07): optional, abwärtskompatibel - ohne Angabe bleibt `priority:"normal"`. */
  customerMood: CustomerMoodSchema.optional(),
});
export type ServiceOpenCaseRequest = z.infer<typeof ServiceOpenCaseRequestSchema>;

export const ServiceOpenCaseResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([ServiceRejectionSchema, z.literal("tool_unavailable")]).optional(),
  eligible: z.boolean().optional(),
  reason: z.string().optional(),
  caseId: z.string().optional(),
  allowedServiceKind: ServiceKindSchema.optional(),
  /** Auftrag E8-12 §6 (B-07). */
  priority: ServiceCasePrioritySchema.optional(),
  order: z.object({ orderRef: z.string(), status: ServiceOrderStatusSchema }).optional(),
  message: z.string(),
});
export type ServiceOpenCaseResult = z.infer<typeof ServiceOpenCaseResultSchema>;

// --- GET /api/session/:id/support/state -----------------------------------------------------

export const ServiceOutboxEntrySchema = z.object({
  label: z.string(),
  detail: z.string(),
});
export type ServiceOutboxEntry = z.infer<typeof ServiceOutboxEntrySchema>;

export const ServiceSessionStateResponseSchema = z.object({
  role: z.object({ id: z.string(), displayName: z.string(), summary: z.string(), objectLabel: z.string() }).nullable(),
  orders: z.array(ServiceOrderViewSchema),
  cases: z.array(ServiceCaseViewSchema),
  outbox: z.array(ServiceOutboxEntrySchema),
});
export type ServiceSessionStateResponse = z.infer<typeof ServiceSessionStateResponseSchema>;

// --- interne Verträge /api/internal/service/* (n8n -> Backend, HMAC, Auftrag E8-03 §4) --------

export const ServiceInternalContextRequestSchema = z.object({ sessionId: z.string().min(1) });
export type ServiceInternalContextRequest = z.infer<typeof ServiceInternalContextRequestSchema>;

export const ServiceInternalSlotsRequestSchema = z.object({
  sessionId: z.string().min(1),
  serviceKind: ServiceKindSchema.optional(),
  orderRef: z.string().min(1).optional(),
  earliestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  timeOfDay: TimeOfDaySchema.optional(),
  latestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type ServiceInternalSlotsRequest = z.infer<typeof ServiceInternalSlotsRequestSchema>;

export const ServiceInternalCommitRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  action: z.enum(["create", "reschedule"]),
  slotId: z.string().min(1),
  orderRef: z.string().min(1).optional(),
  expectedVersion: z.number().int().positive().optional(),
  serviceKind: ServiceKindSchema.optional(),
  caseId: z.string().min(1).optional(),
});
export type ServiceInternalCommitRequest = z.infer<typeof ServiceInternalCommitRequestSchema>;

export const ServiceInternalCaseRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  kind: ServiceCaseKindSchema,
  orderRef: z.string().min(1).optional(),
  description: z.string().min(1).max(1000),
  customerMood: CustomerMoodSchema.optional(),
});
export type ServiceInternalCaseRequest = z.infer<typeof ServiceInternalCaseRequestSchema>;
