import { randomUUID } from "node:crypto";
import type { Language, ReleasedWebLanguage } from "@simeas/shared";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoAppointments, demoCalendarBlocks, demoCalendarResources, demoRoleInstances, demoRoles, demoServiceCases, demoServiceOrders, sessions } from "../src/db/schema.js";
import { SUPPORT_PACKAGES, SUPPORT_RULES } from "../src/lib/scenario-rules.js";
import { addCalendarDays, parseCivilDate, slotToUtcRange } from "../src/lib/demo-dates.js";
import {
  commitServiceAppointment,
  ensureServiceOrdersMaterialized,
  expireServiceData,
  findServiceSlots,
  getServiceContext,
  openServiceCase,
  type ServiceRoleSeedData,
  tightenServiceDataRetention,
} from "../src/lib/service.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Service-Geschäftslogik-Tests (Auftrag E8-03) werden übersprungen.");
}

// Fest auf einen Montag (Auftrag E8-01-Muster, siehe calendar.test.ts), damit "n-ter Werktag" /
// Slotsuche deterministisch bleiben, unabhängig vom tatsächlichen Testlauf-Datum.
const FIXED_T0 = "2026-01-05";

const BUSINESS_HOURS = { "1": { start: "08:00", end: "17:00" }, "2": { start: "08:00", end: "17:00" }, "3": { start: "08:00", end: "17:00" }, "4": { start: "08:00", end: "17:00" }, "5": { start: "08:00", end: "17:00" } };

type TestDb = ReturnType<typeof createDbClient>["db"];

async function insertTeams(db: TestDb): Promise<void> {
  for (const resourceKey of ["team-a", "team-b"]) {
    await db
      .insert(demoCalendarResources)
      .values({ scenario: "support", resourceKey, displayName: resourceKey, businessHours: BUSINESS_HOURS, slotMinutes: 30 })
      .onConflictDoUpdate({ target: [demoCalendarResources.scenario, demoCalendarResources.resourceKey], set: { businessHours: BUSINESS_HOURS, slotMinutes: 30 } });
  }
}

async function insertRole(db: TestDb, seed: ServiceRoleSeedData): Promise<string> {
  const id = `SV-TEST-${randomUUID().slice(0, 8)}`;
  await db.insert(demoRoles).values({ id, scenario: "support", displayName: "Testrolle", summary: "Kurzanliegen", contact: "test@example.com", seed });
  return id;
}

/** `language` Standard "de"; Auftrag E11-02a §1 erlaubt per Testaufruf auch "hu" (direkter Insert; seit Auftrag E11-01a akzeptiert `POST /api/session/start` `hu` auch regulär). */
async function insertSession(db: TestDb, roleId?: string, language: Language = "de"): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "support",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      t0Date: FIXED_T0,
      selectedRoleId: roleId,
      language: language as ReleasedWebLanguage,
    })
    .returning({ id: sessions.id });
  return row.id;
}

/** Legt Rolle + Sitzung an und wählt die Rolle (füllt `demo_role_instances`, wie `selectRoleForSession` es täte). */
async function insertSessionWithRole(db: TestDb, seed: ServiceRoleSeedData): Promise<{ sessionId: string; roleId: string }> {
  const roleId = await insertRole(db, seed);
  const sessionId = await insertSession(db, roleId);
  await db.insert(demoRoleInstances).values({ sessionId, roleId, data: seed, deleteAfter: new Date(Date.now() + 86_400_000) });
  return { sessionId, roleId };
}

/** Legt einen `completed`-Auftrag mit historischem Termin `daysAgo` Tage vor T0 direkt an (ohne Materialisierung), für die Nachbesserungs-Fristprüfung. */
async function insertCompletedOrder(db: TestDb, sessionId: string, orderRef: string, daysAgo: number): Promise<void> {
  const serviceDate = addCalendarDays(parseCivilDate(FIXED_T0), -daysAgo);
  const { start, end } = slotToUtcRange(serviceDate, 10 * 60, 60);
  const deleteAfter = new Date(Date.now() + 86_400_000);
  const [appt] = await db
    .insert(demoAppointments)
    .values({ sessionId, scenario: "support", resourceKey: "team-a", startsAt: start, endsAt: end, status: "confirmed", caseRef: orderRef, version: 1, deleteAfter })
    .returning();
  await db.insert(demoServiceOrders).values({ sessionId, orderRef, serviceKind: "stairwell", objectLabel: "Test-Objekt", status: "completed", appointmentId: appt.id, version: 1, deleteAfter });
}

describe.skipIf(!realDatabaseUrl)("ensureServiceOrdersMaterialized (Auftrag E8-03 §2)", () => {
  it("materializes seeded orders and their appointments exactly once, idempotent on repeat calls", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const seed: ServiceRoleSeedData = {
      objectLabel: "Büro Test",
      orders: [
        { orderRef: "SV-O-MAT-1", serviceKind: "office", objectLabel: "Büro Test", status: "appointment_confirmed", appointment: { rule: "nth_business_day", n: 2, startMinute: 9 * 60, durationMinutes: 90, resourceKey: "team-a" } },
      ],
    };
    const { sessionId, roleId } = await insertSessionWithRole(db, seed);

    await ensureServiceOrdersMaterialized(db, sessionId, roleId);
    await ensureServiceOrdersMaterialized(db, sessionId, roleId);

    const orders = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe("appointment_confirmed");
    expect(orders[0].appointmentId).not.toBeNull();

    const appointments = await db.select().from(demoAppointments).where(eq(demoAppointments.sessionId, sessionId));
    expect(appointments).toHaveLength(1);

    await close();
  });

  it("does not lock the role (materialization is not a visitor write action)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const seed: ServiceRoleSeedData = { objectLabel: "Objekt", orders: [] };
    const { sessionId, roleId } = await insertSessionWithRole(db, seed);
    await ensureServiceOrdersMaterialized(db, sessionId, roleId);
    const [session] = await db.select({ roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session.roleLockedAt).toBeNull();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("getServiceContext (Auftrag E8-03 §3)", () => {
  it("returns no_role_selected when the session has no role", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await getServiceContext(db, sessionId);
    expect(result).toEqual({ found: false, error: "no_role_selected" });
    await close();
  });

  it("returns role, orders (with price/duration/appointment) and cases for a selected role", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const seed: ServiceRoleSeedData = {
      objectLabel: "Haus B",
      orders: [{ orderRef: "SV-O-CTX-1", serviceKind: "stairwell", objectLabel: "Haus B", status: "completed", appointment: { rule: "t0_offset", dayOffset: -2, startMinute: 10 * 60, durationMinutes: 60, resourceKey: "team-a" } }],
    };
    const { sessionId } = await insertSessionWithRole(db, seed);

    const result = await getServiceContext(db, sessionId);
    expect(result.found).toBe(true);
    if (!result.found) throw new Error("unreachable");
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]).toMatchObject({ orderRef: "SV-O-CTX-1", serviceKind: "stairwell", status: "completed", priceEur: SUPPORT_PACKAGES.stairwell.priceEur, durationMinutes: SUPPORT_PACKAGES.stairwell.durationMinutes });
    expect(result.orders[0].appointment).not.toBeNull();
    expect(result.cases).toEqual([]);

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("findServiceSlots (Auftrag E8-03 §3)", () => {
  it("returns team-a slots at the office package duration for serviceKind=office", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);

    const result = await findServiceSlots(db, { sessionId, serviceKind: "office" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.slotId.startsWith("team-a:")).toBe(true);
    }
    await close();
  });

  it("Auftrag E10-02b/E10-02b2 §1: liefert englische Wochentagsbezeichnungen in einer en-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);

    const result = await findServiceSlots(db, { sessionId, serviceKind: "office" }, "en");
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.weekdayLabel).toMatch(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/);
    }
    await close();
  });

  it("Auftrag E11-02a §1: liefert ungarische Wochentagsbezeichnungen in einer hu-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db, undefined, "hu");

    const result = await findServiceSlots(db, { sessionId, serviceKind: "office" }, "hu");
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.weekdayLabel).toMatch(/^(hétfő|kedd|szerda|csütörtök|péntek|szombat|vasárnap)$/);
    }
    await close();
  });

  it("resolves serviceKind/duration from an existing orderRef, ignoring any conflicting explicit serviceKind", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await db.insert(demoServiceOrders).values({ sessionId, orderRef: "SV-O-SLOT-1", serviceKind: "windows", objectLabel: "Objekt", status: "open", version: 1, deleteAfter: new Date(Date.now() + 86_400_000) });

    const result = await findServiceSlots(db, { sessionId, orderRef: "SV-O-SLOT-1" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.serviceKind).toBe("windows");
    for (const slot of result.slots) {
      expect(slot.slotId.startsWith("team-b:")).toBe(true);
    }
    await close();
  });

  it("rejects an unknown orderRef with unknown_order (Briefing §1.8: keine Datenfreigabe)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await findServiceSlots(db, { sessionId, orderRef: "SV-O-DOES-NOT-EXIST" });
    expect(result).toEqual({ ok: false, error: "unknown_order" });
    await close();
  });

  it("timeOfDay restricts results to that time of day (Auftrag E8-04c §2)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);

    const morning = await findServiceSlots(db, { sessionId, serviceKind: "office", timeOfDay: "morning" });
    const afternoon = await findServiceSlots(db, { sessionId, serviceKind: "office", timeOfDay: "afternoon" });
    if (!morning.ok || !afternoon.ok) throw new Error("unreachable");
    expect(morning.slots.length).toBeGreaterThan(0);
    expect(afternoon.slots.length).toBeGreaterThan(0);
    for (const slot of morning.slots) expect(Number(slot.startTime.split(":")[0])).toBeLessThan(12);
    for (const slot of afternoon.slots) expect(Number(slot.startTime.split(":")[0])).toBeGreaterThanOrEqual(12);

    await close();
  });

  it("latestDate narrows the search window, finding nothing outside a weekend-only range", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);

    // 2026-01-10/11 ist das Wochenende direkt nach FIXED_T0 (2026-01-05, Montag) - keine Öffnungszeiten.
    const result = await findServiceSlots(db, { sessionId, serviceKind: "office", earliestDate: "2026-01-10", latestDate: "2026-01-11" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.slots).toHaveLength(0);

    await close();
  });

  it("returns no slots for the requested time of day but offers the other time of day as alternatives", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    // Team A (office) am 2026-01-06 (dayOffset 1 ab FIXED_T0) ganzen Nachmittag geteilt belegt.
    await db.insert(demoCalendarBlocks).values({ scenario: "support", resourceKey: "team-a", dayOffset: 1, startMinute: 12 * 60, endMinute: 17 * 60, label: "Testblock ganzer Nachmittag" });
    const sessionId = await insertSession(db);

    const result = await findServiceSlots(db, { sessionId, serviceKind: "office", earliestDate: "2026-01-06", latestDate: "2026-01-06", timeOfDay: "afternoon" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.slots).toHaveLength(0);
    expect(result.alternatives.length).toBeGreaterThan(0);
    for (const slot of result.alternatives) expect(Number(slot.startTime.split(":")[0])).toBeLessThan(12);

    await db.delete(demoCalendarBlocks).where(eq(demoCalendarBlocks.scenario, "support"));
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("commitServiceAppointment – create (Auftrag E8-03 §3)", () => {
  it("creates a brand-new order with a fresh SV-O ref when no orderRef is given", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    const slots = await findServiceSlots(db, { sessionId, serviceKind: "windows" });
    if (!slots.ok) throw new Error("unreachable");

    const result = await commitServiceAppointment(db, { operationId: `t:${sessionId}:create1`, sessionId, action: "create", slotId: slots.slots[0].slotId, serviceKind: "windows" });
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "order") throw new Error("unreachable");
    expect(result.order.orderRef.startsWith("SV-O")).toBe(true);
    expect(result.order.status).toBe("appointment_confirmed");
    expect(result.order.priceEur).toBe(SUPPORT_PACKAGES.windows.priceEur);

    await close();
  });

  it("books an existing open order and rejects a second create against a non-open order with order_not_open", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await db.insert(demoServiceOrders).values({ sessionId, orderRef: "SV-O-OPEN-1", serviceKind: "office", objectLabel: "Objekt", status: "open", version: 1, deleteAfter: new Date(Date.now() + 86_400_000) });
    const slots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-OPEN-1" });
    if (!slots.ok) throw new Error("unreachable");

    const first = await commitServiceAppointment(db, { operationId: `t:${sessionId}:open1`, sessionId, action: "create", slotId: slots.slots[0].slotId, orderRef: "SV-O-OPEN-1" });
    expect(first.ok).toBe(true);

    const nextSlots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-OPEN-1" });
    if (!nextSlots.ok) throw new Error("unreachable");
    const second = await commitServiceAppointment(db, { operationId: `t:${sessionId}:open2`, sessionId, action: "create", slotId: nextSlots.slots[0].slotId, orderRef: "SV-O-OPEN-1" });
    expect(second).toMatchObject({ ok: false, error: "order_not_open" });

    await close();
  });

  it("is idempotent: repeating the same operationId returns the identical result without a duplicate row", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    const slots = await findServiceSlots(db, { sessionId, serviceKind: "office" });
    if (!slots.ok) throw new Error("unreachable");
    const operationId = `t:${sessionId}:idem1`;

    const first = await commitServiceAppointment(db, { operationId, sessionId, action: "create", slotId: slots.slots[0].slotId, serviceKind: "office" });
    const repeat = await commitServiceAppointment(db, { operationId, sessionId, action: "create", slotId: slots.slots[0].slotId, serviceKind: "office" });
    expect(repeat).toEqual(first);

    const orders = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
    expect(orders).toHaveLength(1);
    await close();
  });

  it("rejects an unparseable slotId with unknown_resource", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await commitServiceAppointment(db, { operationId: `t:${sessionId}:bad`, sessionId, action: "create", slotId: "not-a-valid-slot-id", serviceKind: "office" });
    expect(result).toEqual({ ok: false, error: "unknown_resource" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("commitServiceAppointment – reschedule (Auftrag E8-03 §3, Briefing §1.2/§1.8)", () => {
  async function setupConfirmedOrder(db: TestDb) {
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await db.insert(demoServiceOrders).values({ sessionId, orderRef: "SV-O-RS", serviceKind: "office", objectLabel: "Objekt", status: "open", version: 1, deleteAfter: new Date(Date.now() + 86_400_000) });
    const slots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-RS" });
    if (!slots.ok) throw new Error("unreachable");
    const created = await commitServiceAppointment(db, { operationId: `t:${sessionId}:setup`, sessionId, action: "create", slotId: slots.slots[0].slotId, orderRef: "SV-O-RS" });
    if (!created.ok || created.kind !== "order") throw new Error("unreachable");
    return { sessionId, order: created.order };
  }

  it("succeeds with enough notice: old slot free again, new slot busy, exactly one active appointment", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { sessionId, order } = await setupConfirmedOrder(db);
    const originalStart = order.appointment!.start;

    const nextSlots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-RS" });
    if (!nextSlots.ok) throw new Error("unreachable");
    const target = nextSlots.slots.find((s) => s.slotId !== undefined)!;

    // FIXED_T0 liegt (bewusst deterministisch, siehe calendar.test.ts-Muster) meist in der
    // Vergangenheit relativ zur echten Testlaufzeit - `now` wird deshalb wie bei der
    // Konfliktprüfung unten explizit weit vor den Termin gelegt, damit ausschließlich die
    // Konflikt-/Erfolgslogik geprüft wird, nicht zufällig die 24h-Frist.
    const now = new Date(new Date(order.appointment!.start).getTime() - 48 * 60 * 60 * 1000);
    const result = await commitServiceAppointment(db, {
      operationId: `t:${sessionId}:reschedule1`,
      sessionId,
      action: "reschedule",
      slotId: target.slotId,
      orderRef: "SV-O-RS",
      expectedVersion: order.appointment!.version,
      now,
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "order") throw new Error("unreachable");
    expect(result.order.status).toBe("appointment_confirmed");
    expect(result.order.appointment!.start).not.toBe(originalStart);
    expect(result.order.appointment!.id).toBe(order.appointment!.id);

    const appointments = await db.select().from(demoAppointments).where(eq(demoAppointments.sessionId, sessionId));
    const active = appointments.filter((a) => a.status !== "cancelled");
    expect(active).toHaveLength(1);

    await close();
  });

  it("rejects a reschedule inside the 24h notice window: order becomes manual_review, appointment unchanged", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { sessionId, order } = await setupConfirmedOrder(db);
    const nextSlots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-RS" });
    if (!nextSlots.ok) throw new Error("unreachable");

    const soon = new Date(new Date(order.appointment!.start).getTime() - 60_000);
    const result = await commitServiceAppointment(db, {
      operationId: `t:${sessionId}:too-late`,
      sessionId,
      action: "reschedule",
      slotId: nextSlots.slots[0].slotId,
      orderRef: "SV-O-RS",
      expectedVersion: order.appointment!.version,
      now: soon,
    });
    expect(result).toMatchObject({ ok: false, error: "too_late_to_change" });

    const [orderRow] = await db.select().from(demoServiceOrders).where(and(eq(demoServiceOrders.sessionId, sessionId), eq(demoServiceOrders.orderRef, "SV-O-RS"))).limit(1);
    expect(orderRow.status).toBe("manual_review");
    const [apptRow] = await db.select().from(demoAppointments).where(eq(demoAppointments.id, order.appointment!.id)).limit(1);
    expect(apptRow.startsAt.toISOString()).toBe(order.appointment!.start);

    await close();
  });

  it("rejects a stale expectedVersion with stale_version", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { sessionId, order } = await setupConfirmedOrder(db);
    const nextSlots = await findServiceSlots(db, { sessionId, orderRef: "SV-O-RS" });
    if (!nextSlots.ok) throw new Error("unreachable");
    const result = await commitServiceAppointment(db, {
      operationId: `t:${sessionId}:stale`,
      sessionId,
      action: "reschedule",
      slotId: nextSlots.slots[0].slotId,
      orderRef: "SV-O-RS",
      expectedVersion: order.appointment!.version + 5,
    });
    expect(result).toEqual({ ok: false, error: "stale_version" });
    await close();
  });

  it("rejects a target slot that is taken between search and commit with slot_taken, leaving the order unchanged", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { sessionId, order } = await setupConfirmedOrder(db);
    const busySlots = await findServiceSlots(db, { sessionId, serviceKind: "office" });
    if (!busySlots.ok) throw new Error("unreachable");
    const targetSlot = busySlots.slots[0];

    // Besetzt den Zielslot mit einem eigenen zweiten Auftrag, bevor die Umbuchung versucht wird.
    const blocker = await commitServiceAppointment(db, { operationId: `t:${sessionId}:blocker`, sessionId, action: "create", slotId: targetSlot.slotId, serviceKind: "office" });
    expect(blocker.ok).toBe(true);

    const result = await commitServiceAppointment(db, {
      operationId: `t:${sessionId}:conflict`,
      sessionId,
      action: "reschedule",
      slotId: targetSlot.slotId,
      orderRef: "SV-O-RS",
      expectedVersion: order.appointment!.version,
      now: new Date(new Date(order.appointment!.start).getTime() - 48 * 60 * 60 * 1000),
    });
    expect(result).toEqual({ ok: false, error: "slot_taken" });

    const [orderRow] = await db.select().from(demoServiceOrders).where(and(eq(demoServiceOrders.sessionId, sessionId), eq(demoServiceOrders.orderRef, "SV-O-RS"))).limit(1);
    expect(orderRow.status).toBe("appointment_confirmed");
    expect(orderRow.appointmentId).toBe(order.appointment!.id);

    await close();
  });

  it("rejects an unknown orderRef with unknown_order", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    const result = await commitServiceAppointment(db, { operationId: `t:${sessionId}:unk`, sessionId, action: "reschedule", slotId: "team-a:1:540", orderRef: "SV-O-FOREIGN", expectedVersion: 1 });
    expect(result).toEqual({ ok: false, error: "unknown_order" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("openServiceCase – Reklamation/Nachbesserung (Auftrag E8-03 §5, Briefing §1.6)", () => {
  it("is eligible for a completed order within the 7-day window and returns the order's service kind", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    await insertCompletedOrder(db, sessionId, "SV-O-ELIG", 2);

    const result = await openServiceCase(db, { operationId: `t:${sessionId}:case1`, sessionId, kind: "complaint", orderRef: "SV-O-ELIG", description: "Ecke wurde nicht gereinigt." });
    expect(result).toMatchObject({ ok: true, eligible: true, reason: "within_remediation_window", allowedServiceKind: "stairwell" });

    await close();
  });

  it("rejects a second remediation for the same order with already_remediated, without a second free slot", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    await insertCompletedOrder(db, sessionId, "SV-O-TWICE", 1);

    const first = await openServiceCase(db, { operationId: `t:${sessionId}:c1`, sessionId, kind: "complaint", orderRef: "SV-O-TWICE", description: "Erste Reklamation." });
    expect(first.ok && first.eligible).toBe(true);

    const second = await openServiceCase(db, { operationId: `t:${sessionId}:c2`, sessionId, kind: "complaint", orderRef: "SV-O-TWICE", description: "Zweite Reklamation." });
    expect(second).toMatchObject({ ok: true, eligible: false, reason: "already_remediated" });

    await close();
  });

  it("rejects a complaint after the remediation window with window_expired", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    await insertCompletedOrder(db, sessionId, "SV-O-EXPIRED", SUPPORT_RULES.REMEDIATION_WINDOW_DAYS + 3);

    const result = await openServiceCase(db, { operationId: `t:${sessionId}:c1`, sessionId, kind: "complaint", orderRef: "SV-O-EXPIRED", description: "Zu spät gemeldet." });
    expect(result).toMatchObject({ ok: true, eligible: false, reason: "window_expired" });

    await close();
  });

  it("rejects a complaint against a not-yet-completed order with order_not_completed", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    await db.insert(demoServiceOrders).values({ sessionId, orderRef: "SV-O-PENDING", serviceKind: "office", objectLabel: "Objekt", status: "appointment_confirmed", version: 1, deleteAfter: new Date(Date.now() + 86_400_000) });

    const result = await openServiceCase(db, { operationId: `t:${sessionId}:c1`, sessionId, kind: "complaint", orderRef: "SV-O-PENDING", description: "Noch nicht durchgeführt." });
    expect(result).toMatchObject({ ok: true, eligible: false, reason: "order_not_completed" });

    await close();
  });

  it("rejects a complaint against an unknown/foreign orderRef with unknown_order (no data disclosure)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openServiceCase(db, { operationId: `t:${sessionId}:c1`, sessionId, kind: "complaint", orderRef: "SV-O-NOT-MINE", description: "Fremde Kennung." });
    expect(result).toEqual({ ok: false, error: "unknown_order" });
    await close();
  });

  it("requires an orderRef for a complaint", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openServiceCase(db, { operationId: `t:${sessionId}:c1`, sessionId, kind: "complaint", description: "Ohne Auftragsbezug." });
    expect(result).toEqual({ ok: false, error: "order_required" });
    await close();
  });

  it("always accepts a callback request, with or without an orderRef", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openServiceCase(db, { operationId: `t:${sessionId}:cb1`, sessionId, kind: "callback", description: "Individuelles Angebot gewünscht." });
    expect(result).toMatchObject({ ok: true, eligible: true, reason: "callback_requested" });
    await close();
  });

  it("locks the session's role after opening a case (first write action)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    await openServiceCase(db, { operationId: `t:${sessionId}:lock`, sessionId, kind: "callback", description: "Testanfrage." });
    const [session] = await db.select({ roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session.roleLockedAt).not.toBeNull();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("openServiceCase – Priorität (Auftrag E8-12 §6, B-07)", () => {
  it("stays normal without customerMood and for the first case of a session", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openServiceCase(db, { operationId: `t:${sessionId}:p1`, sessionId, kind: "callback", description: "Erstanfrage." });
    expect(result).toMatchObject({ ok: true, priority: "normal" });
    await close();
  });

  it("escalates to high when customerMood is sehr_veraergert, even for the first case", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await openServiceCase(db, { operationId: `t:${sessionId}:p2`, sessionId, kind: "callback", description: "Verärgerte Anruferin.", customerMood: "sehr_veraergert" });
    expect(result).toMatchObject({ ok: true, priority: "high" });
    await close();
  });

  it("escalates a second case of the same session to high even without customerMood", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const first = await openServiceCase(db, { operationId: `t:${sessionId}:p3a`, sessionId, kind: "callback", description: "Erste Anfrage." });
    expect(first).toMatchObject({ ok: true, priority: "normal" });
    const second = await openServiceCase(db, { operationId: `t:${sessionId}:p3b`, sessionId, kind: "callback", description: "Zweite Anfrage derselben Sitzung." });
    expect(second).toMatchObject({ ok: true, priority: "high" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("commitServiceAppointment – kostenlose Nachbesserung über caseId (Auftrag E8-03 §5)", () => {
  it("books the free remediation appointment, links it to the case, and rejects a second booking for the same case", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await insertCompletedOrder(db, sessionId, "SV-O-CASE-BOOK", 1);

    const caseResult = await openServiceCase(db, { operationId: `t:${sessionId}:case1`, sessionId, kind: "complaint", orderRef: "SV-O-CASE-BOOK", description: "Absatz ausgelassen." });
    expect(caseResult.ok && caseResult.eligible).toBe(true);
    if (!caseResult.ok || !caseResult.caseId) throw new Error("unreachable");

    const slots = await findServiceSlots(db, { sessionId, serviceKind: "stairwell" });
    if (!slots.ok) throw new Error("unreachable");

    const booking = await commitServiceAppointment(db, { operationId: `t:${sessionId}:book1`, sessionId, action: "create", slotId: slots.slots[0].slotId, caseId: caseResult.caseId });
    expect(booking.ok).toBe(true);
    if (!booking.ok || booking.kind !== "case") throw new Error("unreachable");
    expect(booking.freeOfCharge).toBe(true);
    expect(booking.case.status).toBe("scheduled");

    const [caseRow] = await db.select().from(demoServiceCases).where(eq(demoServiceCases.id, caseResult.caseId)).limit(1);
    expect(caseRow.appointmentId).not.toBeNull();

    const nextSlots = await findServiceSlots(db, { sessionId, serviceKind: "stairwell" });
    if (!nextSlots.ok) throw new Error("unreachable");
    const secondBooking = await commitServiceAppointment(db, { operationId: `t:${sessionId}:book2`, sessionId, action: "create", slotId: nextSlots.slots[0].slotId, caseId: caseResult.caseId });
    expect(secondBooking).toMatchObject({ ok: false, error: "already_scheduled" });

    await close();
  });

  it("rejects an unknown caseId with unknown_case", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    const slots = await findServiceSlots(db, { sessionId, serviceKind: "office" });
    if (!slots.ok) throw new Error("unreachable");
    const result = await commitServiceAppointment(db, { operationId: `t:${sessionId}:unkcase`, sessionId, action: "create", slotId: slots.slots[0].slotId, caseId: "SV-F-DOES-NOT-EXIST" });
    expect(result).toEqual({ ok: false, error: "unknown_case" });
    await close();
  });

  it("rejects a non-eligible case with not_eligible", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await db.insert(demoServiceOrders).values({ sessionId, orderRef: "SV-O-NOT-ELIG", serviceKind: "office", objectLabel: "Objekt", status: "appointment_confirmed", version: 1, deleteAfter: new Date(Date.now() + 86_400_000) });
    const caseResult = await openServiceCase(db, { operationId: `t:${sessionId}:case1`, sessionId, kind: "complaint", orderRef: "SV-O-NOT-ELIG", description: "Noch nicht erledigt." });
    expect(caseResult.ok && !caseResult.eligible).toBe(true);
    if (!caseResult.ok || !caseResult.caseId) throw new Error("unreachable");

    const slots = await findServiceSlots(db, { sessionId, serviceKind: "office" });
    if (!slots.ok) throw new Error("unreachable");
    const result = await commitServiceAppointment(db, { operationId: `t:${sessionId}:noteligible`, sessionId, action: "create", slotId: slots.slots[0].slotId, caseId: caseResult.caseId });
    expect(result).toEqual({ ok: false, error: "not_eligible" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Bereinigung (Auftrag E8-10 §2, Befund A-02): tightenServiceDataRetention/expireServiceData", () => {
  it("shortens delete_after on session end, then the reaper deletes the expired order/case", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const sessionId = await insertSession(db);
    await insertCompletedOrder(db, sessionId, "SV-O-E8-10", 1);
    const caseResult = await openServiceCase(db, { operationId: `t:${sessionId}:e8-10case`, sessionId, kind: "complaint", orderRef: "SV-O-E8-10", description: "Testfall." });
    expect(caseResult.ok).toBe(true);

    await tightenServiceDataRetention(db, sessionId, new Date(Date.now() - 48 * 60 * 60 * 1000));
    const purged = await expireServiceData(db);
    expect(purged).toBeGreaterThanOrEqual(2); // Auftrag + Fall

    const remainingOrders = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
    const remainingCases = await db.select().from(demoServiceCases).where(eq(demoServiceCases.sessionId, sessionId));
    expect(remainingOrders).toHaveLength(0);
    expect(remainingCases).toHaveLength(0);
    await close();
  });
});
