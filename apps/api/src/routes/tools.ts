import {
  ShopCartGetRequestSchema,
  ShopCartRequestSchema,
  ShopCartResponseSchema,
  ShopCheckStockRequestSchema,
  ShopCheckStockResultSchema,
  ShopCustomerContextRequestSchema,
  ShopCustomerContextResponseSchema,
  ShopOrderRequestSchema,
  ShopOrderResponseSchema,
} from "@simeas/shared";
import type { ReleasedWebLanguage, ShopCartAction, ShopCartResponse, ShopCheckStockResult, ShopOrderResponse } from "@simeas/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { toolCalls } from "../db/schema.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { recordEvent, resolveActiveSession } from "../lib/events.js";
import { customerSegmentText, productDescriptionText, productNameText, translateShopSearchQuery } from "../lib/i18n/demo-content.js";
import {
  SHOP_STOCK_UNAVAILABLE,
  SHOP_CUSTOMER_DATA_UNAVAILABLE,
  SHOP_CART_NOT_CHANGEABLE,
  SHOP_CART_EMPTY,
  shopCartItemCountMessage,
  SHOP_ORDER_UNAVAILABLE,
  SHOP_ORDER_EMPTY_CART,
  shopCheckStockCountMessage,
  shopCheckStockRestockBundleText,
  shopOrderCreatedMessage,
  shopCartUpdatedMessage,
  shopCartInsufficientStockMessage,
  SHOP_CART_UNKNOWN_SKU,
  SHOP_CART_ORDER_LOCKED,
  SHOP_CART_UPDATE_FAILED,
} from "../lib/i18n/texts.js";
import { callShopWebhook } from "../lib/n8n.js";
import { cartToEur, readCartSnapshot } from "../lib/shop.js";
import { computeStepLogDeleteAfter } from "../lib/step-logs.js";

/**
 * n8n liefert `message`/`products[].name` fest deutsch (workflows/shop-check-stock.json, Auftrag
 * E10-02b §2.2 - die Workflow-JSON darf nicht geändert werden). In `de`-Sitzungen bleibt die
 * n8n-Antwort byte-identisch durchgereicht; in `en`-/`hu`-Sitzungen werden Produktnamen und
 * Zähltext hier neu aufgebaut, mit dem ursprünglichen (nicht übersetzten) Nutzer-Suchbegriff.
 *
 * Auftrag E12-03 §0/§1 (Ursachenbefund): bis zu diesem Auftrag lautete die Bedingung
 * `lang !== "en"` - ein Rest aus E10-02b, bevor es `hu` als Sitzungssprache gab. Die
 * `hu`-Zweige in `shopCheckStockCountMessage`/`shopCheckStockRestockBundleText`/`productNameText`
 * existierten bereits seit E11-02a, wurden hier aber nie aufgerufen: `hu`-Sitzungen bekamen
 * dadurch die unveränderte deutsche n8n-Antwort (Zähltext und Produktname deutsch).
 *
 * Auftrag E13-02 §2: `products[].description` kommt von n8n immer als roher i18n-Schlüssel an
 * (`demoProducts.description` enthält nie aufgelösten Text, auch nicht für `de`) - anders als
 * `name`, das für `de` bereits korrekt ist, muss die Beschreibung deshalb in **jeder** Sprache
 * aufgelöst werden, auch vor dem `de`-Kurzschluss unten.
 */
function localizeShopCheckStockResult(result: ShopCheckStockResult, originalQuery: string, quantity: number | undefined, lang: ReleasedWebLanguage): ShopCheckStockResult {
  const withDescription = result.products.map((product) => ({ ...product, description: productDescriptionText(product.sku, lang) }));
  if (lang === "de") return { ...result, products: withDescription };
  const products = withDescription.map((product) => ({ ...product, name: productNameText(product.sku, product.name, lang) }));
  let message = shopCheckStockCountMessage(products.length, originalQuery, lang);
  if (result.found && quantity && products[0].available < quantity) {
    const p = products[0];
    message += shopCheckStockRestockBundleText(p.name, p.restock_expected_at, p.restock_qty, lang);
  }
  return { ...result, products, message };
}

/**
 * n8n liefert Bestätigungstext und `items[].name` fest deutsch (workflows/shop-order-create.json,
 * nicht änderbar). Anders als bei `shop_check_stock` gab es vor diesem Auftrag hier **gar keine**
 * Sprachbehandlung (Auftrag E12-03 §0: `createOrderFromCart`/`/api/internal/shop/order/create`
 * kennen kein `lang`, dieser Handler reichte `result` unverändert durch) - betraf `en`- und
 * `hu`-Sitzungen gleichermaßen. Für `de` bleibt die n8n-Antwort byte-identisch durchgereicht.
 */
function localizeShopOrderResult(result: ShopOrderResponse, lang: ReleasedWebLanguage): ShopOrderResponse {
  if (lang === "de") return result;
  if ("items" in result) {
    const items = result.items.map((item) => ({ ...item, name: productNameText(item.sku, item.name, lang) }));
    return { ...result, items, message: shopOrderCreatedMessage(result.order_id, lang) };
  }
  if (result.error === "empty_cart") {
    return { ...result, message: SHOP_ORDER_EMPTY_CART[lang] };
  }
  return result;
}

/**
 * n8n liefert die eigene Bestätigungs-/Fehlermeldung des Werkzeugs fest deutsch
 * (workflows/shop-cart-update.json:365, nicht änderbar) - Positionsnamen in `cart.items[]`/
 * `recommendations[]` kommen dagegen bereits sprachrichtig an, weil die interne Reservierungsroute
 * (`/api/internal/shop/reserve`/`release`, `routes/internal.ts`) `lang` bereits übergibt (Auftrag
 * E12-03 §0). Für `de` bleibt die n8n-Antwort unverändert durchgereicht (byte-identisch).
 */
function localizeShopCartResult(result: ShopCartResponse, action: ShopCartAction, lang: ReleasedWebLanguage): ShopCartResponse {
  if (lang === "de") return result;
  if (result.ok) {
    return { ...result, message: shopCartUpdatedMessage(action, lang) };
  }
  if (result.error === "insufficient_stock" && result.available !== undefined) {
    return { ...result, message: shopCartInsufficientStockMessage(result.available, lang) };
  }
  if (result.error === "unknown_sku") {
    return { ...result, message: SHOP_CART_UNKNOWN_SKU[lang] };
  }
  if (result.error === "order_locked") {
    return { ...result, message: SHOP_CART_ORDER_LOCKED[lang] };
  }
  return { ...result, message: SHOP_CART_UPDATE_FAILED[lang] };
}

export function registerToolRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  // Auftrag E7-01 §3: Werkzeugrouten antworten während eines Notstopps sofort 503, bevor
  // n8n aufgerufen wird ("n8n-Aufrufe werden nicht mehr ausgelöst").
  const gate = emergencyStopGate(db);

  app.post("/api/tools/shop/check-stock", { preHandler: gate }, async (request, reply) => {
    const parsed = ShopCheckStockRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { session_token: token, query, quantity } = parsed.data;

    const session = await resolveActiveSession(db, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({ sessionId: session.id, tool: "shop_check_stock", requestJson: { query, quantity: quantity ?? null }, status: "pending", deleteAfter: computeStepLogDeleteAfter() })
      .returning({ id: toolCalls.id });

    const startedAt = Date.now();
    try {
      const result = await callShopWebhook(
        config,
        "check-stock",
        { sessionId: session.id, toolCallId: toolCall.id, query: translateShopSearchQuery(query, session.language), quantity: quantity ?? null },
        ShopCheckStockResultSchema,
      );
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "succeeded", responseJson: result, durationMs }).where(eq(toolCalls.id, toolCall.id));
      reply.send({ ...localizeShopCheckStockResult(result, query, quantity, session.language), note: "Demodaten" });
    } catch {
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "failed", durationMs }).where(eq(toolCalls.id, toolCall.id));
      await recordEvent(db, session.id, {
        eventId: `${toolCall.id}:request_check:failed:1`,
        toolCallId: toolCall.id,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "request_check",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "failed",
        display: { grund: "tool_unavailable" },
      });
      reply.status(200).send({ found: false as const, error: "tool_unavailable" as const, message: SHOP_STOCK_UNAVAILABLE[session.language] });
    }
  });

  app.post("/api/tools/shop/customer-context", { preHandler: gate }, async (request, reply) => {
    const parsed = ShopCustomerContextRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const session = await resolveActiveSession(db, parsed.data.session_token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({ sessionId: session.id, tool: "shop_customer_context", requestJson: {}, status: "pending", deleteAfter: computeStepLogDeleteAfter() })
      .returning({ id: toolCalls.id });

    const startedAt = Date.now();
    try {
      const result = await callShopWebhook(
        config,
        "customer-context",
        { sessionId: session.id, toolCallId: toolCall.id, customerId: session.selectedCustomerId },
        ShopCustomerContextResponseSchema,
      );
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "succeeded", responseJson: result, durationMs }).where(eq(toolCalls.id, toolCall.id));
      // Auftrag E10-02b2 §2: `customer.segment`/`recent_orders[].items[].name` kommen aus der
      // n8n-Workflow-JSON (nicht änderbar) und sind dort fest deutsch - hier serverseitig
      // nachübersetzt (segment per fester Wörterliste, Positionsnamen per `sku` wie beim Warenkorb).
      reply.send(
        result.customer
          ? {
              ...result,
              customer: { ...result.customer, segment: customerSegmentText(result.customer.segment, session.language) },
              recent_orders: result.recent_orders.map((order) => ({ ...order, items: order.items.map((item) => ({ ...item, name: productNameText(item.sku, item.name, session.language) })) })),
            }
          : result,
      );
    } catch {
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "failed", durationMs }).where(eq(toolCalls.id, toolCall.id));
      await recordEvent(db, session.id, {
        eventId: `${toolCall.id}:request_check:failed:1`,
        toolCallId: toolCall.id,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "request_check",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "failed",
        display: { grund: "tool_unavailable" },
      });
      reply.status(200).send({ customer: null, message: SHOP_CUSTOMER_DATA_UNAVAILABLE[session.language] });
    }
  });

  app.post("/api/tools/shop/cart", { preHandler: gate }, async (request, reply) => {
    const parsed = ShopCartRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { session_token: token, action, sku, quantity } = parsed.data;
    const session = await resolveActiveSession(db, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({ sessionId: session.id, tool: "shop_cart", requestJson: { action, sku, quantity: quantity ?? null }, status: "pending", deleteAfter: computeStepLogDeleteAfter() })
      .returning({ id: toolCalls.id });

    const startedAt = Date.now();
    try {
      const result = await callShopWebhook(
        config,
        "cart-update",
        { sessionId: session.id, toolCallId: toolCall.id, action, sku, quantity: quantity ?? null },
        ShopCartResponseSchema,
      );
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "succeeded", responseJson: result, durationMs }).where(eq(toolCalls.id, toolCall.id));
      reply.send(localizeShopCartResult(result, action, session.language));
    } catch {
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "failed", durationMs }).where(eq(toolCalls.id, toolCall.id));
      await recordEvent(db, session.id, {
        eventId: `${toolCall.id}:request_check:failed:1`,
        toolCallId: toolCall.id,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "request_check",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "failed",
        display: { grund: "tool_unavailable" },
      });
      const cart = await readCartSnapshot(db, session.id, session.language);
      reply.status(200).send({ ok: false, cart: cartToEur(cart), message: SHOP_CART_NOT_CHANGEABLE[session.language], recommendations: [] });
    }
  });

  app.post("/api/tools/shop/cart-get", { preHandler: gate }, async (request, reply) => {
    const parsed = ShopCartGetRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const session = await resolveActiveSession(db, parsed.data.session_token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const cart = await readCartSnapshot(db, session.id, session.language);
    reply.send({
      ok: true,
      cart: cartToEur(cart),
      message: cart.items.length > 0 ? shopCartItemCountMessage(cart.items.length, session.language) : SHOP_CART_EMPTY[session.language],
    });
  });

  app.post("/api/tools/shop/order", { preHandler: gate }, async (request, reply) => {
    const parsed = ShopOrderRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const session = await resolveActiveSession(db, parsed.data.session_token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({ sessionId: session.id, tool: "shop_order", requestJson: {}, status: "pending", deleteAfter: computeStepLogDeleteAfter() })
      .returning({ id: toolCalls.id });

    const startedAt = Date.now();
    try {
      const result = await callShopWebhook(config, "order-create", { sessionId: session.id, toolCallId: toolCall.id }, ShopOrderResponseSchema);
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "succeeded", responseJson: result, durationMs }).where(eq(toolCalls.id, toolCall.id));
      reply.send(localizeShopOrderResult(result, session.language));
    } catch {
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "failed", durationMs }).where(eq(toolCalls.id, toolCall.id));
      await recordEvent(db, session.id, {
        eventId: `${toolCall.id}:request_check:failed:1`,
        toolCallId: toolCall.id,
        executionId: "backend",
        workflowVersion: "1",
        stepId: "request_check",
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "failed",
        display: { grund: "tool_unavailable" },
      });
      reply.status(200).send({ error: "order_unavailable", message: SHOP_ORDER_UNAVAILABLE[session.language] });
    }
  });
}
