import type { ScenarioId } from "@simeas/shared";
import { and, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { demoAppointments, demoCalendarBlocks, demoCalendarResources, sessions } from "../db/schema.js";
import { type CivilDate, formatCivilDate, parseCivilDate, slotToUtcRange, t0Offset, weekdayOf } from "./demo-dates.js";
import { markSessionWriteAction } from "./roles.js";
import { withIdempotency } from "./shop.js";

/**
 * Slot-Kalender nach ADR-004 (Auftrag E8-01 §4): geteilte, unveränderliche Ressourcen/
 * Belegungen (`demo_calendar_resources`/`demo_calendar_blocks`) plus sitzungsisolierte
 * Termine (`demo_appointments`). Eine Konfliktprüfung berücksichtigt für eine Sitzung IMMER
 * deren eigene Termine plus die geteilten Blöcke - niemals die Termine einer fremden Sitzung
 * (Briefing §4.3: "Nur Freigaben/Änderungen innerhalb derselben Sitzung wirken auf deren
 * Kalender" - jede Demo-Sitzung sieht ihre eigene, isolierte Kapazität, kein Wettlauf
 * zwischen zwei gleichzeitigen Besuchern um dieselbe Demo-Ressource).
 */

type ResourceRow = typeof demoCalendarResources.$inferSelect;
type AppointmentRow = typeof demoAppointments.$inferSelect;

export interface AppointmentView {
  id: string;
  scenario: ScenarioId;
  resourceKey: string;
  start: string;
  end: string;
  status: "confirmed" | "rescheduled" | "cancelled";
  caseRef: string | null;
  version: number;
}

function toAppointmentView(row: AppointmentRow): AppointmentView {
  return {
    id: row.id,
    scenario: row.scenario as ScenarioId,
    resourceKey: row.resourceKey,
    start: row.startsAt.toISOString(),
    end: row.endsAt.toISOString(),
    status: row.status as AppointmentView["status"],
    caseRef: row.caseRef,
    version: row.version,
  };
}

/** Exportiert für `lib/service.ts` (Auftrag E8-03): T0-Übersetzung der Seeds/Regelprüfungen braucht denselben Lookup. */
export async function getSessionT0(db: DbOrTx, sessionId: string): Promise<CivilDate> {
  const [row] = await db.select({ t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!row?.t0Date) {
    throw new Error(`calendar: Sitzung ${sessionId} hat kein t0_date gesetzt.`);
  }
  return parseCivilDate(row.t0Date);
}

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function businessWindowFor(resource: ResourceRow, date: CivilDate): { start: number; end: number } | null {
  const weekday = weekdayOf(date);
  const entry = resource.businessHours[String(weekday)];
  if (!entry) {
    return null;
  }
  const [startHour, startMinute] = entry.start.split(":").map(Number);
  const [endHour, endMinute] = entry.end.split(":").map(Number);
  return { start: startHour * 60 + startMinute, end: endHour * 60 + endMinute };
}

async function lockResourceRow(tx: DbOrTx, scenario: string, resourceKey: string): Promise<ResourceRow | undefined> {
  await tx.execute(
    sql`select ${demoCalendarResources.scenario} from ${demoCalendarResources} where ${demoCalendarResources.scenario} = ${scenario} and ${demoCalendarResources.resourceKey} = ${resourceKey} for update`,
  );
  const [row] = await tx.select().from(demoCalendarResources).where(and(eq(demoCalendarResources.scenario, scenario), eq(demoCalendarResources.resourceKey, resourceKey))).limit(1);
  return row;
}

/** Absolute (UTC) Intervalle der geteilten Seed-Blöcke einer Ressource, relativ zu T0 aufgelöst. */
async function resolvedBlocksFor(tx: DbOrTx, scenario: string, resourceKey: string, t0: CivilDate): Promise<Array<{ start: Date; end: Date }>> {
  const blocks = await tx.select().from(demoCalendarBlocks).where(and(eq(demoCalendarBlocks.scenario, scenario), eq(demoCalendarBlocks.resourceKey, resourceKey)));
  return blocks.map((block) => {
    const date = t0Offset(t0, block.dayOffset);
    return { start: slotToUtcRange(date, block.startMinute, block.endMinute - block.startMinute).start, end: slotToUtcRange(date, block.startMinute, block.endMinute - block.startMinute).end };
  });
}

/** Eigene (nicht stornierte) Termine der Sitzung für eine Ressource, optional eine Kennung ausgenommen (Umbuchung). */
async function ownAppointmentsFor(tx: DbOrTx, sessionId: string, scenario: string, resourceKey: string, excludeAppointmentId?: string): Promise<AppointmentRow[]> {
  const conditions = [
    eq(demoAppointments.sessionId, sessionId),
    eq(demoAppointments.scenario, scenario),
    eq(demoAppointments.resourceKey, resourceKey),
    inArray(demoAppointments.status, ["confirmed", "rescheduled"]),
  ];
  if (excludeAppointmentId) {
    conditions.push(ne(demoAppointments.id, excludeAppointmentId));
  }
  return tx.select().from(demoAppointments).where(and(...conditions));
}

async function hasConflict(
  tx: DbOrTx,
  params: { scenario: string; resourceKey: string; sessionId: string; t0: CivilDate; start: Date; end: Date; excludeAppointmentId?: string },
): Promise<boolean> {
  const blocks = await resolvedBlocksFor(tx, params.scenario, params.resourceKey, params.t0);
  if (blocks.some((block) => overlaps(params.start, params.end, block.start, block.end))) {
    return true;
  }
  const own = await ownAppointmentsFor(tx, params.sessionId, params.scenario, params.resourceKey, params.excludeAppointmentId);
  return own.some((appt) => overlaps(params.start, params.end, appt.startsAt, appt.endsAt));
}

export type TimeOfDay = "morning" | "afternoon";

export interface FindSlotsInput {
  scenario: ScenarioId;
  /** Kandidatenressourcen in Prioritätsreihenfolge (z. B. Team A vor Team B). */
  resourceKeys: string[];
  durationMinutes: number;
  fromOffsetDays: number;
  toOffsetDays: number;
  sessionId: string;
  limit?: number;
  /** Nur Slots dieser Tageszeit vorschlagen (Beginn vor/ab 12:00 lokal, Auftrag E8-04c §2). Ohne Angabe: beide. */
  timeOfDay?: TimeOfDay;
}

export interface SlotCandidate {
  resourceKey: string;
  dayOffset: number;
  startMinute: number;
  start: string;
  end: string;
}

const DEFAULT_SLOT_LIMIT = 3;
const AFTERNOON_START_MINUTE = 12 * 60;

function timeOfDayOf(startMinute: number): TimeOfDay {
  return startMinute >= AFTERNOON_START_MINUTE ? "afternoon" : "morning";
}

/**
 * Höchstens `limit` (Standard 3) freie Vorschläge, vollständig innerhalb der Betriebszeiten,
 * geteilte Blöcke UND eigene Sitzungstermine berücksichtigt - fremde Sitzungen unsichtbar
 * (Auftrag E8-01 §4). Gestreut statt gebündelt (Auftrag E8-04c §2, PM-Befund: drei benachbarte
 * Halbstunden konnten einen Nachmittagswunsch nie erfüllen): höchstens ein Vorschlag je (Tag,
 * Tageszeit)-Kombination. Reihenfolge: Tag, dann Tageszeit (Vormittag vor Nachmittag), dann die
 * übergebene Ressourcenreihenfolge, dann Uhrzeit - die erste noch unbesetzte (Tag,
 * Tageszeit)-Kombination gewinnt. `timeOfDay` schränkt auf eine Tageszeit ein (dann bleibt
 * "höchstens einer je Tag").
 */
export async function findSlots(db: Db, input: FindSlotsInput): Promise<SlotCandidate[]> {
  const limit = input.limit ?? DEFAULT_SLOT_LIMIT;
  const t0 = await getSessionT0(db, input.sessionId);

  const resources = await db
    .select()
    .from(demoCalendarResources)
    .where(and(eq(demoCalendarResources.scenario, input.scenario), inArray(demoCalendarResources.resourceKey, input.resourceKeys)));
  const byKey = new Map(resources.map((row) => [row.resourceKey, row]));

  const candidates: SlotCandidate[] = [];
  for (let dayOffset = input.fromOffsetDays; dayOffset <= input.toOffsetDays && candidates.length < limit; dayOffset++) {
    const date = t0Offset(t0, dayOffset);
    const claimedBuckets = new Set<TimeOfDay>();

    for (const resourceKey of input.resourceKeys) {
      if (candidates.length >= limit) break;
      const resource = byKey.get(resourceKey);
      if (!resource) continue;
      const window = businessWindowFor(resource, date);
      if (!window) continue;

      const blocks = await resolvedBlocksFor(db, input.scenario, resourceKey, t0);
      const own = await ownAppointmentsFor(db, input.sessionId, input.scenario, resourceKey);
      const busy = [...blocks, ...own.map((row) => ({ start: row.startsAt, end: row.endsAt }))];

      for (let startMinute = window.start; startMinute + input.durationMinutes <= window.end; startMinute += resource.slotMinutes) {
        if (candidates.length >= limit) break;
        const bucket = timeOfDayOf(startMinute);
        if (input.timeOfDay && bucket !== input.timeOfDay) continue;
        if (claimedBuckets.has(bucket)) continue;
        const { start, end } = slotToUtcRange(date, startMinute, input.durationMinutes);
        if (busy.some((b) => overlaps(start, end, b.start, b.end))) {
          continue;
        }
        candidates.push({ resourceKey, dayOffset, startMinute, start: start.toISOString(), end: end.toISOString() });
        claimedBuckets.add(bucket);
      }
    }
  }
  return candidates;
}

export interface SlotAvailableInput {
  scenario: ScenarioId;
  resourceKey: string;
  sessionId: string;
  dayOffset: number;
  startMinute: number;
  durationMinutes: number;
}

/**
 * Prüft genau einen bekannten Slot statt Vorschläge zu sammeln - anders als `findSlots` (seit
 * Auftrag E8-04c §2 auf höchstens einen Vorschlag je (Tag, Tageszeit) gestreut) nicht geeignet,
 * um "ist ein bestimmter Slot frei" zu beantworten, wenn ein früherer Slot derselben Tageszeit
 * denselben Tag bereits belegt.
 */
export async function isSlotAvailable(db: Db, input: SlotAvailableInput): Promise<boolean> {
  const t0 = await getSessionT0(db, input.sessionId);
  const date = t0Offset(t0, input.dayOffset);
  const [resource] = await db
    .select()
    .from(demoCalendarResources)
    .where(and(eq(demoCalendarResources.scenario, input.scenario), eq(demoCalendarResources.resourceKey, input.resourceKey)))
    .limit(1);
  if (!resource) return false;
  const window = businessWindowFor(resource, date);
  if (!window || input.startMinute < window.start || input.startMinute + input.durationMinutes > window.end) return false;

  const blocks = await resolvedBlocksFor(db, input.scenario, input.resourceKey, t0);
  const own = await ownAppointmentsFor(db, input.sessionId, input.scenario, input.resourceKey);
  const busy = [...blocks, ...own.map((row) => ({ start: row.startsAt, end: row.endsAt }))];
  const { start, end } = slotToUtcRange(date, input.startMinute, input.durationMinutes);
  return !busy.some((b) => overlaps(start, end, b.start, b.end));
}

// =================================================================================================
// Bereinigung (Auftrag E8-10 §2, Befund A-02, analog `lib/hotel.ts` `computeHotelDeleteAfter`/
// `tightenHotelDataRetention`/`expireHotelData`): `demo_appointments` ist geteilte Infrastruktur
// für `support` UND `techsupport` (Auftrag E8-01 §4) - die Bereinigung lebt deshalb hier statt in
// `lib/service.ts`/`lib/tech-simulator.ts`.
// =================================================================================================

const CALENDAR_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

async function computeCalendarDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + CALENDAR_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + CALENDAR_DATA_RETENTION_MS);
}

/** Verkürzt `deleteAfter` auf Sitzungsende + 24h, aufgerufen an denselben Stellen wie `tightenHotelDataRetention`. */
export async function tightenCalendarRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + CALENDAR_DATA_RETENTION_MS);
  await db.update(demoAppointments).set({ deleteAfter }).where(and(eq(demoAppointments.sessionId, sessionId), gt(demoAppointments.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-10 §2): löscht abgelaufene Termine, analog `expireHotelData`. */
export async function expireCalendarData(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(demoAppointments).where(lte(demoAppointments.deleteAfter, now)).returning({ id: demoAppointments.id });
  return deleted.length;
}

/**
 * Sofortige Löschung bei Einwilligungswiderruf/manuellem Admin-Löschauftrag (Auftrag E8-10 §2,
 * Befund A-02), unabhängig von `deleteAfter` - aufgerufen aus `lib/retention.ts` `purgeSessionData`.
 */
export async function purgeCalendarDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const deleted = await db.delete(demoAppointments).where(eq(demoAppointments.sessionId, sessionId)).returning({ id: demoAppointments.id });
  return deleted.length;
}

export type CalendarRejectionResult = { ok: false; error: "slot_taken" | "outside_hours" | "unknown_resource" };

export interface CommitAppointmentInput {
  operationId: string;
  sessionId: string;
  scenario: ScenarioId;
  resourceKey: string;
  dayOffset: number;
  startMinute: number;
  durationMinutes: number;
  caseRef?: string;
}

export type CommitAppointmentResult = { ok: true; appointment: AppointmentView } | CalendarRejectionResult;

/**
 * Transaktionsinterner Kern von `commitAppointment` (Auftrag E8-03 §3): ohne eigene
 * `withIdempotency`/Transaktion, damit ein Aufrufer, der atomar eine weitere Zeile in derselben
 * Transaktion anlegen muss (z. B. `lib/service.ts` `commitServiceOrder`: neuer Serviceauftrag +
 * Termin in einem Schritt), diese Logik ohne verschachtelte Idempotenz wiederverwenden kann.
 * `commitAppointment` unten bleibt der öffentliche, eigenständig transaktionale Normalfall.
 */
export async function commitAppointmentTx(tx: DbOrTx, input: Omit<CommitAppointmentInput, "operationId">): Promise<CommitAppointmentResult> {
  const resource = await lockResourceRow(tx, input.scenario, input.resourceKey);
  if (!resource) {
    return { ok: false, error: "unknown_resource" };
  }
  const t0 = await getSessionT0(tx, input.sessionId);
  const date = t0Offset(t0, input.dayOffset);
  const window = businessWindowFor(resource, date);
  if (!window || input.startMinute < window.start || input.startMinute + input.durationMinutes > window.end) {
    return { ok: false, error: "outside_hours" };
  }
  const { start, end } = slotToUtcRange(date, input.startMinute, input.durationMinutes);
  if (await hasConflict(tx, { scenario: input.scenario, resourceKey: input.resourceKey, sessionId: input.sessionId, t0, start, end })) {
    return { ok: false, error: "slot_taken" };
  }

  const [row] = await tx
    .insert(demoAppointments)
    .values({
      sessionId: input.sessionId,
      scenario: input.scenario,
      resourceKey: input.resourceKey,
      startsAt: start,
      endsAt: end,
      status: "confirmed",
      caseRef: input.caseRef ?? null,
      version: 1,
      deleteAfter: await computeCalendarDeleteAfter(tx, input.sessionId),
    })
    .returning();
  await markSessionWriteAction(tx, input.sessionId);
  return { ok: true, appointment: toAppointmentView(row) };
}

/**
 * Bucht atomar einen Termin (Auftrag E8-01 §4): Konfliktprüfung unter `SELECT ... FOR UPDATE`
 * auf der Ressourcenzeile, Idempotenz über `demo_operations` (wie beim Shop), sperrt danach die
 * Rollenwahl der Sitzung (erste Schreibaktion, Auftrag E8-01 §2).
 */
export async function commitAppointment(db: Db, input: CommitAppointmentInput): Promise<CommitAppointmentResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "calendar_commit", (tx) => commitAppointmentTx(tx, input));
}

export interface RescheduleAppointmentInput {
  operationId: string;
  sessionId: string;
  appointmentId: string;
  expectedVersion: number;
  scenario: ScenarioId;
  resourceKey: string;
  dayOffset: number;
  startMinute: number;
  durationMinutes: number;
  /** Scenario-spezifische Änderungsfrist in Minuten vor Terminbeginn (Standard: keine Grenze - kommt mit den Szenarien, Briefing §1.2: 24h). */
  minNoticeMinutes?: number;
  now?: Date;
}

export type RescheduleAppointmentResult = { ok: true; appointment: AppointmentView } | CalendarRejectionResult | { ok: false; error: "too_late_to_change" | "stale_version" | "not_found" };

/**
 * Bucht atomar um (Auftrag E8-01 §4): der alte Slot wird erst nach erfolgreicher Neubuchung
 * freigegeben - hier durch ein einzelnes atomares Update DERSELBEN Zeile innerhalb einer
 * Transaktion erreicht (jeder fehlgeschlagene Zweig gibt vor dem Update zurück, die
 * Transaktion rollt dann vollständig zurück, die alte Zeile bleibt unverändert bestehen).
 */
export async function rescheduleAppointment(db: Db, input: RescheduleAppointmentInput): Promise<RescheduleAppointmentResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "calendar_reschedule", async (tx) => {
    const resource = await lockResourceRow(tx, input.scenario, input.resourceKey);
    if (!resource) {
      return { ok: false, error: "unknown_resource" };
    }
    await tx.execute(sql`select ${demoAppointments.id} from ${demoAppointments} where ${demoAppointments.id} = ${input.appointmentId} for update`);
    const [existing] = await tx.select().from(demoAppointments).where(eq(demoAppointments.id, input.appointmentId)).limit(1);
    if (!existing || existing.sessionId !== input.sessionId || existing.status === "cancelled") {
      return { ok: false, error: "not_found" };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }
    const now = input.now ?? new Date();
    if (input.minNoticeMinutes && existing.startsAt.getTime() - now.getTime() < input.minNoticeMinutes * 60_000) {
      return { ok: false, error: "too_late_to_change" };
    }

    const t0 = await getSessionT0(tx, input.sessionId);
    const date = t0Offset(t0, input.dayOffset);
    const window = businessWindowFor(resource, date);
    if (!window || input.startMinute < window.start || input.startMinute + input.durationMinutes > window.end) {
      return { ok: false, error: "outside_hours" };
    }
    const { start, end } = slotToUtcRange(date, input.startMinute, input.durationMinutes);
    if (await hasConflict(tx, { scenario: input.scenario, resourceKey: input.resourceKey, sessionId: input.sessionId, t0, start, end, excludeAppointmentId: input.appointmentId })) {
      return { ok: false, error: "slot_taken" };
    }

    const [row] = await tx
      .update(demoAppointments)
      .set({
        resourceKey: input.resourceKey,
        startsAt: start,
        endsAt: end,
        status: "rescheduled",
        version: existing.version + 1,
        updatedAt: now,
        deleteAfter: await computeCalendarDeleteAfter(tx, input.sessionId),
      })
      .where(eq(demoAppointments.id, input.appointmentId))
      .returning();
    await markSessionWriteAction(tx, input.sessionId);
    return { ok: true, appointment: toAppointmentView(row) };
  });
}

export interface CancelAppointmentInput {
  operationId: string;
  sessionId: string;
  appointmentId: string;
  expectedVersion: number;
  minNoticeMinutes?: number;
  now?: Date;
}

export type CancelAppointmentResult = { ok: true; appointment: AppointmentView } | { ok: false; error: "too_late_to_change" | "stale_version" | "not_found" };

export async function cancelAppointment(db: Db, input: CancelAppointmentInput): Promise<CancelAppointmentResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "calendar_cancel", async (tx) => {
    await tx.execute(sql`select ${demoAppointments.id} from ${demoAppointments} where ${demoAppointments.id} = ${input.appointmentId} for update`);
    const [existing] = await tx.select().from(demoAppointments).where(eq(demoAppointments.id, input.appointmentId)).limit(1);
    if (!existing || existing.sessionId !== input.sessionId || existing.status === "cancelled") {
      return { ok: false, error: "not_found" };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }
    const now = input.now ?? new Date();
    if (input.minNoticeMinutes && existing.startsAt.getTime() - now.getTime() < input.minNoticeMinutes * 60_000) {
      return { ok: false, error: "too_late_to_change" };
    }
    const [row] = await tx
      .update(demoAppointments)
      .set({ status: "cancelled", version: existing.version + 1, updatedAt: now })
      .where(eq(demoAppointments.id, input.appointmentId))
      .returning();
    await markSessionWriteAction(tx, input.sessionId);
    return { ok: true, appointment: toAppointmentView(row) };
  });
}

export async function getAppointment(db: DbOrTx, sessionId: string, appointmentId: string): Promise<AppointmentView | null> {
  const [row] = await db.select().from(demoAppointments).where(and(eq(demoAppointments.id, appointmentId), eq(demoAppointments.sessionId, sessionId))).limit(1);
  return row ? toAppointmentView(row) : null;
}

export { formatCivilDate };
