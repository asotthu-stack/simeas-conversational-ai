import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoReservations, demoStock, sessions } from "../src/db/schema.js";
import { copyDemoStockForSession } from "../src/lib/events.js";
import { cancelOrder, createOrderFromCart, reserveCartItem, settleOrder, paySettleOperationId } from "../src/lib/shop.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

/**
 * Auftrag E5-04 Prüfumfang 2/3: echte Nebenläufigkeit (Promise.all statt
 * sequenzieller await-Aufrufe wie in shop.test.ts) und Zahlungs-Randfälle,
 * die shop.test.ts bisher nicht abdeckt (Zahlung nach Sitzungsablauf).
 * Unabhängige Prüfdatei, kein Produktcode geändert.
 */
const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - E5-04-Nebenläufigkeitsprüfung wird übersprungen.");
}

describe.skipIf(!realDatabaseUrl)("E5-04: Nebenläufigkeit und Zahlungs-Randfälle", () => {
  const { db, close } = createDbClient(realDatabaseUrl ?? "postgres://invalid");
  afterAll(async () => {
    await close();
  });

  async function createSession(): Promise<string> {
    const [row] = await db
      .insert(sessions)
      .values({
        env: "test",
        scenario: "shop",
        mode: "dry",
        state: "active",
        sessionTokenHash: hashToken(generateSessionToken()),
        budgetSeconds: 900,
        reservedUntil: new Date(Date.now() + 900_000),
      })
      .returning({ id: sessions.id });
    await copyDemoStockForSession(db, row.id);
    return row.id;
  }

  async function stock(sessionId: string, sku: string) {
    const [row] = await db
      .select({ physical: demoStock.physical, reserved: demoStock.reserved })
      .from(demoStock)
      .where(and(eq(demoStock.sessionId, sessionId), eq(demoStock.sku, sku)))
      .limit(1);
    return row;
  }

  it("20 truly concurrent reserve calls for the same (session, sku) never oversell and demo_stock.reserved matches demo_reservations", async () => {
    const sessionId = await createSession();
    const before = await stock(sessionId, "luna-stuhl");
    expect(before?.physical).toBe(24); // Bestand aus apps/api/src/seed.ts

    const results = await Promise.all(
      Array.from({ length: 20 }, () => reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 2 })),
    );

    const accepted = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(rejected.every((r) => !r.ok && r.error === "insufficient_stock")).toBe(true);

    const after = await stock(sessionId, "luna-stuhl");
    expect(after).toBeDefined();
    // Kernanforderung Konzept §15.4/§9: nie negativer verfügbarer Bestand, Summe reserviert <= physical.
    expect(after!.reserved).toBeLessThanOrEqual(after!.physical);
    expect(after!.physical - after!.reserved).toBeGreaterThanOrEqual(0);
    // Kapazität wurde tatsächlich ausgeschöpft (sonst wäre die Race gar nicht geprüft worden).
    expect(accepted.length).toBeGreaterThan(0);
    expect(accepted.length * 2).toBe(after!.reserved);

    const [reservationRow] = await db
      .select({ quantity: demoReservations.quantity })
      .from(demoReservations)
      .where(and(eq(demoReservations.sessionId, sessionId), eq(demoReservations.sku, "luna-stuhl")))
      .limit(1);
    // SQL-Abgleich (Auftrag E5-04 Prüfumfang 2): demo_stock.reserved konsistent mit demo_reservations.
    expect(reservationRow?.quantity).toBe(after!.reserved);
  });

  it("20 truly concurrent reserve calls with the SAME operationId reserve exactly once (idempotency under a real race, not just sequential replay)", async () => {
    const sessionId = await createSession();
    const operationId = randomUUID();

    const results = await Promise.all(
      Array.from({ length: 20 }, () => reserveCartItem(db, { operationId, sessionId, sku: "nova-stuhl", action: "add", quantity: 3 })),
    );

    expect(results.every((r) => r.ok)).toBe(true);
    for (const r of results) {
      expect(r).toEqual(results[0]); // deep equality (not string order) - JSONB round-trips can reorder object keys
    }

    const row = await stock(sessionId, "nova-stuhl");
    // Nicht 20x3=60 (Bestand nova-stuhl ist ohnehin nur 16) - genau einmal verbucht.
    expect(row?.reserved).toBe(3);
  });

  it("rejects settlement for an order whose session already expired between order creation and payment webhook (Konzept §15.4: kein blindes Abschließen eines abgelaufenen Auftrags)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");
    const { id: orderId, version, totalCents } = created.order;

    // Simuliert exakt das im Auftrag verlangte Szenario "Zahlung nach Ablauf": die Sitzung
    // läuft ab (Budget-/Reaper-Ablauf), bevor der asynchron ausgelöste n8n-Zahlungs-Webhook
    // /api/internal/shop/order/settle erreicht. settleOrder() prüft aktuell NUR
    // order.status/version/amount, nicht den Sitzungsstatus - dieser Test dokumentiert das.
    await db.update(sessions).set({ state: "expired", endedAt: new Date() }).where(eq(sessions.id, sessionId));

    const result = await settleOrder(db, {
      operationId: paySettleOperationId(orderId, version),
      sessionId,
      orderId,
      orderVersion: version,
      amountCents: totalCents,
      currency: "EUR",
    });

    // Befund (siehe Prüfbericht): dieser Assert schlägt fehl, weil settleOrder() die
    // abgelaufene Sitzung aktuell NICHT ablehnt, sondern den Auftrag trotzdem abschliesst.
    expect(result.ok).toBe(false);
  });

  it("rejects settlement for a cancelled order (not_pending), stock stays released", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "bosco-hocker", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");
    const { id: orderId, version, totalCents } = created.order;

    const cancelled = await cancelOrder(db, sessionId);
    expect(cancelled.ok).toBe(true);

    const result = await settleOrder(db, {
      operationId: paySettleOperationId(orderId, version),
      sessionId,
      orderId,
      orderVersion: version,
      amountCents: totalCents,
      currency: "EUR",
    });
    expect(result).toEqual({ ok: false, error: "not_pending" });

    const row = await stock(sessionId, "bosco-hocker");
    expect(row?.reserved).toBe(0);
  });

  it("re-confirming a modified order (order/modify -> reconfirm) reuses the SAME order id/new version instead of creating a second order (Etappenplan §7: keine Doppelbuchung)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const first = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!first.ok || !first.order) throw new Error("Auftrag nicht angelegt");

    const { modifyOrder } = await import("../src/lib/shop.js");
    const modified = await modifyOrder(db, sessionId);
    expect(modified.ok).toBe(true);

    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "set", quantity: 2 });
    const second = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!second.ok || !second.order) throw new Error("Auftrag nicht erneut angelegt");

    // Befund (siehe Prüfbericht): dieser Assert schlägt aktuell fehl - createOrderFromCart
    // erkennt den wieder freigegebenen Auftrag nicht (cartRow.status ist nach modifyOrder()
    // "reserved", nicht mehr "order_pending") und legt einen ZWEITEN demo_orders-Datensatz an.
    expect(second.order.id).toBe(first.order.id);
  });
});
