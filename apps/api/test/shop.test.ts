import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoCarts, demoOperations, demoOrders, demoPaymentEvents, demoReservations, demoShopComplaints, demoShopRestockNotifications, demoStock, sessions } from "../src/db/schema.js";
import { copyDemoStockForSession } from "../src/lib/events.js";
import {
  cancelOrder,
  createOrderFromCart,
  expireShopSessionData,
  findCustomerById,
  listCustomerOrders,
  modifyOrder,
  notifyRestock,
  openShopComplaint,
  paySettleOperationId,
  purgeShopSessionDataForSession,
  releaseAllReservationsForSession,
  releaseCartItem,
  releaseExpiredReservations,
  reserveCartItem,
  searchStock,
  settleOrder,
} from "../src/lib/shop.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Shop-Backend-Tests (Integration) werden übersprungen.");
}

describe.skipIf(!realDatabaseUrl)("Shop-Backend (Auftrag E5-01)", () => {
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

  it("reserves stock atomically and reflects it in demo_stock.reserved", async () => {
    const sessionId = await createSession();
    const result = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 2 });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.cart.items).toEqual([expect.objectContaining({ sku: "luna-stuhl", quantity: 2 })]);
    expect(result.cart.status).toBe("reserved");

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(2);
  });

  it("rejects insufficient stock without partial reservation and reports the available quantity", async () => {
    const sessionId = await createSession();
    // luna-stuhl hat physical=24 (siehe apps/api/src/seed.ts)
    const result = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 100 });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error).toBe("insufficient_stock");
    expect(result.available).toBe(24);
    expect(result.cart.items).toHaveLength(0);

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(0);
  });

  it("returns the same result for a repeated operationId instead of reserving twice", async () => {
    const sessionId = await createSession();
    const operationId = randomUUID();
    const first = await reserveCartItem(db, { operationId, sessionId, sku: "luna-stuhl", action: "add", quantity: 3 });
    const second = await reserveCartItem(db, { operationId, sessionId, sku: "luna-stuhl", action: "add", quantity: 3 });

    expect(second).toEqual(first);
    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(3);
  });

  it("releases a reservation and frees the stock again", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 2 });
    const released = await releaseCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl" });

    expect(released.ok).toBe(true);
    if (!released.ok) throw new Error("unreachable");
    expect(released.cart.items).toHaveLength(0);
    expect(released.cart.status).toBe("open");

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(0);
  });

  it("rejects cart changes once an order locks the cart (order_locked)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    expect(created.ok).toBe(true);

    const blocked = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "nova-stuhl", action: "add", quantity: 1 });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) throw new Error("unreachable");
    expect(blocked.error).toBe("order_locked");
  });

  it("returns empty_cart when confirming an order without items", async () => {
    const sessionId = await createSession();
    const result = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    expect(result).toEqual({ ok: false, error: "empty_cart" });
  });

  it("settles a payment exactly once for the same order version, decrements physical stock, and rejects a version mismatch", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 3 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");
    const { id: orderId, version, totalCents } = created.order;

    const settleInput = { orderId, orderVersion: version, amountCents: totalCents, currency: "EUR" as const, sessionId };
    const operationId = paySettleOperationId(orderId, version);
    const first = await settleOrder(db, { ...settleInput, operationId });
    const duplicate = await settleOrder(db, { ...settleInput, operationId });

    expect(first.ok).toBe(true);
    expect(duplicate).toEqual(first);

    const row = await stock(sessionId, "luna-stuhl");
    expect(row).toEqual({ physical: 21, reserved: 0 });

    const staleVersion = await settleOrder(db, { ...settleInput, orderVersion: version + 1, operationId: paySettleOperationId(orderId, version + 1) });
    expect(staleVersion).toEqual({ ok: false, error: "version_mismatch" });
  });

  it("rejects a settle call whose amount does not match the order total, without completing it", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");
    const { id: orderId, version, totalCents } = created.order;

    const wrongAmount = await settleOrder(db, {
      operationId: paySettleOperationId(orderId, version),
      sessionId,
      orderId,
      orderVersion: version,
      amountCents: totalCents + 1,
      currency: "EUR",
    });
    expect(wrongAmount).toEqual({ ok: false, error: "amount_mismatch" });

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(1);
  });

  it("lets a pending order be modified (cart unlocked, new version on re-confirm) and cancelled (stock released)", async () => {
    const sessionIdModify = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId: sessionIdModify, sku: "luna-stuhl", action: "add", quantity: 1 });
    const firstOrder = await createOrderFromCart(db, { operationId: randomUUID(), sessionId: sessionIdModify });
    if (!firstOrder.ok || !firstOrder.order) throw new Error("Auftrag nicht angelegt");

    const modified = await modifyOrder(db, sessionIdModify);
    expect(modified.ok).toBe(true);
    if (!modified.ok) throw new Error("unreachable");
    expect(modified.cart.status).toBe("reserved");

    await reserveCartItem(db, { operationId: randomUUID(), sessionId: sessionIdModify, sku: "luna-stuhl", action: "set", quantity: 2 });
    const secondOrder = await createOrderFromCart(db, { operationId: randomUUID(), sessionId: sessionIdModify });
    if (!secondOrder.ok || !secondOrder.order) throw new Error("Auftrag nicht erneut angelegt");
    expect(secondOrder.order.id).toBe(firstOrder.order.id);
    expect(secondOrder.order.version).toBe(firstOrder.order.version + 1);

    const sessionIdCancel = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId: sessionIdCancel, sku: "bosco-hocker", action: "add", quantity: 1 });
    await createOrderFromCart(db, { operationId: randomUUID(), sessionId: sessionIdCancel });
    const cancelled = await cancelOrder(db, sessionIdCancel);
    expect(cancelled.ok).toBe(true);

    const row = await stock(sessionIdCancel, "bosco-hocker");
    expect(row?.reserved).toBe(0);

    const secondCancel = await cancelOrder(db, sessionIdCancel);
    expect(secondCancel).toEqual({ ok: false, error: "not_cancellable" });
  });

  it("cancels a still-open order when its session's reservations are released at session end (Befund 2, E5-04-Pruefbericht.md §4: Sitzungsablauf mit offenem Auftrag)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");

    // Simuliert das, was checkAndExpireIfNeeded/expireStaleSessions/abortOrphanedSessions beim
    // Sitzungsende ohnehin aufrufen (Konzept §15.4: Reservierungen werden bei Sitzungsende bereinigt).
    await releaseAllReservationsForSession(db, sessionId);

    const [order] = await db.select({ status: demoOrders.status }).from(demoOrders).where(eq(demoOrders.id, created.order.id)).limit(1);
    expect(order?.status).toBe("cancelled");

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(0);
  });

  it("recommends a compatible accessory after reserving a compatible item, dropping it once it is itself in the cart (Auftrag E5-03 §1)", async () => {
    const sessionId = await createSession();
    const added = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error("unreachable");
    expect(added.recommendations).toEqual([
      expect.objectContaining({ sku: "bodengleiter-set", name: "Bodengleiter-Set", available: 40, reason: expect.stringContaining("Luna Stuhl") }),
    ]);

    const addedAccessory = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "bodengleiter-set", action: "add", quantity: 1 });
    expect(addedAccessory.ok).toBe(true);

    const changedAgain = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "set", quantity: 2 });
    expect(changedAgain.ok).toBe(true);
    if (!changedAgain.ok) throw new Error("unreachable");
    expect(changedAgain.recommendations).toEqual([]);
  });

  it("falls back to the accessories category when compatible_with is empty, skipping out-of-stock items", async () => {
    const sessionId = await createSession();
    // arc-tisch hat compatible_with=[] (siehe apps/api/src/seed.ts); regal-stipa (accessories) hat physical=0.
    const result = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "arc-tisch", action: "add", quantity: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.recommendations.map((r) => r.sku)).not.toContain("regal-stipa");
    expect(result.recommendations.length).toBeGreaterThan(0);
  });

  it("returns no recommendations for a rejected reservation or a release", async () => {
    const sessionId = await createSession();
    const rejected = await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 100 });
    expect(rejected.ok).toBe(false);
    expect(rejected.recommendations).toEqual([]);

    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const released = await releaseCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl" });
    expect(released.ok).toBe(true);
    expect(released.recommendations).toEqual([]);
  });

  it("releases reservations whose expiry has passed and resets the cart to open once empty", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 2 });
    await db.update(demoReservations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(demoReservations.sessionId, sessionId));

    const releasedCount = await releaseExpiredReservations(db);
    expect(releasedCount).toBeGreaterThanOrEqual(1);

    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(0);
    const [cart] = await db.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
    expect(cart?.status).toBe("open");
  });

  it("does not release the reservations of an order-locked cart (payment_pending) - only session end may free them (Befund 3, E5-04-Pruefbericht.md §4)", async () => {
    const sessionId = await createSession();
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 2 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    expect(created.ok).toBe(true);

    await db.update(demoReservations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(demoReservations.sessionId, sessionId));
    await releaseExpiredReservations(db);

    // Der 20-Minuten-Reaper darf einen zahlbaren Auftrag nicht unterlaufen: Bestand, Warenkorb
    // und Reservierung dieser Sitzung bleiben unverändert, obwohl expiresAt in der Vergangenheit liegt.
    const row = await stock(sessionId, "luna-stuhl");
    expect(row?.reserved).toBe(2);
    const [cart] = await db.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId)).limit(1);
    expect(cart?.status).toBe("order_pending");
    const [reservation] = await db
      .select({ quantity: demoReservations.quantity })
      .from(demoReservations)
      .where(eq(demoReservations.sessionId, sessionId))
      .limit(1);
    expect(reservation?.quantity).toBe(2);

    // Der Auftrag läuft stattdessen erst mit der Sitzung selbst ab (Punkt 2, Befund 2).
    await releaseAllReservationsForSession(db, sessionId);
    const rowAfterSessionEnd = await stock(sessionId, "luna-stuhl");
    expect(rowAfterSessionEnd?.reserved).toBe(0);
  });
});

describe.skipIf(!realDatabaseUrl)("Bereinigung der sitzungsbezogenen Shop-Tabellen (Auftrag E8-12 §8, Restpunkt E8-10 §3)", () => {
  async function createSessionWithDeleteAfter(db: ReturnType<typeof createDbClient>["db"]): Promise<string> {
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

  it("expireShopSessionData deletes demo_stock/demo_carts/demo_orders/demo_operations rows past delete_after, leaving fresh ones alone", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const expiredSession = await createSessionWithDeleteAfter(db);
    const freshSession = await createSessionWithDeleteAfter(db);

    await reserveCartItem(db, { operationId: randomUUID(), sessionId: expiredSession, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId: expiredSession });
    expect(created.ok).toBe(true);
    await reserveCartItem(db, { operationId: randomUUID(), sessionId: freshSession, sku: "luna-stuhl", action: "add", quantity: 1 });

    const past = new Date(Date.now() - 1000);
    await db.update(demoStock).set({ deleteAfter: past }).where(eq(demoStock.sessionId, expiredSession));
    await db.update(demoCarts).set({ deleteAfter: past }).where(eq(demoCarts.sessionId, expiredSession));
    await db.update(demoOrders).set({ deleteAfter: past }).where(eq(demoOrders.sessionId, expiredSession));
    await db.update(demoOperations).set({ deleteAfter: past }).where(eq(demoOperations.sessionId, expiredSession));

    const purgedCount = await expireShopSessionData(db);
    expect(purgedCount).toBeGreaterThan(0);

    expect(await db.select().from(demoStock).where(eq(demoStock.sessionId, expiredSession))).toHaveLength(0);
    expect(await db.select().from(demoCarts).where(eq(demoCarts.sessionId, expiredSession))).toHaveLength(0);
    expect(await db.select().from(demoOrders).where(eq(demoOrders.sessionId, expiredSession))).toHaveLength(0);
    expect(await db.select().from(demoOperations).where(eq(demoOperations.sessionId, expiredSession))).toHaveLength(0);

    // Die frische Sitzung bleibt vollständig unberührt.
    expect(await db.select().from(demoStock).where(eq(demoStock.sessionId, freshSession))).not.toHaveLength(0);
    expect(await db.select().from(demoCarts).where(eq(demoCarts.sessionId, freshSession))).not.toHaveLength(0);

    await close();
  });

  it("expireShopSessionData removes a paid order's demo_payment_events row too (FK-Notwendigkeit) before deleting the order", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await createSessionWithDeleteAfter(db);
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    if (!created.ok || !created.order) throw new Error("order creation failed");
    const settled = await settleOrder(db, {
      operationId: paySettleOperationId(created.order.id, created.order.version),
      sessionId,
      orderId: created.order.id,
      orderVersion: created.order.version,
      amountCents: created.order.totalCents,
      currency: "EUR",
    });
    expect(settled.ok).toBe(true);

    await db.update(demoOrders).set({ deleteAfter: new Date(Date.now() - 1000) }).where(eq(demoOrders.sessionId, sessionId));
    await expireShopSessionData(db);

    expect(await db.select().from(demoOrders).where(eq(demoOrders.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoPaymentEvents).where(eq(demoPaymentEvents.orderId, created.order.id))).toHaveLength(0);
    await close();
  });

  it("purgeShopSessionDataForSession (Widerruf/Admin-Löschauftrag) removes all six Shop-Fachtabellen immediately, regardless of delete_after", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await createSessionWithDeleteAfter(db);
    await reserveCartItem(db, { operationId: randomUUID(), sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    await createOrderFromCart(db, { operationId: randomUUID(), sessionId });
    await openShopComplaint(db, { operationId: randomUUID(), sessionId, category: "sonstiges", description: "x", customerWish: "offen", customerMood: "ruhig" });
    await notifyRestock(db, { operationId: randomUUID(), sessionId, sku: "vio-tischleuchte", quantity: 5, channel: "email" });

    const purgedCount = await purgeShopSessionDataForSession(db, sessionId);
    expect(purgedCount).toBeGreaterThan(0);

    expect(await db.select().from(demoStock).where(eq(demoStock.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoCarts).where(eq(demoCarts.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoOrders).where(eq(demoOrders.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoOperations).where(eq(demoOperations.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoShopComplaints).where(eq(demoShopComplaints.sessionId, sessionId))).toHaveLength(0);
    expect(await db.select().from(demoShopRestockNotifications).where(eq(demoShopRestockNotifications.sessionId, sessionId))).toHaveLength(0);
    await close();
  });
});

// Auftrag E12-04f: `searchStock`/`findCustomerById`/`listCustomerOrders` ersetzen die direkten
// Postgres-Knoten "Read stock"/"Read customer"/"Read orders" in den n8n-Workflows
// (`shop-check-stock.json`/`shop-customer-context.json`), die bisher unabhängig von `env` immer
// gegen `simeas_test` liefen (PM-Befund 07.10.2026). Dieselbe Semantik wie die bisherige SQL.
describe.skipIf(!realDatabaseUrl)("searchStock/findCustomerById/listCustomerOrders (ersetzen die n8n-Postgres-Knoten)", () => {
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

  it("finds an exact match on the product name regardless of case, even with physical=0", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "regal stipa", category: null });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: "regal-stipa", name: "Regal Stipa", physical: 0, reserved: 0 });
  });

  it("finds an exact match on the SKU", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "luna-stuhl", category: null });
    expect(rows).toHaveLength(1);
    expect(rows[0].sku).toBe("luna-stuhl");
  });

  it("falls back to ILIKE on name/sku/description when there is no exact match", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "stuhl", category: null });
    const skus = rows.map((r) => r.sku).sort();
    expect(skus).toEqual(["luna-stuhl", "nova-stuhl"]);
  });

  it("also matches by category when a category guess is passed", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "no-such-term", category: "seating" });
    const skus = rows.map((r) => r.sku).sort();
    expect(skus).toEqual(["bosco-hocker", "luna-stuhl", "nova-stuhl"]);
  });

  it("returns an empty array for a query with no match", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "zauberstab", category: null });
    expect(rows).toEqual([]);
  });

  it("only reads stock scoped to the given session", async () => {
    const sessionA = await createSession();
    const sessionB = await createSession();
    const rowsForB = await searchStock(db, { sessionId: sessionB, query: "luna-stuhl", category: null });
    expect(rowsForB).toHaveLength(1);
    expect(sessionA).not.toBe(sessionB);
  });

  // Auftrag E13-01b §1: dritte Suchstufe (productNameMatchesByWord) für Komposita, bei denen der
  // Produktname kein Teilstring des Suchbegriffs ist, sondern umgekehrt. Erwartete SKUs stammen aus
  // einem tatsächlichen Testlauf gegen den echten Katalog, nicht aus einer Vermutung.
  it("'Büroregal' matches regal-stipa via the third stage (word 'regal' from 'Regal Stipa')", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Büroregal", category: null });
    expect(rows.map((r) => r.sku)).toEqual(["regal-stipa"]);
  });

  it("'Esstisch' matches arc-tisch via the third stage (word 'tisch' from 'Arc Tisch')", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Esstisch", category: null });
    expect(rows.map((r) => r.sku)).toEqual(["arc-tisch"]);
  });

  it("'Schreibtischleuchte' matches every product whose name shares an embedded >=4-char fragment ('tisch'/'leuchte'), not just the desk lamp (siehe Bericht §2: generische Wortbestandteile führen zu Mehrfachtreffern)", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Schreibtischleuchte", category: null });
    expect(rows.map((r) => r.sku).sort()).toEqual(["arc-tisch", "dena-schreibtisch", "luma-leuchte", "vio-tischleuchte"]);
  });

  it("'Bodengleiter' matches bodengleiter-set", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Bodengleiter", category: null });
    expect(rows.map((r) => r.sku)).toEqual(["bodengleiter-set"]);
  });

  it("'Fahrrad' matches nothing in any of the three stages", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Fahrrad", category: null });
    expect(rows).toEqual([]);
  });

  it("stage 1 (exact match) still wins outright and is not diluted by the third stage's word match over the whole catalog", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "Dena Schreibtisch", category: null });
    // Die dritte Stufe würde ueber den gesamten Katalog zusaetzlich z. B. vio-tischleuchte/luma-leuchte/
    // arc-tisch finden (siehe Testfall "Schreibtischleuchte") - Stufe 1 liefert aber bereits einen
    // Treffer und die Funktion kehrt zurueck, bevor die dritte Stufe ueberhaupt laeuft.
    expect(rows.map((r) => r.sku)).toEqual(["dena-schreibtisch"]);
  });

  it("stage 2 (ILIKE) still returns its full result set and is not narrowed to what the third stage alone would find", async () => {
    const sessionId = await createSession();
    const rows = await searchStock(db, { sessionId, query: "tisch", category: null });
    // Die dritte Stufe wuerde allein nur arc-tisch finden ("tisch" ist dort das einzige
    // Namens-Wortbestandteil, das kurz genug ist, um Teilstring der Anfrage "tisch" zu sein) -
    // Stufe 2 liefert aber per ILIKE bereits vier Treffer und die Funktion kehrt davor zurueck.
    expect(rows.map((r) => r.sku).sort()).toEqual(["arc-tisch", "dena-schreibtisch", "lino-beistelltisch", "vio-tischleuchte"]);
  });

  it("findCustomerById returns the raw (untranslated) segment, or null when unknown", async () => {
    const found = await findCustomerById(db, "max-mustermann");
    expect(found).toEqual({ id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" });

    const notFound = await findCustomerById(db, `unknown-${randomUUID()}`);
    expect(notFound).toBeNull();
  });

  it("listCustomerOrders returns the order history, or an empty array when unknown", async () => {
    const orders = await listCustomerOrders(db, "max-mustermann");
    expect(orders).toEqual([{ order_ref: "DEMO-1042", order_date: "2026-06-12", items: [{ sku: "arc-tisch", name: "Arc Tisch", quantity: 1 }] }]);

    const noOrders = await listCustomerOrders(db, `unknown-${randomUUID()}`);
    expect(noOrders).toEqual([]);
  });
});
