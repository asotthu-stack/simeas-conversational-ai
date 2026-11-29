import { z } from "zod";

/**
 * Verträge der zwei neuen Shop-Werkzeuge aus Auftrag E8-12 (§2 B-01, §3 B-02, Grundlage
 * `Docs/Etappen/E8-11-Transkriptanalyse.md` §3/§4/§5): `shop_open_complaint` (Reklamation/
 * Eskalation) und `shop_notify_restock` (Nachbestands-Benachrichtigung). Gleiches Muster wie
 * `service.ts`/`hotel.ts`: ElevenLabs-Toolverträge in snake_case mit `session_token`, interne
 * `/api/internal/shop/*`-Verträge (n8n → Backend, HMAC) in camelCase mit `operationId`.
 */

export const ShopComplaintCategorySchema = z.enum(["defekt", "falschlieferung", "lieferverzug", "unvollstaendig", "sonstiges"]);
export type ShopComplaintCategory = z.infer<typeof ShopComplaintCategorySchema>;

export const ShopComplaintWishSchema = z.enum(["ersatz", "erstattung", "reparatur", "rueckruf", "offen"]);
export type ShopComplaintWish = z.infer<typeof ShopComplaintWishSchema>;

export const ShopComplaintMoodSchema = z.enum(["ruhig", "veraergert", "sehr_veraergert"]);
export type ShopComplaintMood = z.infer<typeof ShopComplaintMoodSchema>;

export const ShopComplaintPrioritySchema = z.enum(["normal", "high"]);
export type ShopComplaintPriority = z.infer<typeof ShopComplaintPrioritySchema>;

export const ShopComplaintStatusSchema = z.enum(["open", "escalated"]);
export type ShopComplaintStatus = z.infer<typeof ShopComplaintStatusSchema>;

/** Fachliche Ablehnungen von `shop_open_complaint`/`shop_notify_restock` (Auftrag E8-12 §2/§3). */
export const ShopComplaintRejectionSchema = z.enum(["invalid_input", "unknown_order", "stale_version"]);
export type ShopComplaintRejection = z.infer<typeof ShopComplaintRejectionSchema>;

export const ShopRestockRejectionSchema = z.enum(["invalid_input", "unknown_sku", "no_restock_planned"]);
export type ShopRestockRejection = z.infer<typeof ShopRestockRejectionSchema>;

const SessionTokenField = { session_token: z.string().min(32) };

// --- shop_open_complaint (Auftrag E8-12 §2, B-01) ------------------------------------------------

/**
 * `idempotency_key` ist zusätzlich zur ohnehin serverseitig über `toolCallId` erzwungenen
 * Idempotenz (`registerScenarioTool`/`withIdempotency`, wie bei jedem anderen Szenario-Werkzeug)
 * ein optionales, vom Agenten mitgegebenes Feld - wird gesetzt als zusätzlicher, expliziter
 * Idempotenzschlüssel verwendet (`lib/shop.ts` `openShopComplaint`), ohne Angabe greift wie
 * gewohnt der interne `toolCallId`. Funktioniert ausdrücklich auch ohne gewählte Kundenrolle
 * (Auftrag: "Gast").
 */
export const ShopOpenComplaintRequestSchema = z.object({
  ...SessionTokenField,
  category: ShopComplaintCategorySchema,
  description: z.string().min(1).max(500),
  customer_wish: ShopComplaintWishSchema,
  customer_mood: ShopComplaintMoodSchema,
  order_ref: z.string().min(1).optional(),
  sku: z.string().min(1).optional(),
  request_callback: z.boolean().optional(),
  idempotency_key: z.string().min(1).optional(),
});
export type ShopOpenComplaintRequest = z.infer<typeof ShopOpenComplaintRequestSchema>;

export const ShopOpenComplaintResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([ShopComplaintRejectionSchema, z.literal("tool_unavailable")]).optional(),
  complaintRef: z.string().optional(),
  /** Zur Anzeige gespiegelte Eingabefelder (Auftrag E8-12 §4: Reklamationskarte zeigt Kategorie/Wunsch ohne zweiten Aufruf). */
  category: ShopComplaintCategorySchema.optional(),
  customerWish: ShopComplaintWishSchema.optional(),
  priority: ShopComplaintPrioritySchema.optional(),
  status: ShopComplaintStatusSchema.optional(),
  /** "Rückruf durch die Teamleitung bis <Wochentag, HH:MM Uhr>" oder `null` ohne Eskalation. */
  callbackPromise: z.string().nullable().optional(),
  nextStepText: z.string().optional(),
  alreadyCommitted: z.boolean().optional(),
  message: z.string(),
});
export type ShopOpenComplaintResult = z.infer<typeof ShopOpenComplaintResultSchema>;

// --- shop_notify_restock (Auftrag E8-12 §3, B-02) -------------------------------------------------

export const ShopNotifyRestockChannelSchema = z.enum(["rueckruf", "email"]);
export type ShopNotifyRestockChannel = z.infer<typeof ShopNotifyRestockChannelSchema>;

export const ShopNotifyRestockRequestSchema = z.object({
  ...SessionTokenField,
  sku: z.string().min(1),
  quantity: z.number().int().positive(),
  channel: ShopNotifyRestockChannelSchema,
  idempotency_key: z.string().min(1).optional(),
});
export type ShopNotifyRestockRequest = z.infer<typeof ShopNotifyRestockRequestSchema>;

export const ShopNotifyRestockResultSchema = z.object({
  ok: z.boolean(),
  error: z.union([ShopRestockRejectionSchema, z.literal("tool_unavailable")]).optional(),
  notificationRef: z.string().optional(),
  sku: z.string().optional(),
  quantity: z.number().int().positive().optional(),
  expectedAt: z.string().nullable().optional(),
  channel: ShopNotifyRestockChannelSchema.optional(),
  confirmationText: z.string().optional(),
  alreadyCommitted: z.boolean().optional(),
  message: z.string(),
});
export type ShopNotifyRestockResult = z.infer<typeof ShopNotifyRestockResultSchema>;

// --- interne Verträge /api/internal/shop/* (n8n -> Backend, HMAC, analog service.ts/hotel.ts) -----

export const ShopInternalComplaintRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  category: ShopComplaintCategorySchema,
  description: z.string().min(1).max(500),
  customerWish: ShopComplaintWishSchema,
  customerMood: ShopComplaintMoodSchema,
  orderRef: z.string().min(1).optional(),
  sku: z.string().min(1).optional(),
  requestCallback: z.boolean().optional(),
});
export type ShopInternalComplaintRequest = z.infer<typeof ShopInternalComplaintRequestSchema>;

export const ShopInternalRestockRequestSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
  sku: z.string().min(1),
  quantity: z.number().int().positive(),
  channel: ShopNotifyRestockChannelSchema,
});
export type ShopInternalRestockRequest = z.infer<typeof ShopInternalRestockRequestSchema>;
