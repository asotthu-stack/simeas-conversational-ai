import { z } from "zod";

/**
 * Verträge der Hotelrezeption "Hotel Seebogen" (Auftrag E8-07, Briefing §3). Vier
 * Zimmerkategorien (`lib/scenario-rules.ts` HOTEL_CATEGORIES/HOTEL_RULES ist die eine Quelle für
 * Preise/Grenzen), sieben Werkzeuge über `registerScenarioTool` (`lib/scenario-tools.ts`,
 * Auftrag E8-01 §6). Alle Werkzeuganfragen tragen `session_token` (ElevenLabs-Konvention, wie
 * `service.ts`/`techsupport.ts`); der Kontext (Rolle, Buchungen) kommt ausschließlich aus der
 * Sitzung, nie aus einem frei übergebenen Feld (Briefing §0.3).
 */

export const HotelCategorySchema = z.enum(["single", "comfort_double", "superior_double", "family"]);
export type HotelCategory = z.infer<typeof HotelCategorySchema>;

export const HotelBookingStatusSchema = z.enum(["confirmed", "cancelled", "checked_in"]);
export type HotelBookingStatus = z.infer<typeof HotelBookingStatusSchema>;

export const HotelGuestRequestTypeSchema = z.enum(["late_arrival", "late_checkout", "reception_callback"]);
export type HotelGuestRequestType = z.infer<typeof HotelGuestRequestTypeSchema>;

export const HotelGuestRequestStatusSchema = z.enum(["noted", "pending_review"]);
export type HotelGuestRequestStatus = z.infer<typeof HotelGuestRequestStatusSchema>;

/** Auftrag E8-12 §6 (B-07): Dringlichkeit eines Gästewunsches, serverseitig abgeleitet (`lib/hotel.ts`). */
export const HotelGuestRequestPrioritySchema = z.enum(["normal", "high"]);
export type HotelGuestRequestPriority = z.infer<typeof HotelGuestRequestPrioritySchema>;

/** Fachliche Ablehnungen der Hotel-Werkzeuge (Briefing §3.2/§3.6/§3.8, Auftrag E8-07 §3). */
export const HotelRejectionSchema = z.enum([
  "invalid_dates",
  "too_many_nights",
  "too_many_persons",
  "occupancy_exceeded",
  "no_availability",
  "parking_unavailable",
  "unknown_booking",
  "quote_expired",
  "quote_not_found",
  "quote_mismatch",
  "stale_version",
  "too_late_to_change",
  "too_late_to_cancel",
  "booking_checked_in",
  "not_confirmed",
  "no_role_selected",
]);
export type HotelRejection = z.infer<typeof HotelRejectionSchema>;

const SessionTokenField = { session_token: z.string().min(32) };
const DateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ChildrenAgesSchema = z.array(z.number().int().min(0).max(17)).max(4);

/** Optionale Stimmungsangabe des Agenten (Auftrag E8-12 §6), fließt in die Prioritätsableitung ein - dieselbe Definition wie `service.ts` `CustomerMoodSchema`, hier bewusst eigenständig geführt (kein Querimport zwischen Szenario-Vertragsdateien). */
export const HotelCustomerMoodSchema = z.enum(["ruhig", "veraergert", "sehr_veraergert"]);
export type HotelCustomerMood = z.infer<typeof HotelCustomerMoodSchema>;

export const HotelPositionSchema = z.object({ label: z.string(), totalEur: z.number() });
export type HotelPosition = z.infer<typeof HotelPositionSchema>;

export const HotelBookingViewSchema = z.object({
  bookingId: z.string(),
  status: HotelBookingStatusSchema,
  version: z.number().int().positive(),
  category: HotelCategorySchema,
  arrivalDate: z.string(),
  departureDate: z.string(),
  weekdayLabelArrival: z.string(),
  weekdayLabelDeparture: z.string(),
  nights: z.number().int().positive(),
  adults: z.number().int().positive(),
  childrenAges: ChildrenAgesSchema,
  breakfast: z.boolean(),
  parking: z.boolean(),
  positions: z.array(HotelPositionSchema),
  totalEur: z.number(),
  arrivalNote: z.string().nullable(),
});
export type HotelBookingView = z.infer<typeof HotelBookingViewSchema>;

export const HotelGuestRequestViewSchema = z.object({
  requestId: z.string(),
  bookingId: z.string(),
  type: HotelGuestRequestTypeSchema,
  status: HotelGuestRequestStatusSchema,
  description: z.string(),
  /** Auftrag E8-12 §6 (B-07). */
  priority: HotelGuestRequestPrioritySchema,
  createdAt: z.string(),
});
export type HotelGuestRequestView = z.infer<typeof HotelGuestRequestViewSchema>;

// --- hotel_get_context ---------------------------------------------------------------------

export const HotelGetContextRequestSchema = z.object(SessionTokenField);
export type HotelGetContextRequest = z.infer<typeof HotelGetContextRequestSchema>;

export const HotelGetContextResultSchema = z.union([
  z.object({
    found: z.literal(true),
    role: z.object({ id: z.string(), displayName: z.string(), summary: z.string() }),
    bookings: z.array(HotelBookingViewSchema),
    guestRequests: z.array(HotelGuestRequestViewSchema),
    t0Date: z.string().nullable(),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.literal("no_role_selected"), message: z.string() }),
  z.object({ found: z.literal(false), error: z.literal("tool_unavailable"), message: z.string() }),
]);
export type HotelGetContextResult = z.infer<typeof HotelGetContextResultSchema>;

// --- hotel_search_knowledge ------------------------------------------------------------------

export const HotelSearchKnowledgeRequestSchema = z.object({ ...SessionTokenField, query: z.string().min(1).max(200), topic: z.string().min(1).max(100).optional() });
export type HotelSearchKnowledgeRequest = z.infer<typeof HotelSearchKnowledgeRequestSchema>;

export const HotelSearchKnowledgeResultSchema = z.object({
  found: z.boolean(),
  results: z.array(z.object({ documentId: z.string(), version: z.string(), title: z.string(), excerpt: z.string() })),
  message: z.string(),
});
export type HotelSearchKnowledgeResult = z.infer<typeof HotelSearchKnowledgeResultSchema>;

// --- hotel_find_availability -----------------------------------------------------------------

export const HotelFindAvailabilityRequestSchema = z.object({
  ...SessionTokenField,
  arrivalDate: DateStringSchema,
  departureDate: DateStringSchema,
  adults: z.number().int().min(1).max(4),
  childrenAges: ChildrenAgesSchema.optional(),
  accessible: z.boolean().optional(),
  parking: z.boolean().optional(),
  category: HotelCategorySchema.optional(),
});
export type HotelFindAvailabilityRequest = z.infer<typeof HotelFindAvailabilityRequestSchema>;

export const HotelCategoryOptionSchema = z.object({
  category: HotelCategorySchema,
  available: z.boolean(),
  priceEur: z.number(),
  maxOccupancy: z.number().int().positive(),
  accessibleNote: z.string().nullable(),
  recommended: z.boolean(),
});
export type HotelCategoryOption = z.infer<typeof HotelCategoryOptionSchema>;

export const HotelNearbyPeriodSchema = z.object({
  arrivalDate: z.string(),
  departureDate: z.string(),
  weekdayLabelArrival: z.string(),
  weekdayLabelDeparture: z.string(),
  availableCategories: z.array(HotelCategorySchema),
});
export type HotelNearbyPeriod = z.infer<typeof HotelNearbyPeriodSchema>;

export const HotelFindAvailabilityResultSchema = z.union([
  z.object({
    found: z.literal(true),
    categories: z.array(HotelCategoryOptionSchema),
    parkingAvailable: z.boolean().nullable(),
    message: z.string(),
  }),
  z.object({
    found: z.literal(false),
    reason: z.literal("no_availability"),
    categories: z.array(HotelCategoryOptionSchema),
    parkingAvailable: z.boolean().nullable(),
    alternatives: z.object({ otherCategories: z.array(HotelCategoryOptionSchema), nearbyPeriod: HotelNearbyPeriodSchema.nullable() }),
    message: z.string(),
  }),
  z.object({ found: z.literal(false), error: z.union([HotelRejectionSchema, z.literal("tool_unavailable")]), message: z.string() }),
]);
export type HotelFindAvailabilityResult = z.infer<typeof HotelFindAvailabilityResultSchema>;

// --- hotel_quote_stay -------------------------------------------------------------------------

export const HotelQuoteStayRequestSchema = z.object({
  ...SessionTokenField,
  category: HotelCategorySchema,
  arrivalDate: DateStringSchema,
  departureDate: DateStringSchema,
  adults: z.number().int().min(1).max(4),
  childrenAges: ChildrenAgesSchema.optional(),
  breakfast: z.boolean(),
  parking: z.boolean(),
  accessible: z.boolean().optional(),
  /** Nur für eine Änderung einer bestehenden Buchung (Briefing §3.6) - ohne Angabe: neue Buchung. */
  bookingId: z.string().min(1).optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type HotelQuoteStayRequest = z.infer<typeof HotelQuoteStayRequestSchema>;

export const HotelQuoteStayResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([HotelRejectionSchema, z.literal("tool_unavailable")]).optional(),
  quoteId: z.string().optional(),
  category: HotelCategorySchema.optional(),
  positions: z.array(HotelPositionSchema).optional(),
  totalEur: z.number().optional(),
  previousTotalEur: z.number().optional(),
  differenceEur: z.number().optional(),
  version: z.number().int().positive().optional(),
  expiresAt: z.string().optional(),
  alternatives: z.object({ otherCategories: z.array(HotelCategoryOptionSchema), nearbyPeriod: HotelNearbyPeriodSchema.nullable() }).optional(),
  message: z.string(),
});
export type HotelQuoteStayResult = z.infer<typeof HotelQuoteStayResultSchema>;

// --- hotel_commit_booking ----------------------------------------------------------------------

export const HotelCommitBookingRequestSchema = z
  .object({
    ...SessionTokenField,
    quoteId: z.string().min(1),
    action: z.enum(["create", "modify"]),
    /** Kein `z.literal(true)`: eine fehlende Zustimmung ist eine fachliche Ablehnung (`not_confirmed`), keine Eingabeablehnung. */
    consent: z.boolean(),
    bookingId: z.string().min(1).optional(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .refine((data) => data.action !== "modify" || (Boolean(data.bookingId) && data.expectedVersion !== undefined), {
    message: "modify benötigt bookingId und expectedVersion.",
  });
export type HotelCommitBookingRequest = z.infer<typeof HotelCommitBookingRequestSchema>;

export const HotelCommitBookingResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([HotelRejectionSchema, z.literal("tool_unavailable")]).optional(),
  alreadyCommitted: z.boolean().optional(),
  booking: HotelBookingViewSchema.optional(),
  alternatives: z.object({ otherCategories: z.array(HotelCategoryOptionSchema), nearbyPeriod: HotelNearbyPeriodSchema.nullable() }).optional(),
  message: z.string(),
});
export type HotelCommitBookingResult = z.infer<typeof HotelCommitBookingResultSchema>;

// --- hotel_cancel_booking ----------------------------------------------------------------------

export const HotelCancelBookingRequestSchema = z.object({
  ...SessionTokenField,
  bookingId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  /** Muss `true` sein - für diese Aktion gibt es keine eigene `not_confirmed`-Fachablehnung (anders als `hotel_commit_booking`). */
  confirmed: z.literal(true),
});
export type HotelCancelBookingRequest = z.infer<typeof HotelCancelBookingRequestSchema>;

export const HotelCancelBookingResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([HotelRejectionSchema, z.literal("tool_unavailable")]).optional(),
  booking: HotelBookingViewSchema.optional(),
  message: z.string(),
});
export type HotelCancelBookingResult = z.infer<typeof HotelCancelBookingResultSchema>;

// --- hotel_create_guest_request ------------------------------------------------------------------

export const HotelCreateGuestRequestRequestSchema = z.object({
  ...SessionTokenField,
  bookingId: z.string().min(1),
  type: HotelGuestRequestTypeSchema,
  description: z.string().min(1).max(500),
  consent: z.literal(true),
  /** Auftrag E8-12 §6 (B-07): optional, abwärtskompatibel - ohne Angabe bleibt `priority:"normal"`. */
  customerMood: HotelCustomerMoodSchema.optional(),
});
export type HotelCreateGuestRequestRequest = z.infer<typeof HotelCreateGuestRequestRequestSchema>;

export const HotelCreateGuestRequestResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([HotelRejectionSchema, z.literal("tool_unavailable")]).optional(),
  requestId: z.string().optional(),
  request: HotelGuestRequestViewSchema.optional(),
  message: z.string(),
});
export type HotelCreateGuestRequestResult = z.infer<typeof HotelCreateGuestRequestResultSchema>;

// --- GET /api/session/:id/hotel/state -----------------------------------------------------------

export const HotelOutboxEntrySchema = z.object({ label: z.string(), detail: z.string() });
export type HotelOutboxEntry = z.infer<typeof HotelOutboxEntrySchema>;

export const HotelOccupancyNightSchema = z.object({
  date: z.string(),
  weekdayLabel: z.string(),
  categories: z.record(HotelCategorySchema, z.object({ free: z.number().int(), total: z.number().int() })),
  parking: z.object({ free: z.number().int(), total: z.number().int() }),
});
export type HotelOccupancyNight = z.infer<typeof HotelOccupancyNightSchema>;

export const HotelActiveQuoteSchema = z.object({
  quoteId: z.string(),
  category: HotelCategorySchema,
  arrivalDate: z.string(),
  departureDate: z.string(),
  totalEur: z.number(),
  expiresAt: z.string(),
  bookingId: z.string().nullable(),
  /** Auftrag E8-10 §8 (Befund K-06): erlaubt dem Kalender, die Parkplatzzeile während einer laufenden, noch nicht committeten Anfrage zu markieren (E8-08 §5.2 Restpunkt 1). */
  parking: z.boolean(),
});
export type HotelActiveQuote = z.infer<typeof HotelActiveQuoteSchema>;

export const HotelSessionStateResponseSchema = z.object({
  role: z.object({ id: z.string(), displayName: z.string(), summary: z.string() }).nullable(),
  bookings: z.array(HotelBookingViewSchema),
  activeQuote: HotelActiveQuoteSchema.nullable(),
  guestRequests: z.array(HotelGuestRequestViewSchema),
  occupancy: z.array(HotelOccupancyNightSchema),
  outbox: z.array(HotelOutboxEntrySchema),
  t0Date: z.string().nullable(),
});
export type HotelSessionStateResponse = z.infer<typeof HotelSessionStateResponseSchema>;

// --- interne Verträge /api/internal/hotel/* (n8n -> Backend, HMAC, Auftrag E8-07 §4) -------------

export const HotelInternalContextRequestSchema = z.object({ sessionId: z.string().min(1) });
export type HotelInternalContextRequest = z.infer<typeof HotelInternalContextRequestSchema>;

export const HotelInternalAvailabilityRequestSchema = z.object({
  sessionId: z.string().min(1),
  arrivalDate: DateStringSchema,
  departureDate: DateStringSchema,
  adults: z.number().int().min(1).max(4),
  childrenAges: ChildrenAgesSchema.optional(),
  accessible: z.boolean().optional(),
  parking: z.boolean().optional(),
  category: HotelCategorySchema.optional(),
});
export type HotelInternalAvailabilityRequest = z.infer<typeof HotelInternalAvailabilityRequestSchema>;

export const HotelInternalQuoteRequestSchema = z.object({
  sessionId: z.string().min(1),
  category: HotelCategorySchema,
  arrivalDate: DateStringSchema,
  departureDate: DateStringSchema,
  adults: z.number().int().min(1).max(4),
  childrenAges: ChildrenAgesSchema.optional(),
  breakfast: z.boolean(),
  parking: z.boolean(),
  accessible: z.boolean().optional(),
  bookingId: z.string().min(1).optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type HotelInternalQuoteRequest = z.infer<typeof HotelInternalQuoteRequestSchema>;

export const HotelInternalCommitRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  quoteId: z.string().min(1),
  action: z.enum(["create", "modify"]),
  consent: z.boolean(),
  bookingId: z.string().min(1).optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type HotelInternalCommitRequest = z.infer<typeof HotelInternalCommitRequestSchema>;

export const HotelInternalCancelRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  bookingId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
});
export type HotelInternalCancelRequest = z.infer<typeof HotelInternalCancelRequestSchema>;

export const HotelInternalGuestRequestRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  bookingId: z.string().min(1),
  type: HotelGuestRequestTypeSchema,
  description: z.string().min(1).max(500),
  customerMood: HotelCustomerMoodSchema.optional(),
});
export type HotelInternalGuestRequestRequest = z.infer<typeof HotelInternalGuestRequestRequestSchema>;
