import { randomUUID } from "node:crypto";
import type { Language, ReleasedWebLanguage } from "@simeas/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoOrders, demoShopComplaints, demoShopRestockNotifications, sessions } from "../src/db/schema.js";
import { civilDateTimeToUtc, parseCivilDate } from "../src/lib/demo-dates.js";
import { copyDemoStockForSession } from "../src/lib/events.js";
import { computeComplaintCallbackDue, computeShopRestockFields, notifyRestock, openShopComplaint, SHOP_RESTOCK_PLAN } from "../src/lib/shop.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Shop-Reklamations-/Nachbestandstests (Auftrag E8-12) werden übersprungen.");
}

// Fest auf eine Woche Montag-Sonntag (Auftrag E8-01-Muster, siehe service.test.ts), damit
// Wochentagsrechnungen deterministisch bleiben, unabhängig vom tatsächlichen Testlauf-Datum.
const FIXED_T0 = "2026-01-05"; // Montag

type TestDb = ReturnType<typeof createDbClient>["db"];

/** `language` Standard "de"; Auftrag E11-02a §1 erlaubt per Testaufruf auch "hu" (direkter Insert; seit Auftrag E11-01a akzeptiert `POST /api/session/start` `hu` auch regulär). */
async function insertSession(db: TestDb, opts: { selectedCustomerId?: string; language?: Language } = {}): Promise<string> {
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
      t0Date: FIXED_T0,
      selectedCustomerId: opts.selectedCustomerId,
      language: (opts.language ?? "de") as ReleasedWebLanguage,
    })
    .returning({ id: sessions.id });
  await copyDemoStockForSession(db, row.id);
  return row.id;
}

async function insertOwnOrder(db: TestDb, sessionId: string, id: string): Promise<void> {
  await db.insert(demoOrders).values({ id, sessionId, status: "payment_pending", totalCents: 12900, items: [], deleteAfter: new Date(Date.now() + 86_400_000) });
}

describe("computeComplaintCallbackDue (Auftrag E8-12 §2, reine Funktion)", () => {
  const t0 = parseCivilDate(FIXED_T0); // 2026-01-05 = Montag

  it("rounds up to the next full hour plus a 2h buffer within business hours", () => {
    const now = civilDateTimeToUtc(t0, 9, 15); // Montag 09:15
    const due = computeComplaintCallbackDue(now);
    expect(due).toEqual({ date: { year: 2026, month: 1, day: 5 }, hour: 12 }); // 10:00 + 2h
  });

  it("rolls over to the next business day at 10:00 when the buffer lands after 18:00 on a Friday", () => {
    const friday = { year: 2026, month: 1, day: 9 };
    const now = civilDateTimeToUtc(friday, 17, 30); // Freitag 17:30 -> 18:00 + 2h = 20:00
    const due = computeComplaintCallbackDue(now);
    expect(due).toEqual({ date: { year: 2026, month: 1, day: 10 }, hour: 10 }); // Samstag ist Geschäftstag
  });

  it("skips Sunday when the buffer lands after 18:00 on a Saturday", () => {
    const saturday = { year: 2026, month: 1, day: 10 };
    const now = civilDateTimeToUtc(saturday, 17, 0); // Samstag 17:00 -> 18:00 + 2h = 20:00
    const due = computeComplaintCallbackDue(now);
    expect(due).toEqual({ date: { year: 2026, month: 1, day: 12 }, hour: 10 }); // Montag (Sonntag geschlossen)
  });

  it("rolls a Sunday call over to Monday 10:00", () => {
    const sunday = { year: 2026, month: 1, day: 11 };
    const now = civilDateTimeToUtc(sunday, 10, 0);
    const due = computeComplaintCallbackDue(now);
    expect(due).toEqual({ date: { year: 2026, month: 1, day: 12 }, hour: 10 });
  });
});

describe("computeShopRestockFields (Auftrag E8-12 §3, reine Funktion)", () => {
  it("computes a future date relative to T0 for a SKU with a known restock plan", () => {
    const result = computeShopRestockFields("luna-stuhl", FIXED_T0);
    expect(result.restockExpectedAt).not.toBeNull();
    expect(result.restockQty).toBe(SHOP_RESTOCK_PLAN["luna-stuhl"].qty);
    expect(new Date(result.restockExpectedAt!).getTime()).toBeGreaterThan(new Date(FIXED_T0).getTime());
  });

  it("returns null for both fields when no restock date is known (stripe-led)", () => {
    expect(computeShopRestockFields("stripe-led", FIXED_T0)).toEqual({ restockExpectedAt: null, restockQty: null });
  });

  it("returns null for both fields for a SKU without a restock plan", () => {
    expect(computeShopRestockFields("kissenset-leinen", FIXED_T0)).toEqual({ restockExpectedAt: null, restockQty: null });
  });
});

describe.skipIf(!realDatabaseUrl)("openShopComplaint (Auftrag E8-12 §2, B-01)", () => {
  it("accepts a complaint as a guest without a selected customer role, without an orderRef", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "sonstiges",
      description: "Der Stuhl wackelt.",
      customerWish: "offen",
      customerMood: "ruhig",
    });
    expect(result).toMatchObject({ ok: true, priority: "normal", status: "open", callbackPromise: null, alreadyCommitted: false });
    if (result.ok) expect(result.complaintRef).toMatch(/^RK-[A-Z0-9]{5}$/);
    await close();
  });

  it("accepts a complaint with an orderRef that belongs to this session", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const orderId = `DEMO-${randomUUID().slice(0, 8).toUpperCase()}`;
    await insertOwnOrder(db, sessionId, orderId);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "unvollstaendig",
      description: "Ein Teil fehlt.",
      customerWish: "ersatz",
      customerMood: "ruhig",
      orderRef: orderId,
    });
    expect(result.ok).toBe(true);
    await close();
  });

  it("rejects a foreign/unknown orderRef with unknown_order (no data disclosure)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "sonstiges",
      description: "x",
      customerWish: "offen",
      customerMood: "ruhig",
      orderRef: "DEMO-FREMD1",
    });
    expect(result).toEqual({ ok: false, error: "unknown_order" });
    await close();
  });

  it("escalates to high priority and sets a callback promise for category defekt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "defekt",
      description: "Stuhlbein gebrochen.",
      customerWish: "ersatz",
      customerMood: "ruhig",
      now: civilDateTimeToUtc(parseCivilDate(FIXED_T0), 9, 0),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.priority).toBe("high");
      expect(result.status).toBe("escalated");
      expect(result.callbackPromise).toMatch(/^Rückruf durch die Teamleitung bis /);
    }
    await close();
  });

  it("Auftrag E10-02b/E10-02b2 §1: liefert einen englischen Rückruf-Hinweistext mit englischem Wochentag in einer en-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(
      db,
      {
        operationId: randomUUID(),
        sessionId,
        category: "defekt",
        description: "Chair leg broken.",
        customerWish: "ersatz",
        customerMood: "ruhig",
        now: civilDateTimeToUtc(parseCivilDate(FIXED_T0), 9, 0),
      },
      "en",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.priority).toBe("high");
      expect(result.callbackPromise).toMatch(/^Callback from the team lead by (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}:00$/);
    }
    await close();
  });

  it("Auftrag E11-02a §1: liefert einen ungarischen Rückruf-Hinweistext mit ungarischem Wochentag in einer hu-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { language: "hu" });
    const result = await openShopComplaint(
      db,
      {
        operationId: randomUUID(),
        sessionId,
        category: "defekt",
        description: "A szék lába eltörött.",
        customerWish: "ersatz",
        customerMood: "ruhig",
        now: civilDateTimeToUtc(parseCivilDate(FIXED_T0), 9, 0),
      },
      "hu",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.priority).toBe("high");
      expect(result.callbackPromise).toMatch(/^Visszahívás a csoportvezetőtől (hétfő|kedd|szerda|csütörtök|péntek|szombat|vasárnap), \d{2}:00 óráig$/);
    }
    await close();
  });

  it("escalates to high priority when customerMood is sehr_veraergert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "sonstiges",
      description: "Sehr unzufrieden.",
      customerWish: "erstattung",
      customerMood: "sehr_veraergert",
    });
    expect(result).toMatchObject({ ok: true, priority: "high", status: "escalated" });
    await close();
  });

  it("escalates a second complaint of the same session to high, even with a calm mood", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const first = await openShopComplaint(db, { operationId: randomUUID(), sessionId, category: "sonstiges", description: "Erste Reklamation.", customerWish: "offen", customerMood: "ruhig" });
    expect(first).toMatchObject({ ok: true, priority: "normal" });
    const second = await openShopComplaint(db, { operationId: randomUUID(), sessionId, category: "sonstiges", description: "Zweite Reklamation.", customerWish: "offen", customerMood: "ruhig" });
    expect(second).toMatchObject({ ok: true, priority: "high", status: "escalated" });
    await close();
  });

  it("escalates on an explicit request_callback even at normal priority", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openShopComplaint(db, {
      operationId: randomUUID(),
      sessionId,
      category: "lieferverzug",
      description: "Lieferung ist spät.",
      customerWish: "rueckruf",
      customerMood: "ruhig",
      requestCallback: true,
    });
    expect(result).toMatchObject({ ok: true, priority: "normal", status: "escalated" });
    if (result.ok) expect(result.callbackPromise).not.toBeNull();
    await close();
  });

  it("is idempotent: repeating the same operationId returns the identical complaintRef and reports alreadyCommitted", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const operationId = randomUUID();
    const first = await openShopComplaint(db, { operationId, sessionId, category: "sonstiges", description: "x", customerWish: "offen", customerMood: "ruhig" });
    const second = await openShopComplaint(db, { operationId, sessionId, category: "sonstiges", description: "x", customerWish: "offen", customerMood: "ruhig" });
    expect(first.ok && second.ok && first.complaintRef === second.complaintRef).toBe(true);
    expect(first).toMatchObject({ alreadyCommitted: false });
    expect(second).toMatchObject({ alreadyCommitted: true });
    const rows = await db.select().from(demoShopComplaints).where(eq(demoShopComplaints.sessionId, sessionId));
    expect(rows).toHaveLength(1);
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("notifyRestock (Auftrag E8-12 §3, B-02)", () => {
  it("rejects an unknown SKU", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await notifyRestock(db, { operationId: randomUUID(), sessionId, sku: "unbekannt-sku", quantity: 5, channel: "email" });
    expect(result).toEqual({ ok: false, error: "unknown_sku" });
    await close();
  });

  it("rejects a SKU without a known restock date and creates no row", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await notifyRestock(db, { operationId: randomUUID(), sessionId, sku: "stripe-led", quantity: 10, channel: "email" });
    expect(result).toEqual({ ok: false, error: "no_restock_planned" });
    const rows = await db.select().from(demoShopRestockNotifications).where(eq(demoShopRestockNotifications.sessionId, sessionId));
    expect(rows).toHaveLength(0);
    await close();
  });

  it("creates a notification for a SKU with a known restock date, matching demo_stock's restockExpectedAt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await notifyRestock(db, { operationId: randomUUID(), sessionId, sku: "vio-tischleuchte", quantity: 40, channel: "email" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.notificationRef).toMatch(/^NB-[A-Z0-9]{5}$/);
      expect(result.confirmationText).toContain("Vio Tischleuchte");
      expect(result.confirmationText).toContain("Gast");
      expect(result.expectedAt).not.toBeNull();
      expect(result.expectedAt).toBe(computeShopRestockFields("vio-tischleuchte", FIXED_T0).restockExpectedAt);
    }
    await close();
  });

  it("is idempotent: repeating the same operationId returns the identical notificationRef and reports alreadyCommitted", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const operationId = randomUUID();
    const first = await notifyRestock(db, { operationId, sessionId, sku: "luma-leuchte", quantity: 12, channel: "rueckruf" });
    const second = await notifyRestock(db, { operationId, sessionId, sku: "luma-leuchte", quantity: 12, channel: "rueckruf" });
    expect(first.ok && second.ok && first.notificationRef === second.notificationRef).toBe(true);
    expect(first).toMatchObject({ alreadyCommitted: false });
    expect(second).toMatchObject({ alreadyCommitted: true });
    const rows = await db.select().from(demoShopRestockNotifications).where(eq(demoShopRestockNotifications.sessionId, sessionId));
    expect(rows).toHaveLength(1);
    await close();
  });
});
