import { z } from "zod";
import { ShopCartSchema } from "./shop-cart.js";

/**
 * SPA-Routen (Bearer-Sitzungstoken) rund um den Demo-Shop (Auftrag E5-01,
 * Konzept §15.4). Anders als die snake_case-Toolverträge folgen diese Routen
 * der camelCase-Konvention der übrigen `/api/session/*`-Routen.
 */
export const ShopSelectCustomerRequestSchema = z.object({
  customerId: z.string().min(1),
});
export type ShopSelectCustomerRequest = z.infer<typeof ShopSelectCustomerRequestSchema>;

export const ShopSelectCustomerResponseSchema = z.object({
  ok: z.literal(true),
  customer: z.object({ id: z.string(), name: z.string(), segment: z.string() }),
});

export const ShopStockEntrySchema = z.object({
  sku: z.string(),
  name: z.string(),
  category: z.string(),
  price_eur: z.number(),
  physical: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  available: z.number().int(),
  /** Auftrag E8-12 §3/§4 (B-02): Nachbestandstermin/-menge, `null` wenn unbekannt. */
  restock_expected_at: z.string().nullable(),
  restock_qty: z.number().int().nonnegative().nullable(),
});
export type ShopStockEntry = z.infer<typeof ShopStockEntrySchema>;

export const ShopOrderStatusSchema = z.enum(["payment_pending", "paid", "completed", "cancelled", "payment_failed"]);
export type ShopOrderStatus = z.infer<typeof ShopOrderStatusSchema>;

export const ShopOrderStateSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  status: ShopOrderStatusSchema,
  total_eur: z.number(),
  items: z.array(
    z.object({ sku: z.string(), name: z.string(), quantity: z.number().int().positive(), unit_price_eur: z.number() }),
  ),
  paid_at: z.string().nullable(),
});
export type ShopOrderState = z.infer<typeof ShopOrderStateSchema>;

export const ShopStateResponseSchema = z.object({
  catalog: z.array(ShopStockEntrySchema),
  customer: z.object({ id: z.string(), name: z.string(), segment: z.string() }).nullable(),
  cart: ShopCartSchema,
  order: ShopOrderStateSchema.nullable(),
});
export type ShopStateResponse = z.infer<typeof ShopStateResponseSchema>;

/** Optionale Absicherung gegen eine veraltete Oberfläche (Konzept §15.4: Auftrag/Version/Betrag gebunden). */
export const ShopPayRequestSchema = z.object({
  orderId: z.string().optional(),
  version: z.number().int().positive().optional(),
});
export type ShopPayRequest = z.infer<typeof ShopPayRequestSchema>;

export const ShopPayResponseSchema = z.object({
  ok: z.literal(true),
  order: ShopOrderStateSchema,
});
export type ShopPayResponse = z.infer<typeof ShopPayResponseSchema>;

export const ShopOrderModifyResponseSchema = z.object({
  ok: z.literal(true),
  cart: ShopCartSchema,
});

export const ShopOrderCancelResponseSchema = z.object({
  ok: z.literal(true),
  order: z.object({ id: z.string(), version: z.number().int().positive(), status: z.literal("cancelled") }),
});
