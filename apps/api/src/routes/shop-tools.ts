import type { ReleasedWebLanguage, ShopNotifyRestockResult, ShopOpenComplaintResult } from "@simeas/shared";
import {
  ShopNotifyRestockRequestSchema,
  ShopNotifyRestockResultSchema,
  ShopOpenComplaintRequestSchema,
  ShopOpenComplaintResultSchema,
} from "@simeas/shared";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { SHOP_NOTIFY_RESTOCK_UNAVAILABLE, SHOP_OPEN_COMPLAINT_UNAVAILABLE } from "../lib/i18n/texts.js";
import { callScenarioWebhook } from "../lib/n8n.js";
import { registerScenarioTool } from "../lib/scenario-tools.js";

/**
 * Die zwei neuen Shop-Werkzeuge aus Auftrag E8-12 (§2 B-01, §3 B-02) über `registerScenarioTool`
 * (Auftrag E8-01 §6), wie Service/Hotel/Technik - anders als die fünf bestehenden Shop-Routen
 * (`routes/tools.ts`, E5-01-Muster über `callShopWebhook`), die unverändert bleiben (Auftrag
 * E8-01 §6: "dürfen umziehen ... sonst bleiben sie"). `idempotency_key` ist ein optionales,
 * vom Agenten mitgegebenes Feld - fließt als zusätzlicher, expliziter Idempotenzschlüssel in
 * `lib/shop.ts` ein; ohne Angabe greift wie bei jedem anderen Szenario-Werkzeug der interne
 * `toolCallId`.
 */

const COMPLAINT_UNAVAILABLE = (lang: ReleasedWebLanguage): ShopOpenComplaintResult => ({ ok: false, error: "tool_unavailable", message: SHOP_OPEN_COMPLAINT_UNAVAILABLE[lang] });
const RESTOCK_UNAVAILABLE = (lang: ReleasedWebLanguage): ShopNotifyRestockResult => ({ ok: false, error: "tool_unavailable", message: SHOP_NOTIFY_RESTOCK_UNAVAILABLE[lang] });

/** Auftrag E8-12 §2: eine fremde/unbekannte Bestellnummer gibt nichts preis (echtes 404), wie `service_open_case`. */
function unknownOrderOr200(result: unknown): number {
  return (result as { error?: string })?.error === "unknown_order" ? 404 : 200;
}

export function registerShopExtraToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  const deps = { db, config, gate };

  registerScenarioTool(app, deps, {
    scenario: "shop",
    name: "shop_open_complaint",
    requestSchema: ShopOpenComplaintRequestSchema,
    unavailableResponse: COMPLAINT_UNAVAILABLE,
    stepId: "shop_complaint_create",
    resolveStatus: unknownOrderOr200,
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "shop",
        "open-complaint",
        {
          sessionId: session.id,
          toolCallId,
          category: body.category,
          description: body.description,
          customerWish: body.customer_wish,
          customerMood: body.customer_mood,
          orderRef: body.order_ref,
          sku: body.sku,
          requestCallback: body.request_callback,
          idempotencyKey: body.idempotency_key,
        },
        ShopOpenComplaintResultSchema,
      ),
  });

  registerScenarioTool(app, deps, {
    scenario: "shop",
    name: "shop_notify_restock",
    requestSchema: ShopNotifyRestockRequestSchema,
    unavailableResponse: RESTOCK_UNAVAILABLE,
    stepId: "shop_restock_notify",
    handler: async ({ session, toolCallId, body }) =>
      callScenarioWebhook(
        config,
        "shop",
        "notify-restock",
        { sessionId: session.id, toolCallId, sku: body.sku, quantity: body.quantity, channel: body.channel, idempotencyKey: body.idempotency_key },
        ShopNotifyRestockResultSchema,
      ),
  });
}
