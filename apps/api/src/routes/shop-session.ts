import { ShopOrderSettleResultSchema, ShopPayRequestSchema, ShopSelectCustomerRequestSchema } from "@simeas/shared";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { demoCustomers, demoOrders, demoProducts, demoStock, toolCalls } from "../db/schema.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { requireActiveSessionById } from "../lib/events.js";
import { customerSegmentText, productNameText } from "../lib/i18n/demo-content.js";
import type { ReleasedWebLanguage } from "@simeas/shared";
import { callShopWebhook } from "../lib/n8n.js";
import { cancelOrder, cartToEur, centsToEur, modifyOrder, paySettleOperationId, readCartSnapshot, selectCustomerForSession } from "../lib/shop.js";
import { computeStepLogDeleteAfter } from "../lib/step-logs.js";
import { requireUuidParam } from "../lib/uuid-guard.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

function orderItemsToEur(items: Array<{ sku: string; name: string; quantity: number; unitPriceCents: number }>, lang: ReleasedWebLanguage) {
  return items.map((item) => ({ sku: item.sku, name: productNameText(item.sku, item.name, lang), quantity: item.quantity, unit_price_eur: centsToEur(item.unitPriceCents) }));
}

/**
 * Shop-Routen der Sitzungs-SPA (Bearer-Sitzungstoken, Auftrag E5-01 §"Routen").
 * Getrennt von `routes/session.ts`, um dessen bestehende Sitzungsrouten nicht
 * anzufassen; `requireActiveSessionById` teilt dieselbe Prüfung wie `/end`.
 */
export function registerShopSessionRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  // Auftrag E7-01 §3: alle Shop-Sitzungsrouten antworten während eines Notstopps sofort 503.
  const gate = emergencyStopGate(db);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor `gate`, damit eine ungültige UUID
  // keine Datenbankabfrage auslöst.
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  app.post<{ Params: { id: string } }>("/api/session/:id/shop/customer", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const parsed = ShopSelectCustomerRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }

    const result = await selectCustomerForSession(db, id, parsed.data.customerId, session.language);
    if (!result.ok) {
      const status = result.error === "unknown_customer" ? 404 : 409;
      reply.status(status).send(errorBody(result.error, result.error === "unknown_customer" ? "Unbekannter Kunde." : "Auftrag bereits angelegt, Kundenwahl gesperrt."));
      return;
    }
    reply.send({ ok: true, customer: result.customer });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/shop/state", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = request.query.token ?? bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const stockRows = await db
      .select({
        sku: demoStock.sku,
        name: demoProducts.name,
        category: demoProducts.category,
        priceCents: demoProducts.priceCents,
        physical: demoStock.physical,
        reserved: demoStock.reserved,
        restockExpectedAt: demoStock.restockExpectedAt,
        restockQty: demoStock.restockQty,
      })
      .from(demoStock)
      .innerJoin(demoProducts, eq(demoProducts.sku, demoStock.sku))
      .where(eq(demoStock.sessionId, id));

    let customer: { id: string; name: string; segment: string } | null = null;
    if (session.selectedCustomerId) {
      const [row] = await db.select().from(demoCustomers).where(eq(demoCustomers.id, session.selectedCustomerId)).limit(1);
      customer = row ? { id: row.id, name: row.name, segment: customerSegmentText(row.segment, session.language) } : null;
    }

    const cart = cartToEur(await readCartSnapshot(db, id, session.language));

    const [orderRow] = await db.select().from(demoOrders).where(eq(demoOrders.sessionId, id)).orderBy(desc(demoOrders.createdAt)).limit(1);
    const order = orderRow
      ? {
          id: orderRow.id,
          version: orderRow.version,
          status: orderRow.status as "payment_pending" | "paid" | "completed" | "cancelled" | "payment_failed",
          total_eur: centsToEur(orderRow.totalCents),
          items: orderItemsToEur(orderRow.items, session.language),
          paid_at: orderRow.paidAt ? orderRow.paidAt.toISOString() : null,
        }
      : null;

    reply.send({
      catalog: stockRows.map((row) => ({
        sku: row.sku,
        name: productNameText(row.sku, row.name, session.language),
        category: row.category,
        price_eur: centsToEur(row.priceCents),
        physical: row.physical,
        reserved: row.reserved,
        available: row.physical - row.reserved,
        restock_expected_at: row.restockExpectedAt,
        restock_qty: row.restockQty,
      })),
      customer,
      cart,
      order,
    });
  });

  app.post<{ Params: { id: string } }>("/api/session/:id/shop/pay", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const parsedBody = ShopPayRequestSchema.safeParse(request.body ?? {});
    if (!parsedBody.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }

    const [order] = await db.select().from(demoOrders).where(eq(demoOrders.sessionId, id)).orderBy(desc(demoOrders.createdAt)).limit(1);
    if (!order || order.status !== "payment_pending") {
      reply.status(409).send(errorBody("no_pending_order", "Kein zahlungsbereiter Auftrag vorhanden."));
      return;
    }
    if (parsedBody.data.orderId && parsedBody.data.orderId !== order.id) {
      reply.status(409).send(errorBody("order_mismatch", "Auftrag stimmt nicht mit dem aktuellen Auftrag überein."));
      return;
    }
    if (parsedBody.data.version && parsedBody.data.version !== order.version) {
      reply.status(409).send(errorBody("version_mismatch", "Auftragsversion hat sich geändert, bitte Ansicht neu laden."));
      return;
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({ sessionId: id, tool: "shop_pay", requestJson: { orderId: order.id, orderVersion: order.version }, status: "pending", deleteAfter: computeStepLogDeleteAfter() })
      .returning({ id: toolCalls.id });
    const operationId = paySettleOperationId(order.id, order.version);
    const startedAt = Date.now();

    try {
      const result = await callShopWebhook(
        config,
        "payment",
        { sessionId: id, toolCallId: toolCall.id, operationId, orderId: order.id, orderVersion: order.version, amountCents: order.totalCents, currency: order.currency },
        ShopOrderSettleResultSchema,
      );
      await db
        .update(toolCalls)
        .set({ status: result.ok ? "succeeded" : "failed", responseJson: result, durationMs: Date.now() - startedAt })
        .where(eq(toolCalls.id, toolCall.id));

      if (!result.ok || !result.order) {
        const status = result.error === "order_not_found" ? 404 : 409;
        reply.status(status).send(errorBody(result.error ?? "payment_rejected", "Demo-Zahlung konnte nicht verbucht werden."));
        return;
      }
      reply.send({
        ok: true,
        order: {
          id: result.order.id,
          version: result.order.version,
          status: result.order.status,
          total_eur: centsToEur(result.order.totalCents),
          items: orderItemsToEur(order.items, session.language),
          paid_at: result.order.paidAt,
        },
      });
    } catch {
      await db.update(toolCalls).set({ status: "failed", durationMs: Date.now() - startedAt }).where(eq(toolCalls.id, toolCall.id));
      reply.status(502).send(errorBody("payment_unavailable", "Zahlungsworkflow derzeit nicht erreichbar."));
    }
  });

  app.post<{ Params: { id: string } }>("/api/session/:id/shop/order/modify", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const result = await modifyOrder(db, id, session.language);
    if (!result.ok) {
      reply.status(409).send(errorBody(result.error, "Auftrag ist nicht mehr änderbar."));
      return;
    }
    reply.send({ ok: true, cart: cartToEur(result.cart) });
  });

  app.post<{ Params: { id: string } }>("/api/session/:id/shop/order/cancel", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    const result = await cancelOrder(db, id);
    if (!result.ok) {
      reply.status(409).send(errorBody(result.error, "Auftrag ist nicht mehr stornierbar."));
      return;
    }
    reply.send({ ok: true, order: result.order });
  });
}
