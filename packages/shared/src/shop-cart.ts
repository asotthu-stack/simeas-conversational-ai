import { z } from "zod";

/**
 * Kundenkontext- und Warenkorbverträge der Bestell-Hotline (Konzept §15,
 * Auftrag E5-01). ElevenLabs-Toolaufrufe senden/erhalten snake_case-Felder
 * (wie beim bestehenden `shop_check_stock`), Ticket-E-Mail und Kundenrolle
 * bleiben getrennt (Konzept §15.1).
 */
export const ShopCustomerSchema = z.object({
  id: z.string(),
  name: z.string(),
  segment: z.string(),
});
export type ShopCustomer = z.infer<typeof ShopCustomerSchema>;

export const ShopCustomerOrderLineSchema = z.object({
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int().positive(),
});

export const ShopCustomerOrderSchema = z.object({
  order_ref: z.string(),
  date: z.string(),
  items: z.array(ShopCustomerOrderLineSchema),
});

export const ShopCustomerContextRequestSchema = z.object({
  session_token: z.string().min(32),
});
export type ShopCustomerContextRequest = z.infer<typeof ShopCustomerContextRequestSchema>;

export const ShopCustomerContextResponseSchema = z.union([
  z.object({
    customer: ShopCustomerSchema,
    recent_orders: z.array(ShopCustomerOrderSchema),
    note: z.literal("Demodaten"),
  }),
  z.object({
    customer: z.null(),
    message: z.string(),
  }),
]);
export type ShopCustomerContextResponse = z.infer<typeof ShopCustomerContextResponseSchema>;

/** Warenkorbzustand (Konzept §15.4): sitzungsweit, für Tool- und SPA-Routen gleich. */
export const ShopCartStatusSchema = z.enum(["open", "reserved", "order_pending", "paid", "completed", "cancelled", "expired"]);
export type ShopCartStatus = z.infer<typeof ShopCartStatusSchema>;

export const ShopCartItemSchema = z.object({
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int().positive(),
  unit_price_eur: z.number(),
  line_total_eur: z.number(),
});
export type ShopCartItem = z.infer<typeof ShopCartItemSchema>;

export const ShopCartSchema = z.object({
  items: z.array(ShopCartItemSchema),
  total_eur: z.number(),
  status: ShopCartStatusSchema,
  version: z.number().int().nonnegative(),
});
export type ShopCart = z.infer<typeof ShopCartSchema>;

export const ShopCartActionSchema = z.enum(["add", "set", "remove"]);
export type ShopCartAction = z.infer<typeof ShopCartActionSchema>;

/** `quantity` ist für `add`/`set` Pflicht; `remove` entfernt die Position vollständig (Auftrag E5-01). */
export const ShopCartRequestSchema = z
  .object({
    session_token: z.string().min(32),
    action: ShopCartActionSchema,
    sku: z.string().min(1),
    quantity: z.number().int().positive().optional(),
  })
  .refine((body) => body.action === "remove" || body.quantity !== undefined, {
    message: "quantity ist für action 'add'/'set' erforderlich.",
    path: ["quantity"],
  });
export type ShopCartRequest = z.infer<typeof ShopCartRequestSchema>;

export const ShopCartErrorSchema = z.enum(["insufficient_stock", "unknown_sku", "order_locked"]);
export type ShopCartError = z.infer<typeof ShopCartErrorSchema>;

/**
 * Zusatzangebot (Konzept §15.3, Auftrag E5-03): höchstens zwei Artikel, nur
 * verfügbar und noch nicht im Warenkorb, mit belegbarem deutschem Grund.
 */
export const ShopRecommendationSchema = z.object({
  sku: z.string(),
  name: z.string(),
  price_eur: z.number(),
  available: z.number().int().positive(),
  reason: z.string(),
});
export type ShopRecommendation = z.infer<typeof ShopRecommendationSchema>;

export const ShopCartResponseSchema = z.object({
  ok: z.boolean(),
  cart: ShopCartSchema,
  message: z.string(),
  error: ShopCartErrorSchema.optional(),
  available: z.number().int().nonnegative().optional(),
  /** Leer bei `remove` oder Fehlern (Auftrag E5-03 §1); sonst höchstens zwei Einträge. */
  recommendations: z.array(ShopRecommendationSchema).max(2).default([]),
});
export type ShopCartResponse = z.infer<typeof ShopCartResponseSchema>;

export const ShopCartGetRequestSchema = z.object({
  session_token: z.string().min(32),
});
export type ShopCartGetRequest = z.infer<typeof ShopCartGetRequestSchema>;

export const ShopOrderRequestSchema = z.object({
  session_token: z.string().min(32),
  confirm: z.literal(true),
});
export type ShopOrderRequest = z.infer<typeof ShopOrderRequestSchema>;

export const ShopOrderItemSchema = z.object({
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int().positive(),
  unit_price_eur: z.number(),
});

export const ShopOrderResultSchema = z.object({
  order_id: z.string(),
  version: z.number().int().positive(),
  total_eur: z.number(),
  items: z.array(ShopOrderItemSchema),
  message: z.string(),
});
export type ShopOrderResult = z.infer<typeof ShopOrderResultSchema>;

export const ShopOrderErrorResponseSchema = z.object({
  error: z.enum(["empty_cart", "order_unavailable"]),
  message: z.string(),
});

export const ShopOrderResponseSchema = z.union([ShopOrderResultSchema, ShopOrderErrorResponseSchema]);
export type ShopOrderResponse = z.infer<typeof ShopOrderResponseSchema>;
