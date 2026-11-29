import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoEmotiveAppointments, demoEmotiveCases, demoEmotiveHandoffs, demoEmotiveOffers, demoEmotiveSlots } from "../src/db/schema.js";
import { addCalendarDays, civilTimeInBudapest, parseCivilDate, weekdayOf } from "../src/lib/demo-dates.js";
import {
  bookEmotiveAppointment,
  createEmotiveCase,
  ensureEmotiveMaterialized,
  expireEmotiveData,
  findEmotiveAppointments,
  getEmotiveContext,
  getEmotiveSessionState,
  purgeEmotiveDataForSession,
  requestEmotiveHandoff,
  saveEmotiveFeedback,
  tightenEmotiveDataRetention,
} from "../src/lib/emotive.js";
import { EMOTIVE_APPOINTMENT_LABEL } from "../src/lib/i18n/texts.js";
import { EMOTIVE_APPOINTMENT_KINDS, EMOTIVE_RULES, SCENARIO_RULE_CONSTANTS } from "../src/lib/scenario-rules.js";
import { insertEmotiveSession, TODAY_T0 } from "./emotive-helpers.js";
import { buildEmotiveSlots, EMOTIVE_ROLES } from "../src/seed-data/emotive.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Fachlogik-Tests (Auftrag E15-01 §2) werden übersprungen.");
}

type TestDb = ReturnType<typeof createDbClient>["db"];

describe("Emotive Regeln und Seeds (Auftrag E15-01 §1, keine DB)", () => {
  it("EMOTIVE_RULES/-KINDS tragen die vorgegebenen Werte", () => {
    expect(EMOTIVE_APPOINTMENT_KINDS).toEqual(["checkup", "routine", "screening"]);
    expect(EMOTIVE_APPOINTMENT_LABEL.de).toEqual({ checkup: "Kontrolltermin", routine: "Routinetermin", screening: "Vorsorgetermin" });
    expect(EMOTIVE_RULES).toMatchObject({
      OFFICE_HOURS_START: "08:00",
      OFFICE_HOURS_END: "17:00",
      SLOT_MINUTES: 20,
      OFFER_VALID_MINUTES: 5,
      MAX_SLOTS_PER_SEARCH: 3,
      CALLBACK_HOURS_START: "09:00",
      CALLBACK_HOURS_END: "16:00",
      CASE_SUMMARY_MAX_CHARS: 200,
      HANDOFF_IS_SIMULATED: true,
    });
    expect(SCENARIO_RULE_CONSTANTS.emotive).toMatchObject({ slot_minutes: 20, offer_valid_minutes: 5, max_slots_per_search: 3, case_summary_max_chars: 200 });
  });

  it("die Slot-Seeds sind für jedes T0 gleich aufgebaut: 7 Slots, genau 5 frei, 2 vergeben, nur Mo-Fr, 20-Minuten-Raster", () => {
    for (let day = 0; day < 21; day++) {
      const t0 = addCalendarDays({ year: 2026, month: 10, day: 1 }, day);
      const slots = buildEmotiveSlots(t0);
      expect(slots).toHaveLength(7);
      expect(slots.filter((s) => !s.taken)).toHaveLength(5);
      expect(slots.filter((s) => s.taken)).toHaveLength(2);
      const t0Utc = Date.UTC(t0.year, t0.month - 1, t0.day);
      for (const slot of slots) {
        const { date, hour, minute } = civilTimeInBudapest(slot.startsAt);
        const weekday = weekdayOf(date);
        expect(weekday >= 1 && weekday <= 5, `Wochentag ${weekday}`).toBe(true);
        expect(hour * 60 + minute).toBeGreaterThanOrEqual(8 * 60);
        expect(hour * 60 + minute + slot.durationMinutes).toBeLessThanOrEqual(17 * 60);
        expect((hour * 60 + minute) % 20).toBe(0);
        const offset = Math.round((Date.UTC(date.year, date.month - 1, date.day) - t0Utc) / 86_400_000);
        expect(offset).toBeGreaterThanOrEqual(2);
        expect(offset).toBeLessThanOrEqual(9);
        expect(EMOTIVE_APPOINTMENT_KINDS).toContain(slot.label);
      }
      const free = slots.filter((s) => !s.taken).map((s) => civilTimeInBudapest(s.startsAt).hour);
      expect(free.some((h) => h < 12)).toBe(true);
      expect(free.some((h) => h >= 12)).toBe(true);
    }
  });

  it("die vier Startkarten tragen identische Fachdaten; nur EM-R04 hat keinen Spielhinweis", () => {
    expect(EMOTIVE_ROLES.map((r) => r.id)).toEqual(["EM-R01", "EM-R02", "EM-R03", "EM-R04"]);
    expect(new Set(EMOTIVE_ROLES.map((r) => JSON.stringify(r.seed.visibleIds)))).toHaveLength(1);
    expect(new Set(EMOTIVE_ROLES.map((r) => r.contact))).toHaveLength(1);
    expect(EMOTIVE_ROLES.find((r) => r.id === "EM-R01")?.seed.rolePlayHint).toBe("Die Anruferin ist aufgebracht und macht sich Vorwürfe.");
    expect(EMOTIVE_ROLES.find((r) => r.id === "EM-R04")?.seed.rolePlayHint).toBeUndefined();
    expect(EMOTIVE_ROLES.filter((r) => r.seed.rolePlayHint).length).toBe(3);
  });
});

describe.skipIf(!realDatabaseUrl)("lib/emotive.ts (Auftrag E15-01 §2)", () => {
  async function withDb<T>(run: (db: TestDb) => Promise<T>): Promise<T> {
    const { db, close } = createDbClient(realDatabaseUrl!);
    try {
      return await run(db);
    } finally {
      await close();
    }
  }

  it("context: Patientin Version 1, abgesagter Kontrolltermin, nichts gebucht, Spielhinweis nur wenn sichtbar", async () => {
    await withDb(async (db) => {
      const a = await insertEmotiveSession(db, "EM-R01");
      const ctx = await getEmotiveContext(db, a.id);
      expect(ctx).toMatchObject({
        found: true,
        patient: { demoId: "EMO-DEMO-001", displayName: "Erika Beispiel", version: 1 },
        cancelledAppointment: { label: "Kontrolltermin" },
        bookedAppointment: null,
        openCases: [],
        handoff: null,
        rolePlayHint: "Die Anruferin ist aufgebracht und macht sich Vorwürfe.",
      });

      const neutral = await insertEmotiveSession(db, "EM-R04");
      const neutralCtx = await getEmotiveContext(db, neutral.id);
      expect(neutralCtx.found && "rolePlayHint" in neutralCtx).toBe(false);

      const hidden = await insertEmotiveSession(db, "EM-R02", { hideHint: true });
      const hiddenCtx = await getEmotiveContext(db, hidden.id);
      expect(hiddenCtx.found).toBe(true);
      expect(hiddenCtx.found && "rolePlayHint" in hiddenCtx).toBe(false);

      const noRole = await insertEmotiveSession(db, null);
      expect(await getEmotiveContext(db, noRole.id)).toEqual({ found: false, error: "no_role_selected" });
    });
  });

  it("der abgesagte Originaltermin liegt auf T0+1, 10:00 (Budapest) mit state=cancelled", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const [row] = await db.select().from(demoEmotiveAppointments).where(eq(demoEmotiveAppointments.sessionId, s.id));
      expect(row.state).toBe("cancelled");
      const { date, hour, minute } = civilTimeInBudapest(row.startsAt);
      expect([hour, minute]).toEqual([10, 0]);
      const t0 = parseCivilDate(TODAY_T0);
      const diff = Math.round((Date.UTC(date.year, date.month - 1, date.day) - Date.UTC(t0.year, t0.month - 1, t0.day)) / 86_400_000);
      expect(diff).toBe(1);
    });
  });

  it("Slotsuche: höchstens 3, nur freie, chronologisch; Tageszeit filtert; leere Liste ist gültig", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const any = await findEmotiveAppointments(db, { sessionId: s.id });
      expect(any.found).toBe(true);
      if (!any.found) return;
      expect(any.slots.length).toBe(3);
      const starts = any.slots.map((x) => new Date(x.startsAt).getTime());
      expect([...starts].sort((p, q) => p - q)).toEqual(starts);
      const taken = await db.select().from(demoEmotiveSlots).where(and(eq(demoEmotiveSlots.sessionId, s.id), eq(demoEmotiveSlots.taken, true)));
      expect(any.slots.some((x) => taken.map((t) => t.slotId).includes(x.slotId))).toBe(false);
      expect(new Date(any.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
      expect(new Date(any.expiresAt).getTime() - Date.now()).toBeGreaterThan(4 * 60_000);

      const morning = await findEmotiveAppointments(db, { sessionId: s.id, timeOfDay: "morning" });
      const afternoon = await findEmotiveAppointments(db, { sessionId: s.id, timeOfDay: "afternoon" });
      expect(morning.found && morning.slots.length).toBe(3);
      expect(afternoon.found && afternoon.slots.length).toBe(2);
      if (morning.found) expect(morning.slots.every((x) => civilTimeInBudapest(new Date(x.startsAt)).hour < 12)).toBe(true);
      if (afternoon.found) expect(afternoon.slots.every((x) => civilTimeInBudapest(new Date(x.startsAt)).hour >= 12)).toBe(true);

      const late = await findEmotiveAppointments(db, { sessionId: s.id, fromDate: "2099-01-01" });
      expect(late.found).toBe(true);
      expect(late.found && late.slots).toEqual([]);
    });
  });

  it("Buchung: Erfolg erhöht die Version, ist idempotent und erlaubt nur einen Termin", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const offer = await findEmotiveAppointments(db, { sessionId: s.id });
      if (!offer.found) throw new Error("kein Angebot");
      const [first, second] = offer.slots;

      const booked = await bookEmotiveAppointment(db, { operationId: `op-${s.id}-1`, sessionId: s.id, offerId: offer.offerId, slotId: first.slotId, expectedVersion: 1 });
      expect(booked).toMatchObject({ ok: true, version: 2, alreadyBooked: false, appointment: { label: expect.any(String), startsAt: first.startsAt, durationMinutes: 20 } });
      expect(Object.values(EMOTIVE_APPOINTMENT_LABEL.de)).toContain((booked as { appointment: { label: string } }).appointment.label);

      // gleiche Angebot/Slot-Kombination mit anderer Operation: dieselbe Buchung, keine neue Zeile
      const again = await bookEmotiveAppointment(db, { operationId: `op-${s.id}-2`, sessionId: s.id, offerId: offer.offerId, slotId: first.slotId, expectedVersion: 1 });
      expect(again).toMatchObject({ ok: true, alreadyBooked: true, version: 2 });
      expect((again as { appointment: { appointmentId: string } }).appointment.appointmentId).toBe((booked as { appointment: { appointmentId: string } }).appointment.appointmentId);
      const rows = await db.select().from(demoEmotiveAppointments).where(and(eq(demoEmotiveAppointments.sessionId, s.id), eq(demoEmotiveAppointments.state, "booked")));
      expect(rows).toHaveLength(1);

      // zweiter, anderer Termin: already_booked
      const other = await bookEmotiveAppointment(db, { operationId: `op-${s.id}-3`, sessionId: s.id, offerId: offer.offerId, slotId: second.slotId, expectedVersion: 2 });
      expect(other).toEqual({ ok: false, error: "already_booked" });

      const ctx = await getEmotiveContext(db, s.id);
      expect(ctx.found && ctx.bookedAppointment?.appointmentId).toBe(rows[0].appointmentId);
      expect(ctx.found && ctx.patient.version).toBe(2);
    });
  });

  it("Prüfreihenfolge: offer_expired vor slot_taken vor stale_version; unbekanntes Angebot/Slot = not_found", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const offer = await findEmotiveAppointments(db, { sessionId: s.id });
      if (!offer.found) throw new Error("kein Angebot");
      const [seededTaken] = await db.select().from(demoEmotiveSlots).where(and(eq(demoEmotiveSlots.sessionId, s.id), eq(demoEmotiveSlots.taken, true)));

      // (3) falsche Version allein -> stale_version
      expect(await bookEmotiveAppointment(db, { operationId: `o-${s.id}-a`, sessionId: s.id, offerId: offer.offerId, slotId: offer.slots[0].slotId, expectedVersion: 7 })).toEqual({
        ok: false,
        error: "stale_version",
      });
      // (2) vergebener Slot UND falsche Version -> slot_taken
      expect(await bookEmotiveAppointment(db, { operationId: `o-${s.id}-b`, sessionId: s.id, offerId: offer.offerId, slotId: seededTaken.slotId, expectedVersion: 7 })).toEqual({
        ok: false,
        error: "slot_taken",
      });
      // (1) abgelaufenes Angebot UND vergebener Slot UND falsche Version -> offer_expired
      await db
        .update(demoEmotiveOffers)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(and(eq(demoEmotiveOffers.sessionId, s.id), eq(demoEmotiveOffers.offerId, offer.offerId)));
      expect(await bookEmotiveAppointment(db, { operationId: `o-${s.id}-c`, sessionId: s.id, offerId: offer.offerId, slotId: seededTaken.slotId, expectedVersion: 7 })).toEqual({
        ok: false,
        error: "offer_expired",
      });
      // unbekanntes Angebot / unbekannter Slot
      expect(await bookEmotiveAppointment(db, { operationId: `o-${s.id}-d`, sessionId: s.id, offerId: "EMO-O-NOPE", slotId: "EMS-001", expectedVersion: 1 })).toEqual({ ok: false, error: "not_found" });
      const fresh = await findEmotiveAppointments(db, { sessionId: s.id });
      if (!fresh.found) throw new Error("kein Angebot");
      expect(await bookEmotiveAppointment(db, { operationId: `o-${s.id}-e`, sessionId: s.id, offerId: fresh.offerId, slotId: "EMS-999", expectedVersion: 1 })).toEqual({ ok: false, error: "not_found" });
      // nichts davon hat gebucht
      expect((await getEmotiveContext(db, s.id)).found && (await getEmotiveContext(db, s.id))).toMatchObject({ bookedAppointment: null, patient: { version: 1 } });
    });
  });

  it("Vorgang: harte Obergrenze (200 ok, 201 abgelehnt, nie gekürzt), invalid_kind, Idempotenz je kind und Schlüssel", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      expect(await createEmotiveCase(db, { operationId: `c-${s.id}-1`, sessionId: s.id, kind: "bogus", summary: "Rückruf erbeten" })).toEqual({ ok: false, error: "invalid_kind" });
      expect(await createEmotiveCase(db, { operationId: `c-${s.id}-2`, sessionId: s.id, kind: "callback", summary: "x".repeat(201) })).toEqual({ ok: false, error: "summary_too_long" });
      expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, s.id))).toHaveLength(0);

      const exact = await createEmotiveCase(db, { operationId: `c-${s.id}-3`, sessionId: s.id, kind: "callback", summary: "y".repeat(200) });
      expect(exact).toMatchObject({ ok: true, kind: "callback", alreadyExists: false });
      if (!exact.ok) return;
      expect(exact.caseNo).toMatch(/^EMO-\d{4}$/);
      const [stored] = await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, s.id));
      expect(stored.summary).toHaveLength(200);
      expect(exact.nextSteps.length).toBeGreaterThan(0);

      const repeat = await createEmotiveCase(db, { operationId: `c-${s.id}-4`, sessionId: s.id, kind: "callback", summary: "Anderer Text" });
      expect(repeat).toMatchObject({ ok: true, caseNo: exact.caseNo, alreadyExists: true });
      const keyed = await createEmotiveCase(db, { operationId: `c-${s.id}-5`, sessionId: s.id, kind: "waitlist", summary: "Warteliste", idempotencyKey: "key-1" });
      const keyedAgain = await createEmotiveCase(db, { operationId: `c-${s.id}-6`, sessionId: s.id, kind: "other", summary: "egal", idempotencyKey: "key-1" });
      expect(keyed.ok && keyedAgain.ok && keyedAgain.caseNo === keyed.caseNo).toBe(true);
      expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, s.id))).toHaveLength(2);
    });
  });

  it("Übergabe: idempotent vorgemerkt, Text sagt ausdrücklich, dass niemand verbunden wird", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const first = await requestEmotiveHandoff(db, { operationId: `h-${s.id}-1`, sessionId: s.id, note: "Bitte um Gespräch" });
      expect(first).toMatchObject({ ok: true, state: "noted" });
      expect(first.ok && first.message).toMatch(/niemand verbunden/i);
      await requestEmotiveHandoff(db, { operationId: `h-${s.id}-2`, sessionId: s.id });
      expect(await db.select().from(demoEmotiveHandoffs).where(eq(demoEmotiveHandoffs.sessionId, s.id))).toHaveLength(1);
      expect(await requestEmotiveHandoff(db, { operationId: `h-${s.id}-3`, sessionId: s.id, note: "z".repeat(201) })).toEqual({ ok: false, error: "summary_too_long" });
    });
  });

  it("Feedback: zweiter Aufruf überschreibt den ersten; Zustand liefert es zurück", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      await saveEmotiveFeedback(db, s.id, { takenSeriously: "no", pace: "too_fast", nextStepClear: "no", comment: "erst" });
      await saveEmotiveFeedback(db, s.id, { takenSeriously: "yes", pace: "ok", nextStepClear: "yes" });
      const state = await getEmotiveSessionState(db, s.id);
      expect(state.feedback).toEqual({ takenSeriously: "yes", pace: "ok", nextStepClear: "yes", comment: null });
    });
  });

  it("Sitzungstrennung: Sitzung A sieht nie Termine/Vorgänge von Sitzung B", async () => {
    await withDb(async (db) => {
      const a = await insertEmotiveSession(db);
      const b = await insertEmotiveSession(db);
      const offer = await findEmotiveAppointments(db, { sessionId: a.id });
      if (!offer.found) throw new Error("kein Angebot");
      await bookEmotiveAppointment(db, { operationId: `x-${a.id}-1`, sessionId: a.id, offerId: offer.offerId, slotId: offer.slots[0].slotId, expectedVersion: 1 });
      await createEmotiveCase(db, { operationId: `x-${a.id}-2`, sessionId: a.id, kind: "callback", summary: "A" });

      const ctxB = await getEmotiveContext(db, b.id);
      expect(ctxB).toMatchObject({ found: true, bookedAppointment: null, openCases: [], patient: { version: 1 } });
      // Angebot von A ist in B unbekannt, auch mit gültigem Slot
      expect(await bookEmotiveAppointment(db, { operationId: `x-${b.id}-1`, sessionId: b.id, offerId: offer.offerId, slotId: offer.slots[0].slotId, expectedVersion: 1 })).toEqual({
        ok: false,
        error: "not_found",
      });
    });
  });

  it("Löschkette: tighten verkürzt nur, expire/purge entfernen alle sieben Tabellen", async () => {
    await withDb(async (db) => {
      const s = await insertEmotiveSession(db);
      const offer = await findEmotiveAppointments(db, { sessionId: s.id });
      if (!offer.found) throw new Error("kein Angebot");
      await bookEmotiveAppointment(db, { operationId: `r-${s.id}-1`, sessionId: s.id, offerId: offer.offerId, slotId: offer.slots[0].slotId, expectedVersion: 1 });
      await createEmotiveCase(db, { operationId: `r-${s.id}-2`, sessionId: s.id, kind: "other", summary: "R" });
      await requestEmotiveHandoff(db, { operationId: `r-${s.id}-3`, sessionId: s.id });
      await saveEmotiveFeedback(db, s.id, { takenSeriously: "yes", pace: "ok", nextStepClear: "yes" });

      const endedAt = new Date(Date.now() - 48 * 3600_000);
      await tightenEmotiveDataRetention(db, s.id, endedAt);
      const expired = await expireEmotiveData(db);
      expect(expired).toBeGreaterThanOrEqual(7);
      expect(await ensureEmotiveMaterialized(db, s.id)).not.toBeNull(); // lazy neu angelegt, weil Rolle noch gewählt
      expect(await purgeEmotiveDataForSession(db, s.id)).toBeGreaterThanOrEqual(3);
      expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, s.id))).toHaveLength(0);
    });
  });
});
