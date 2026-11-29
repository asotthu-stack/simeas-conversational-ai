import { z } from "zod";

/**
 * Vertrag des Werkzeugs `shop_check_stock` (Konzept §16, Auftrag E4-01).
 * Die ElevenLabs-Toolkonfiguration sendet snake_case-Felder; das Backend
 * antwortet mit demselben Bestandsvertrag, den n8n liefert, ergänzt um
 * `note: "Demodaten"`.
 */
export const ShopCheckStockRequestSchema = z.object({
  session_token: z.string().min(32),
  query: z.string().min(1).max(200),
  quantity: z.number().int().positive().optional(),
});

export type ShopCheckStockRequest = z.infer<typeof ShopCheckStockRequestSchema>;

export const ShopStockProductSchema = z.object({
  sku: z.string(),
  name: z.string(),
  /**
   * Auftrag E13-02 §2/§3.2: n8n liefert hier den rohen i18n-Schlüssel aus `demoProducts.description`
   * durch - `routes/tools.ts` löst ihn vor der Antwort an den Agenten in der Sitzungssprache auf
   * (`productDescriptionText`), damit der Agent nie den Schlüssel selbst sieht. Optional, weil der
   * gemeinsame n8n-Workflow (ein Container für test UND prod) das Feld erst nach manuellem Import
   * durch den PM sendet (siehe Bericht §3.2) - ohne `.optional()` würde jede `shop_check_stock`-
   * Antwort schon vor diesem Import an der Schemaprüfung scheitern (`tool_unavailable`).
   */
  description: z.string().optional(),
  price_eur: z.number(),
  physical: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  available: z.number().int(),
  /**
   * Auftrag E8-12 §3 (B-02): Nachbestandstermin/-menge, `null` wenn für diesen Artikel kein
   * Termin bekannt ist - Rückwärtskompatibilität gewahrt (beide Felder additiv, bestehende
   * Felder unverändert). Format YYYY-MM-DD wie andere Datumsfelder dieses Vertrags.
   */
  restock_expected_at: z.string().nullable(),
  restock_qty: z.number().int().nonnegative().nullable(),
});

export type ShopStockProduct = z.infer<typeof ShopStockProductSchema>;

export const ShopCheckStockResultSchema = z.object({
  found: z.boolean(),
  products: z.array(ShopStockProductSchema),
  message: z.string(),
});

export type ShopCheckStockResult = z.infer<typeof ShopCheckStockResultSchema>;

export const ShopCheckStockResponseSchema = z.union([
  ShopCheckStockResultSchema.extend({ note: z.literal("Demodaten") }),
  z.object({
    found: z.literal(false),
    error: z.literal("tool_unavailable"),
    message: z.string(),
  }),
]);

export type ShopCheckStockResponse = z.infer<typeof ShopCheckStockResponseSchema>;
