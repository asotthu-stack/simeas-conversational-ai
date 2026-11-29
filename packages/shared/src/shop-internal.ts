import { z } from "zod";

/**
 * Interne Verträge `/api/internal/shop/*` (n8n → Backend, nur 127.0.0.1, HMAC,
 * Auftrag E5-01 §"Unverrückbare Regeln"). Jede schreibende Operation trägt
 * eine `operationId`: Wiederholung mit derselben ID liefert dasselbe Ergebnis,
 * ohne die Datenbank erneut zu ändern (siehe `apps/api/src/lib/shop.ts`,
 * `withIdempotency`).
 */
const OperationBaseSchema = z.object({
  operationId: z.string().min(1),
  sessionId: z.string().min(1),
});

export const ShopReserveRequestSchema = OperationBaseSchema.extend({
  sku: z.string().min(1),
  action: z.enum(["add", "set"]),
  quantity: z.number().int().positive(),
});
export type ShopReserveRequest = z.infer<typeof ShopReserveRequestSchema>;

export const ShopReleaseRequestSchema = OperationBaseSchema.extend({
  sku: z.string().min(1),
});
export type ShopReleaseRequest = z.infer<typeof ShopReleaseRequestSchema>;

export const ShopOrderCreateRequestSchema = OperationBaseSchema;
export type ShopOrderCreateRequest = z.infer<typeof ShopOrderCreateRequestSchema>;

export const ShopOrderSettleRequestSchema = OperationBaseSchema.extend({
  orderId: z.string().min(1),
  orderVersion: z.number().int().positive(),
  amountCents: z.number().int().nonnegative(),
  currency: z.literal("EUR"),
});
export type ShopOrderSettleRequest = z.infer<typeof ShopOrderSettleRequestSchema>;

/** Cent-basierte Warenkorb-Nutzlast, wie `/reserve` und `/release` sie an n8n zurückgeben. */
export const ShopInternalCartSchema = z.object({
  items: z.array(
    z.object({
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      unitPriceCents: z.number().int().nonnegative(),
    }),
  ),
  totalCents: z.number().int().nonnegative(),
  status: z.string(),
  version: z.number().int().nonnegative(),
});
export type ShopInternalCart = z.infer<typeof ShopInternalCartSchema>;

/** Cent-basierte Zusatzangebots-Nutzlast (Auftrag E5-03 §1); n8n wandelt `priceCents` nach `price_eur` und reicht durch. */
export const ShopInternalRecommendationSchema = z.object({
  sku: z.string(),
  name: z.string(),
  priceCents: z.number().int().nonnegative(),
  available: z.number().int().positive(),
  reason: z.string(),
});
export type ShopInternalRecommendation = z.infer<typeof ShopInternalRecommendationSchema>;

export const ShopReserveResultSchema = z.object({
  ok: z.boolean(),
  cart: ShopInternalCartSchema,
  error: z.enum(["insufficient_stock", "unknown_sku", "order_locked"]).optional(),
  available: z.number().int().nonnegative().optional(),
  /** Leer bei `release`, Fehlern oder wenn kein passendes Zubehör verfügbar ist. */
  recommendations: z.array(ShopInternalRecommendationSchema).max(2),
});
export type ShopReserveResult = z.infer<typeof ShopReserveResultSchema>;

export const ShopOrderCreateResultSchema = z.object({
  ok: z.boolean(),
  order: z
    .object({
      id: z.string(),
      version: z.number().int().positive(),
      totalCents: z.number().int().nonnegative(),
      currency: z.literal("EUR"),
      items: z.array(
        z.object({
          sku: z.string(),
          name: z.string(),
          quantity: z.number().int().positive(),
          unitPriceCents: z.number().int().nonnegative(),
        }),
      ),
    })
    .optional(),
  error: z.literal("empty_cart").optional(),
});
export type ShopOrderCreateResult = z.infer<typeof ShopOrderCreateResultSchema>;

/**
 * Auftrag E12-04f: ersetzt die direkten Postgres-Knoten "Read stock"/"Read
 * customer"/"Read orders" in `workflows/shop-check-stock.json` und
 * `shop-customer-context.json` (bislang fest gegen `simeas_test`, unabhängig
 * von `env`). Feldnamen entsprechen 1:1 den bisherigen SQL-Spalten.
 */
export const ShopInternalStockSearchRequestSchema = z.object({
  sessionId: z.string().min(1),
  query: z.string().min(1),
  category: z.string().nullable(),
});
export type ShopInternalStockSearchRequest = z.infer<typeof ShopInternalStockSearchRequestSchema>;

export const ShopInternalStockRowSchema = z.object({
  sku: z.string(),
  name: z.string(),
  /** i18n-Schlüssel (`shop.product.<sku>.description`), nie aufgelöster Text (Auftrag E13-02 §2). */
  description: z.string(),
  price_cents: z.number().int().nonnegative(),
  physical: z.number().int(),
  reserved: z.number().int(),
  restock_expected_at: z.string().nullable(),
  restock_qty: z.number().int().nullable(),
});
export type ShopInternalStockRow = z.infer<typeof ShopInternalStockRowSchema>;

export const ShopInternalStockSearchResultSchema = z.object({
  rows: z.array(ShopInternalStockRowSchema),
});
export type ShopInternalStockSearchResult = z.infer<typeof ShopInternalStockSearchResultSchema>;

export const ShopInternalCustomerLookupRequestSchema = z.object({
  customerId: z.string().min(1),
});
export type ShopInternalCustomerLookupRequest = z.infer<typeof ShopInternalCustomerLookupRequestSchema>;

export const ShopInternalCustomerLookupResultSchema = z.object({
  customer: z
    .object({
      id: z.string(),
      name: z.string(),
      segment: z.string(),
    })
    .nullable(),
});
export type ShopInternalCustomerLookupResult = z.infer<typeof ShopInternalCustomerLookupResultSchema>;

export const ShopInternalCustomerOrdersRequestSchema = z.object({
  customerId: z.string().min(1),
});
export type ShopInternalCustomerOrdersRequest = z.infer<typeof ShopInternalCustomerOrdersRequestSchema>;

export const ShopInternalCustomerOrdersResultSchema = z.object({
  orders: z.array(
    z.object({
      order_ref: z.string(),
      order_date: z.string(),
      items: z.array(z.object({ sku: z.string(), name: z.string(), quantity: z.number().int().positive() })),
    }),
  ),
});
export type ShopInternalCustomerOrdersResult = z.infer<typeof ShopInternalCustomerOrdersResultSchema>;

export const ShopOrderSettleResultSchema = z.object({
  ok: z.boolean(),
  order: z
    .object({
      id: z.string(),
      version: z.number().int().positive(),
      status: z.literal("completed"),
      totalCents: z.number().int().nonnegative(),
      currency: z.literal("EUR"),
      paidAt: z.string(),
    })
    .optional(),
  error: z.enum(["order_not_found", "version_mismatch", "amount_mismatch", "not_pending", "session_expired"]).optional(),
});
export type ShopOrderSettleResult = z.infer<typeof ShopOrderSettleResultSchema>;
