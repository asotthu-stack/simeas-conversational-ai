import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoAppointments, demoCalendarBlocks, demoCalendarResources, sessions } from "../src/db/schema.js";
import { cancelAppointment, commitAppointment, expireCalendarData, findSlots, rescheduleAppointment, tightenCalendarRetention } from "../src/lib/calendar.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Kalender-Tests (Auftrag E8-01 §4) werden übersprungen.");
}

const RESOURCE_KEY = "team-test";
const BUSINESS_HOURS = { "1": { start: "08:00", end: "17:00" }, "2": { start: "08:00", end: "17:00" }, "3": { start: "08:00", end: "17:00" }, "4": { start: "08:00", end: "17:00" }, "5": { start: "08:00", end: "17:00" } };

// T0 fest auf einen Montag setzen (2026-01-05), damit "morgen"/"übermorgen" deterministisch
// Werktage sind, unabhängig vom tatsächlichen Testlauf-Datum.
const FIXED_T0 = "2026-01-05";

async function insertResource(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof demoCalendarResources.$inferInsert> = {}): Promise<void> {
  await db
    .insert(demoCalendarResources)
    .values({ scenario: "support", resourceKey: RESOURCE_KEY, displayName: "Test-Team", businessHours: BUSINESS_HOURS, slotMinutes: 30, ...overrides })
    .onConflictDoUpdate({ target: [demoCalendarResources.scenario, demoCalendarResources.resourceKey], set: { businessHours: BUSINESS_HOURS, slotMinutes: 30 } });
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<string> {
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
      ...overrides,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("findSlots / commitAppointment – Isolation, Konflikt, Idempotenz (Auftrag E8-01 §4)", () => {
  it("returns up to `limit` free slots within business hours, on the slot grid", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 5, sessionId, limit: 3 });
    expect(slots).toHaveLength(3);
    for (const slot of slots) {
      expect(slot.startMinute % 30).toBe(0);
      expect(slot.startMinute).toBeGreaterThanOrEqual(8 * 60);
      expect(slot.startMinute + 30).toBeLessThanOrEqual(17 * 60);
    }
    await close();
  });

  it("isolation: session A booking a slot does not remove it from session B's free slots, and B can book it too", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionA = await insertSession(db);
    const sessionB = await insertSession(db);

    const [slot] = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId: sessionA, limit: 1 });
    expect(slot).toBeDefined();

    const commitA = await commitAppointment(db, { operationId: `t:${sessionA}:1`, sessionId: sessionA, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    expect(commitA.ok).toBe(true);

    const slotsForB = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId: sessionB, limit: 10 });
    expect(slotsForB.some((s) => s.dayOffset === slot.dayOffset && s.startMinute === slot.startMinute)).toBe(true);

    const commitB = await commitAppointment(db, { operationId: `t:${sessionB}:1`, sessionId: sessionB, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    expect(commitB.ok).toBe(true);

    // Sitzung A sieht denselben Slot nun als belegt (durch ihre eigene Buchung).
    const slotsForAAfter = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId: sessionA, limit: 10 });
    expect(slotsForAAfter.some((s) => s.dayOffset === slot.dayOffset && s.startMinute === slot.startMinute)).toBe(false);

    await close();
  });

  it("rejects a conflicting double-booking within the same session with slot_taken", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const [slot] = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId, limit: 1 });

    const first = await commitAppointment(db, { operationId: `t:${sessionId}:a`, sessionId, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    expect(first.ok).toBe(true);

    const second = await commitAppointment(db, { operationId: `t:${sessionId}:b`, sessionId, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    expect(second).toEqual({ ok: false, error: "slot_taken" });

    await close();
  });

  it("rejects a slot outside business hours with outside_hours", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);

    const result = await commitAppointment(db, { operationId: `t:${sessionId}:oh`, sessionId, scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 6 * 60, durationMinutes: 30 });
    expect(result).toEqual({ ok: false, error: "outside_hours" });

    await close();
  });

  it("rejects an unknown resource with unknown_resource", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);

    const result = await commitAppointment(db, { operationId: `t:${sessionId}:unk`, sessionId, scenario: "support", resourceKey: "does-not-exist", dayOffset: 1, startMinute: 9 * 60, durationMinutes: 30 });
    expect(result).toEqual({ ok: false, error: "unknown_resource" });

    await close();
  });

  it("is idempotent: repeating the same operationId returns the same result without a duplicate row, and marks the session's role as locked", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const [slot] = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId, limit: 1 });
    const operationId = `t:${sessionId}:idem`;

    const first = await commitAppointment(db, { operationId, sessionId, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    const second = await commitAppointment(db, { operationId, sessionId, scenario: "support", resourceKey: slot.resourceKey, dayOffset: slot.dayOffset, startMinute: slot.startMinute, durationMinutes: 30 });
    expect(second).toEqual(first);

    const rows = await db.select().from(demoAppointments).where(eq(demoAppointments.sessionId, sessionId));
    expect(rows).toHaveLength(1);

    const [sessionRow] = await db.select({ roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, sessionId));
    expect(sessionRow.roleLockedAt).not.toBeNull();

    await close();
  });

  it("spreads across (day, time-of-day) pairs instead of returning three consecutive half-hours (Auftrag E8-04c §2)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 5, sessionId, limit: 3 });
    expect(slots).toHaveLength(3);
    const pairs = slots.map((s) => `${s.dayOffset}:${s.startMinute >= 12 * 60 ? "afternoon" : "morning"}`);
    expect(new Set(pairs).size).toBe(3);

    await close();
  });

  it("timeOfDay=morning returns only slots starting before 12:00, at most one per day", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 5, sessionId, limit: 5, timeOfDay: "morning" });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.startMinute).toBeLessThan(12 * 60);
    }
    const dayOffsets = slots.map((s) => s.dayOffset);
    expect(new Set(dayOffsets).size).toBe(dayOffsets.length);

    await close();
  });

  it("timeOfDay=afternoon returns only slots starting at/after 12:00, at most one per day", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 5, sessionId, limit: 5, timeOfDay: "afternoon" });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.startMinute).toBeGreaterThanOrEqual(12 * 60);
    }
    const dayOffsets = slots.map((s) => s.dayOffset);
    expect(new Set(dayOffsets).size).toBe(dayOffsets.length);

    await close();
  });

  it("never proposes a slot fully inside a shared block, even restricted to one time of day", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    await db.insert(demoCalendarBlocks).values({ scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 12 * 60, endMinute: 17 * 60, label: "Testblock ganzer Nachmittag" });
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId, limit: 5, timeOfDay: "afternoon" });
    expect(slots).toHaveLength(0);

    await db.delete(demoCalendarBlocks).where(eq(demoCalendarBlocks.scenario, "support"));
    await close();
  });

  it("excludes a slot that would extend into a shared block, and proposes the next free slot afterwards instead", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    // 12:00-12:30 wuerde in den Block 12:15-13:00 hineinragen - muss ausgeschlossen bleiben,
    // die Suche darf aber nicht aufgeben, sondern den naechsten freien Nachmittagsslot finden.
    await db.insert(demoCalendarBlocks).values({ scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 12 * 60 + 15, endMinute: 13 * 60, label: "Testblock Teilüberlappung" });
    const sessionId = await insertSession(db);

    const slots = await findSlots(db, { scenario: "support", resourceKeys: [RESOURCE_KEY], durationMinutes: 30, fromOffsetDays: 1, toOffsetDays: 1, sessionId, limit: 5, timeOfDay: "afternoon" });
    expect(slots.some((s) => s.startMinute === 12 * 60)).toBe(false);
    expect(slots.some((s) => s.startMinute === 13 * 60)).toBe(true);

    await db.delete(demoCalendarBlocks).where(eq(demoCalendarBlocks.scenario, "support"));
    await close();
  });

  it("a shared demo_calendar_blocks entry blocks a slot for every session, resolved relative to each session's own T0", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    await db.insert(demoCalendarBlocks).values({ scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 9 * 60, endMinute: 10 * 60, label: "Testblock" });
    const sessionId = await insertSession(db);

    const result = await commitAppointment(db, { operationId: `t:${sessionId}:blocked`, sessionId, scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 9 * 60, durationMinutes: 30 });
    expect(result).toEqual({ ok: false, error: "slot_taken" });

    await db.delete(demoCalendarBlocks).where(eq(demoCalendarBlocks.scenario, "support"));
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("rescheduleAppointment / cancelAppointment (Auftrag E8-01 §4)", () => {
  async function bookOne(db: ReturnType<typeof createDbClient>["db"], sessionId: string, dayOffset: number, startMinute: number) {
    return commitAppointment(db, { operationId: `t:${sessionId}:${dayOffset}:${startMinute}`, sessionId, scenario: "support", resourceKey: RESOURCE_KEY, dayOffset, startMinute, durationMinutes: 30 });
  }

  it("reschedules successfully onto a free slot, keeping a single row with status rescheduled and version+1", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await bookOne(db, sessionId, 1, 9 * 60);
    if (!commit.ok) throw new Error("setup: commit failed");

    const result = await rescheduleAppointment(db, {
      operationId: `t:${sessionId}:reschedule`,
      sessionId,
      appointmentId: commit.appointment.id,
      expectedVersion: commit.appointment.version,
      scenario: "support",
      resourceKey: RESOURCE_KEY,
      dayOffset: 1,
      startMinute: 11 * 60,
      durationMinutes: 30,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.appointment.status).toBe("rescheduled");
    expect(result.appointment.version).toBe(2);

    const rows = await db.select().from(demoAppointments).where(eq(demoAppointments.sessionId, sessionId));
    expect(rows).toHaveLength(1);

    // Der alte Slot (09:00) ist wieder frei buchbar - ein zweiter Termin kann ihn belegen.
    const reuseOld = await bookOne(db, sessionId, 1, 9 * 60);
    expect(reuseOld.ok).toBe(true);

    await close();
  });

  it("rejects a reschedule into an occupied slot with slot_taken, leaving the original appointment untouched", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const first = await bookOne(db, sessionId, 1, 9 * 60);
    const second = await bookOne(db, sessionId, 1, 11 * 60);
    if (!first.ok || !second.ok) throw new Error("setup: commit failed");

    const result = await rescheduleAppointment(db, {
      operationId: `t:${sessionId}:reschedule-conflict`,
      sessionId,
      appointmentId: second.appointment.id,
      expectedVersion: second.appointment.version,
      scenario: "support",
      resourceKey: RESOURCE_KEY,
      dayOffset: 1,
      startMinute: 9 * 60,
      durationMinutes: 30,
    });
    expect(result).toEqual({ ok: false, error: "slot_taken" });

    const [unchanged] = await db.select().from(demoAppointments).where(eq(demoAppointments.id, second.appointment.id));
    expect(unchanged.status).toBe("confirmed");
    expect(unchanged.version).toBe(1);

    await close();
  });

  it("rejects a reschedule with a stale version", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await bookOne(db, sessionId, 1, 9 * 60);
    if (!commit.ok) throw new Error("setup: commit failed");

    const result = await rescheduleAppointment(db, {
      operationId: `t:${sessionId}:stale`,
      sessionId,
      appointmentId: commit.appointment.id,
      expectedVersion: commit.appointment.version + 1,
      scenario: "support",
      resourceKey: RESOURCE_KEY,
      dayOffset: 1,
      startMinute: 11 * 60,
      durationMinutes: 30,
    });
    expect(result).toEqual({ ok: false, error: "stale_version" });

    await close();
  });

  it("rejects a reschedule inside the minimum-notice window with too_late_to_change", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await bookOne(db, sessionId, 1, 9 * 60);
    if (!commit.ok) throw new Error("setup: commit failed");

    const result = await rescheduleAppointment(db, {
      operationId: `t:${sessionId}:too-late`,
      sessionId,
      appointmentId: commit.appointment.id,
      expectedVersion: commit.appointment.version,
      scenario: "support",
      resourceKey: RESOURCE_KEY,
      dayOffset: 1,
      startMinute: 11 * 60,
      durationMinutes: 30,
      minNoticeMinutes: 24 * 60,
      now: new Date(new Date(commit.appointment.start).getTime() - 60_000),
    });
    expect(result).toEqual({ ok: false, error: "too_late_to_change" });

    await close();
  });

  it("cancels successfully, freeing the slot for a new booking in the same session", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await bookOne(db, sessionId, 1, 9 * 60);
    if (!commit.ok) throw new Error("setup: commit failed");

    const cancelled = await cancelAppointment(db, { operationId: `t:${sessionId}:cancel`, sessionId, appointmentId: commit.appointment.id, expectedVersion: commit.appointment.version });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) throw new Error("unreachable");
    expect(cancelled.appointment.status).toBe("cancelled");

    const rebooked = await bookOne(db, sessionId, 1, 9 * 60);
    expect(rebooked.ok).toBe(true);

    await close();
  });

  it("rejects cancelling an already-cancelled appointment with not_found", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await bookOne(db, sessionId, 1, 9 * 60);
    if (!commit.ok) throw new Error("setup: commit failed");
    const first = await cancelAppointment(db, { operationId: `t:${sessionId}:cancel1`, sessionId, appointmentId: commit.appointment.id, expectedVersion: commit.appointment.version });
    expect(first.ok).toBe(true);

    const second = await cancelAppointment(db, { operationId: `t:${sessionId}:cancel2`, sessionId, appointmentId: commit.appointment.id, expectedVersion: commit.appointment.version + 1 });
    expect(second).toEqual({ ok: false, error: "not_found" });

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("GET /api/internal/selftest?scenario=calendar (Auftrag E8-01 §4)", () => {
  it("runs the full isolation/conflict/idempotency self-check via the loopback route", async () => {
    const { buildServer } = await import("../src/server.js");
    const { testConfig } = await import("./helpers.js");
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));

    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=calendar" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    expect(body.steps.commitA1.ok).toBe(true);
    expect(body.steps.isolation.slotStillFreeForB).toBe(true);
    expect(body.steps.isolation.commitB.ok).toBe(true);
    expect(body.steps.conflictOwnDoubleBooking).toEqual({ ok: false, error: "slot_taken" });
    expect(body.steps.idempotentRepeatCommit.repeat).toEqual(body.steps.idempotentRepeatCommit.first);
    expect(body.steps.idempotentRepeatCommit.appointmentCountForA).toBe(2);

    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("Bereinigung (Auftrag E8-10 §2, Befund A-02): tightenCalendarRetention/expireCalendarData", () => {
  it("shortens delete_after on session end, then the reaper deletes the expired appointment", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertResource(db);
    const sessionId = await insertSession(db);
    const commit = await commitAppointment(db, { operationId: `t:${sessionId}:e8-10`, sessionId, scenario: "support", resourceKey: RESOURCE_KEY, dayOffset: 1, startMinute: 9 * 60, durationMinutes: 30 });
    if (!commit.ok) throw new Error("commit failed");

    await tightenCalendarRetention(db, sessionId, new Date(Date.now() - 48 * 60 * 60 * 1000));
    const purged = await expireCalendarData(db);
    expect(purged).toBeGreaterThanOrEqual(1);

    const remaining = await db.select().from(demoAppointments).where(eq(demoAppointments.sessionId, sessionId));
    expect(remaining).toHaveLength(0);
    await close();
  });
});
