import { z } from "zod";

/**
 * Verträge des fiktiven Patientenservice "SIMEAS DemoCare" (Szenario `emotive`, Auftrag E15-01).
 * Fünf Werkzeuge über `registerScenarioTool` (`apps/api/src/lib/scenario-tools.ts`); Regelwerte
 * stehen einzig in `apps/api/src/lib/scenario-rules.ts` (`EMOTIVE_RULES`). Eingabefelder der
 * Werkzeuge in `snake_case` (ElevenLabs-Konvention wie `shop_open_complaint`), Antworten in
 * `camelCase`. Fachgrenze: weder Eingaben noch Antworten tragen Gesundheitsangaben - einziges
 * freies Feld ist die sachliche, hart begrenzte Kurzzusammenfassung.
 */

export const EMOTIVE_SUMMARY_MAX_CHARS = 200;
export const EMOTIVE_FEEDBACK_COMMENT_MAX_CHARS = 300;

export const EmotiveCaseKindSchema = z.enum(["waitlist", "callback", "other"]);
export type EmotiveCaseKind = z.infer<typeof EmotiveCaseKindSchema>;

export const EmotiveRejectionSchema = z.enum([
  "offer_expired",
  "slot_taken",
  "stale_version",
  "already_booked",
  "invalid_kind",
  "summary_too_long",
  "not_found",
  "no_role_selected",
]);
export type EmotiveRejection = z.infer<typeof EmotiveRejectionSchema>;

const SessionTokenField = { session_token: z.string().min(32) };
const DateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const EmotiveAppointmentViewSchema = z.object({
  appointmentId: z.string(),
  label: z.string(),
  startsAt: z.string(),
  /** Gesprochene Form in der Praxis-Zeitzone - das Feld, das der Agent vorliest (E15-07a). */
  startsAtLabel: z.string(),
  durationMinutes: z.number().int(),
});
export type EmotiveAppointmentView = z.infer<typeof EmotiveAppointmentViewSchema>;

export const EmotiveSlotViewSchema = z.object({
  slotId: z.string(),
  startsAt: z.string(),
  startsAtLabel: z.string(),
  durationMinutes: z.number().int(),
  label: z.string(),
});
export type EmotiveSlotView = z.infer<typeof EmotiveSlotViewSchema>;

export const EmotiveCaseViewSchema = z.object({
  caseNo: z.string(),
  kind: EmotiveCaseKindSchema,
  summary: z.string(),
  state: z.literal("open"),
});
export type EmotiveCaseView = z.infer<typeof EmotiveCaseViewSchema>;

export const EmotiveHandoffViewSchema = z.object({ state: z.literal("noted"), note: z.string().nullable() });
export type EmotiveHandoffView = z.infer<typeof EmotiveHandoffViewSchema>;

// --- Werkzeuge ---------------------------------------------------------------------------------

export const EmotiveGetContextRequestSchema = z.object(SessionTokenField);
export type EmotiveGetContextRequest = z.infer<typeof EmotiveGetContextRequestSchema>;

export const EmotiveGetContextResultSchema = z.union([
  z.object({
    found: z.literal(true),
    patient: z.object({ demoId: z.string(), displayName: z.string(), version: z.number().int() }),
    cancelledAppointment: z.object({ label: z.string(), startsAt: z.string(), startsAtLabel: z.string() }),
    bookedAppointment: EmotiveAppointmentViewSchema.nullable(),
    openCases: z.array(EmotiveCaseViewSchema),
    handoff: EmotiveHandoffViewSchema.nullable(),
    /** Nur vorhanden, wenn der Hinweis für den Agenten sichtbar ist (`hint_visible_to_agent`). */
    rolePlayHint: z.string().optional(),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.string(), message: z.string() }),
]);
export type EmotiveGetContextResult = z.infer<typeof EmotiveGetContextResultSchema>;

export const EmotiveFindAppointmentsRequestSchema = z.object({
  ...SessionTokenField,
  from_date: DateStringSchema.optional(),
  time_of_day: z.enum(["morning", "afternoon", "any"]).optional(),
});
export type EmotiveFindAppointmentsRequest = z.infer<typeof EmotiveFindAppointmentsRequestSchema>;

export const EmotiveFindAppointmentsResultSchema = z.union([
  z.object({ found: z.literal(true), offerId: z.string(), expiresAt: z.string(), expiresInMinutes: z.number().int().min(0), slots: z.array(EmotiveSlotViewSchema), message: z.string() }),
  z.object({ found: z.literal(false), error: z.string(), message: z.string() }),
]);
export type EmotiveFindAppointmentsResult = z.infer<typeof EmotiveFindAppointmentsResultSchema>;

export const EmotiveBookAppointmentRequestSchema = z.object({
  ...SessionTokenField,
  offer_id: z.string().min(1).max(64),
  slot_id: z.string().min(1).max(64),
  expected_version: z.number().int().min(1),
});
export type EmotiveBookAppointmentRequest = z.infer<typeof EmotiveBookAppointmentRequestSchema>;

export const EmotiveBookAppointmentResultSchema = z.union([
  z.object({ ok: z.literal(true), appointment: EmotiveAppointmentViewSchema, version: z.number().int(), alreadyBooked: z.boolean(), message: z.string() }),
  z.object({ ok: z.literal(false), error: z.string(), message: z.string() }),
]);
export type EmotiveBookAppointmentResult = z.infer<typeof EmotiveBookAppointmentResultSchema>;

/** `kind` und `summary` bewusst nur als Zeichenketten (Obergrenze gegen Missbrauch): `invalid_kind`/`summary_too_long` entscheidet die Fachlogik, nicht das Schema. */
export const EmotiveCreateCaseRequestSchema = z.object({
  ...SessionTokenField,
  kind: z.string().min(1).max(40),
  summary: z.string().min(1).max(2000),
  idempotency_key: z.string().min(1).max(100).optional(),
});
export type EmotiveCreateCaseRequest = z.infer<typeof EmotiveCreateCaseRequestSchema>;

export const EmotiveCreateCaseResultSchema = z.union([
  z.object({ ok: z.literal(true), caseNo: z.string(), kind: EmotiveCaseKindSchema, nextSteps: z.string(), message: z.string() }),
  z.object({ ok: z.literal(false), error: z.string(), message: z.string() }),
]);
export type EmotiveCreateCaseResult = z.infer<typeof EmotiveCreateCaseResultSchema>;

export const EmotiveRequestHandoffRequestSchema = z.object({ ...SessionTokenField, note: z.string().min(1).max(2000).optional() });
export type EmotiveRequestHandoffRequest = z.infer<typeof EmotiveRequestHandoffRequestSchema>;

export const EmotiveRequestHandoffResultSchema = z.union([
  z.object({ ok: z.literal(true), state: z.literal("noted"), message: z.string() }),
  z.object({ ok: z.literal(false), error: z.string(), message: z.string() }),
]);
export type EmotiveRequestHandoffResult = z.infer<typeof EmotiveRequestHandoffResultSchema>;

// --- Sitzungsroute -----------------------------------------------------------------------------

export const EmotiveFeedbackRequestSchema = z.object({
  takenSeriously: z.enum(["yes", "partly", "no"]),
  pace: z.enum(["ok", "too_fast", "too_slow"]),
  nextStepClear: z.enum(["yes", "no"]),
  comment: z.string().max(EMOTIVE_FEEDBACK_COMMENT_MAX_CHARS).optional(),
});
export type EmotiveFeedbackRequest = z.infer<typeof EmotiveFeedbackRequestSchema>;

export const EmotiveFeedbackViewSchema = z.object({
  takenSeriously: z.enum(["yes", "partly", "no"]),
  pace: z.enum(["ok", "too_fast", "too_slow"]),
  nextStepClear: z.enum(["yes", "no"]),
  comment: z.string().nullable(),
});
export type EmotiveFeedbackView = z.infer<typeof EmotiveFeedbackViewSchema>;

export const EmotiveSessionStateResponseSchema = z.object({
  role: z.object({ id: z.string(), displayName: z.string(), summary: z.string() }).nullable(),
  patient: z.object({ demoId: z.string(), displayName: z.string(), version: z.number().int() }).nullable(),
  /** Abgesagter Originaltermin und - falls gebucht - der neue Termin. */
  appointments: z.array(EmotiveAppointmentViewSchema.extend({ state: z.enum(["cancelled", "booked"]) })),
  activeOffer: z.object({ offerId: z.string(), expiresAt: z.string(), slots: z.array(EmotiveSlotViewSchema) }).nullable(),
  cases: z.array(EmotiveCaseViewSchema),
  handoff: EmotiveHandoffViewSchema.nullable(),
  feedback: EmotiveFeedbackViewSchema.nullable(),
  outbox: z.array(z.object({ label: z.string(), detail: z.string() })),
  t0Date: z.string().nullable(),
});
export type EmotiveSessionStateResponse = z.infer<typeof EmotiveSessionStateResponseSchema>;

// --- Interne Rückrufe (n8n -> /api/internal/emotive/*, HMAC; `operationId` = toolCallId) --------

export const EmotiveInternalContextRequestSchema = z.object({ sessionId: z.string().min(1) });
export const EmotiveInternalFindRequestSchema = z.object({
  sessionId: z.string().min(1),
  fromDate: DateStringSchema.optional(),
  timeOfDay: z.enum(["morning", "afternoon", "any"]).optional(),
});
export const EmotiveInternalBookRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  offerId: z.string().min(1),
  slotId: z.string().min(1),
  expectedVersion: z.number().int().min(1),
});
export const EmotiveInternalCaseRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  kind: z.string().min(1),
  summary: z.string().min(1),
  idempotencyKey: z.string().min(1).optional(),
});
export const EmotiveInternalHandoffRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  note: z.string().min(1).optional(),
});
