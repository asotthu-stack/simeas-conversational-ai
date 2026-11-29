import { randomBytes } from "node:crypto";
import type { CustomerMood, Language, ServiceAppointmentView, ServiceCaseKind, ServiceCasePriority, ServiceCaseView, ServiceKind, ServiceOrderView, ServiceRejection, TimeOfDay } from "@simeas/shared";
import { and, eq, gt, lte } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { demoAppointments, demoRoleInstances, demoRoles, demoServiceCases, demoServiceOrders, sessions } from "../db/schema.js";
import {
  type AppointmentView,
  type CalendarRejectionResult,
  commitAppointmentTx,
  getAppointment,
  getSessionT0,
  rescheduleAppointment as rescheduleCalendarAppointment,
} from "./calendar.js";
import { civilDateInBudapest, type CivilDate, formatCivilDate, nightsBetween, nthUpcomingBusinessDay, parseCivilDate, slotToUtcRange, t0Offset } from "./demo-dates.js";
import { findSlots as findCalendarSlots, type SlotCandidate } from "./calendar.js";
import { objectLabelText, roleSummaryText } from "./i18n/demo-content.js";
import { weekdayLabel } from "./i18n/dates.js";
import { DEMO_OBJECT_LABEL } from "./i18n/texts.js";
import { markSessionWriteAction } from "./roles.js";
import { SUPPORT_PACKAGES, SUPPORT_RULES } from "./scenario-rules.js";
import { withIdempotency } from "./shop.js";

/**
 * Geschäftslogik der Service-Hotline (Auftrag E8-03 §1-§5, Briefing §1). Baut auf den
 * generischen E8-01-Bausteinen auf (`lib/calendar.ts`, `lib/roles.ts`), ohne sie für den
 * generischen Fall zu verändern - szenariospezifisches Wissen (Pakete, Aufträge, Fälle) bleibt
 * vollständig hier.
 */

function formatMinuteOfDay(minute: number): string {
  const h = Math.floor(minute / 60).toString().padStart(2, "0");
  const m = (minute % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

const TEAM_DISPLAY_NAMES: Record<string, string> = { "team-a": "Team A", "team-b": "Team B" };

function encodeSlotId(resourceKey: string, dayOffset: number, startMinute: number): string {
  return `${resourceKey}:${dayOffset}:${startMinute}`;
}

interface DecodedSlot {
  resourceKey: string;
  dayOffset: number;
  startMinute: number;
}

function decodeSlotId(slotId: string): DecodedSlot | null {
  const parts = slotId.split(":");
  if (parts.length !== 3) return null;
  const [resourceKey, dayOffsetRaw, startMinuteRaw] = parts;
  const dayOffset = Number(dayOffsetRaw);
  const startMinute = Number(startMinuteRaw);
  if (!resourceKey || !Number.isInteger(dayOffset) || !Number.isInteger(startMinute)) return null;
  return { resourceKey, dayOffset, startMinute };
}

function toServiceAppointmentView(appointment: AppointmentView, lang: Language): ServiceAppointmentView {
  const date = civilDateInBudapest(new Date(appointment.start));
  return { id: appointment.id, start: appointment.start, end: appointment.end, weekdayLabel: weekdayLabel(date, lang), status: appointment.status, version: appointment.version };
}

// --- Seed-Materialisierung (Auftrag E8-03 §2) -------------------------------------------------

/**
 * Rollenspezifischer Ausgangsbestand für `support` in `demo_roles.seed`/`demo_role_instances.data`
 * (Auftrag E8-03 §2). Zwei Arten, einen Termin relativ zu T0 zu benennen: `nth_business_day` für
 * "n-ter kommender Werktag" (Leas Umbuchungsziel entsteht erst später über `service_commit_appointment`,
 * ihr AUSGANGSTERMIN ist bereits so ein Fall), `t0_offset` für einen festen Kalendertagabstand
 * (Jonas' `T0-2`, bewusst OHNE Werktagsprüfung - Briefing §1.4 nennt "T0-2 Tagen", kein "letzter
 * Werktag"; ein historischer Termin muss nicht in die aktuellen Geschäftsregeln passen).
 */
interface ServiceOrderAppointmentSeed {
  rule: "nth_business_day" | "t0_offset";
  n?: number;
  dayOffset?: number;
  startMinute: number;
  durationMinutes: number;
  resourceKey: string;
}

interface ServiceOrderSeed {
  orderRef: string;
  serviceKind: ServiceKind;
  objectLabel: string;
  status: "open" | "appointment_confirmed" | "completed";
  appointment?: ServiceOrderAppointmentSeed;
}

export interface ServiceRoleSeedData {
  visibleIds?: string[];
  objectLabel: string;
  orders?: ServiceOrderSeed[];
}

/**
 * Materialisiert die Serviceaufträge einer Rolle für diese Sitzung (Auftrag E8-03 §2), lazy beim
 * ersten Werkzeugaufruf statt schon bei der Rollenwahl - `lib/roles.ts` (E8-01) bleibt dadurch
 * generisch und muss nichts über Serviceaufträge wissen. Idempotent über `onConflictDoNothing`
 * auf `(session_id, order_ref)`: nur wer den Auftrag tatsächlich neu einfügt, legt auch den
 * zugehörigen historischen/bestätigten Termin an (kein doppelter Termin bei einem Wettlauf
 * zweier Werkzeugaufrufe). Setzt bewusst NICHT `markSessionWriteAction` - das Nachladen des
 * Ausgangsbestands ist keine vom Besucher ausgelöste Schreibaktion (Briefing §0.3: die Rolle
 * sperrt erst nach der ERSTEN tatsächlichen Änderung).
 */
export async function ensureServiceOrdersMaterialized(db: Db, sessionId: string, roleId: string): Promise<void> {
  const [instance] = await db
    .select({ data: demoRoleInstances.data })
    .from(demoRoleInstances)
    .where(and(eq(demoRoleInstances.sessionId, sessionId), eq(demoRoleInstances.roleId, roleId)))
    .limit(1);
  const seed = instance?.data as ServiceRoleSeedData | undefined;
  if (!seed?.orders || seed.orders.length === 0) {
    return;
  }
  const t0 = await getSessionT0(db, sessionId);

  for (const orderSeed of seed.orders) {
    await db.transaction(async (tx) => {
      const deleteAfter = await computeServiceDeleteAfter(tx, sessionId);
      const inserted = await tx
        .insert(demoServiceOrders)
        .values({ sessionId, orderRef: orderSeed.orderRef, serviceKind: orderSeed.serviceKind, objectLabel: orderSeed.objectLabel, status: orderSeed.status, version: 1, deleteAfter })
        .onConflictDoNothing({ target: [demoServiceOrders.sessionId, demoServiceOrders.orderRef] })
        .returning({ orderRef: demoServiceOrders.orderRef });
      if (inserted.length === 0 || !orderSeed.appointment) {
        return;
      }
      const appt = orderSeed.appointment;
      const date = appt.rule === "nth_business_day" ? nthUpcomingBusinessDay(t0, appt.n ?? 1) : t0Offset(t0, appt.dayOffset ?? 0);
      const { start, end } = slotToUtcRange(date, appt.startMinute, appt.durationMinutes);
      const [apptRow] = await tx
        .insert(demoAppointments)
        .values({ sessionId, scenario: "support", resourceKey: appt.resourceKey, startsAt: start, endsAt: end, status: "confirmed", caseRef: orderSeed.orderRef, version: 1, deleteAfter })
        .returning();
      await tx
        .update(demoServiceOrders)
        .set({ appointmentId: apptRow.id })
        .where(and(eq(demoServiceOrders.sessionId, sessionId), eq(demoServiceOrders.orderRef, orderSeed.orderRef)));
    });
  }
}

async function toOrderView(db: DbOrTx, row: typeof demoServiceOrders.$inferSelect, lang: Language): Promise<ServiceOrderView> {
  const pkg = SUPPORT_PACKAGES[row.serviceKind as ServiceKind];
  const appointment = row.appointmentId ? await getAppointment(db, row.sessionId, row.appointmentId) : null;
  return {
    orderRef: row.orderRef,
    serviceKind: row.serviceKind as ServiceKind,
    objectLabel: objectLabelText(row.objectLabel, lang),
    status: row.status as ServiceOrderView["status"],
    priceEur: pkg.priceEur,
    durationMinutes: pkg.durationMinutes,
    version: row.version,
    appointment: appointment ? toServiceAppointmentView(appointment, lang) : null,
  };
}

async function toCaseView(db: DbOrTx, row: typeof demoServiceCases.$inferSelect, lang: Language): Promise<ServiceCaseView> {
  const appointment = row.appointmentId ? await getAppointment(db, row.sessionId, row.appointmentId) : null;
  return {
    caseId: row.id,
    kind: row.kind as ServiceCaseKind,
    orderRef: row.orderRef,
    description: row.description,
    eligible: row.eligible,
    reason: row.reason,
    allowedServiceKind: (row.allowedServiceKind as ServiceKind | null) ?? null,
    status: row.status as ServiceCaseView["status"],
    priority: row.priority as ServiceCasePriority,
    version: row.version,
    appointment: appointment ? toServiceAppointmentView(appointment, lang) : null,
  };
}

/**
 * Serverseitige, deterministische Prioritätsregel (Auftrag E8-12 §6, B-07), analog
 * `lib/tech-simulator.ts` (dort aus dem Diagnosecode abgeleitet): `high`, wenn
 * `customerMood:"sehr_veraergert"` ODER bereits ein weiterer Fall derselben Sitzung existiert
 * (schließt eine zweite Reklamation zum selben Auftrag als Sonderfall ein) - ohne
 * `customerMood`-Angabe bleibt `priority:"normal"`, sofern auch keine wiederholte Fallanlage
 * vorliegt (abwärtskompatibel, Auftrag: "ohne Parameter bleibt normal").
 */
async function deriveServiceCasePriority(tx: DbOrTx, sessionId: string, customerMood: CustomerMood | undefined): Promise<ServiceCasePriority> {
  if (customerMood === "sehr_veraergert") {
    return "high";
  }
  const [existing] = await tx.select({ id: demoServiceCases.id }).from(demoServiceCases).where(eq(demoServiceCases.sessionId, sessionId)).limit(1);
  return existing ? "high" : "normal";
}

// =================================================================================================
// Bereinigung (Auftrag E8-10 §2, Befund A-02, analog `lib/hotel.ts`)
// =================================================================================================

const SERVICE_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

async function computeServiceDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + SERVICE_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + SERVICE_DATA_RETENTION_MS);
}

/** Verkürzt `deleteAfter` auf Sitzungsende + 24h, aufgerufen an denselben Stellen wie `tightenHotelDataRetention`. */
export async function tightenServiceDataRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + SERVICE_DATA_RETENTION_MS);
  await db.update(demoServiceOrders).set({ deleteAfter }).where(and(eq(demoServiceOrders.sessionId, sessionId), gt(demoServiceOrders.deleteAfter, deleteAfter)));
  await db.update(demoServiceCases).set({ deleteAfter }).where(and(eq(demoServiceCases.sessionId, sessionId), gt(demoServiceCases.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-10 §2): löscht abgelaufene Serviceaufträge/-fälle, analog `expireHotelData`. */
export async function expireServiceData(db: Db): Promise<number> {
  const now = new Date();
  const orders = await db.delete(demoServiceOrders).where(lte(demoServiceOrders.deleteAfter, now)).returning({ orderRef: demoServiceOrders.orderRef });
  const cases = await db.delete(demoServiceCases).where(lte(demoServiceCases.deleteAfter, now)).returning({ id: demoServiceCases.id });
  return orders.length + cases.length;
}

/**
 * Sofortige Löschung bei Einwilligungswiderruf/manuellem Admin-Löschauftrag (Auftrag E8-10 §2,
 * Befund A-02), unabhängig von `deleteAfter` - aufgerufen aus `lib/retention.ts` `purgeSessionData`.
 */
export async function purgeServiceDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const orders = await db.delete(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId)).returning({ orderRef: demoServiceOrders.orderRef });
  const cases = await db.delete(demoServiceCases).where(eq(demoServiceCases.sessionId, sessionId)).returning({ id: demoServiceCases.id });
  return orders.length + cases.length;
}

// --- service_get_context ----------------------------------------------------------------------

export type ServiceContextResult =
  | { found: true; role: { id: string; displayName: string; summary: string; objectLabel: string }; orders: ServiceOrderView[]; cases: ServiceCaseView[] }
  | { found: false; error: "no_role_selected" };

export async function getServiceContext(db: Db, sessionId: string, lang: Language = "de"): Promise<ServiceContextResult> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId) {
    return { found: false, error: "no_role_selected" };
  }
  await ensureServiceOrdersMaterialized(db, sessionId, session.selectedRoleId);

  const [role] = await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
  if (!role) {
    return { found: false, error: "no_role_selected" };
  }
  const seed = role.seed as ServiceRoleSeedData;
  const orderRows = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
  const caseRows = await db.select().from(demoServiceCases).where(eq(demoServiceCases.sessionId, sessionId));
  const orders = await Promise.all(orderRows.map((row) => toOrderView(db, row, lang)));
  const cases = await Promise.all(caseRows.map((row) => toCaseView(db, row, lang)));

  return {
    found: true,
    role: { id: role.id, displayName: role.displayName, summary: roleSummaryText(role.id, role.summary, lang), objectLabel: objectLabelText(seed.objectLabel, lang) },
    orders,
    cases,
  };
}

// --- service_find_slots ------------------------------------------------------------------------

export interface ServiceSlotView {
  slotId: string;
  date: string;
  weekdayLabel: string;
  startTime: string;
  endTime: string;
  team: string;
}

export type FindServiceSlotsResult =
  | { ok: true; serviceKind: ServiceKind; slots: ServiceSlotView[]; alternatives: ServiceSlotView[] }
  | { ok: false; error: "unknown_order" };

/** Suchfenster nach dem frühesten Tag (Auftrag E8-03 §3): genug Tage, um im nächsten Servicefenster fündig zu werden, ohne die ganze Zukunft zu scannen. */
const SEARCH_WINDOW_DAYS = 21;
/** Standard-Suchspanne ohne `latestDate` (Auftrag E8-04c §2): eine Woche ab `earliestDate`. */
const DEFAULT_SEARCH_SPAN_DAYS = 6;

function toServiceSlotViews(candidates: SlotCandidate[], t0: CivilDate, pkg: { durationMinutes: number }, lang: Language): ServiceSlotView[] {
  return candidates.map((candidate) => {
    const date = t0Offset(t0, candidate.dayOffset);
    return {
      slotId: encodeSlotId(candidate.resourceKey, candidate.dayOffset, candidate.startMinute),
      date: formatCivilDate(date),
      weekdayLabel: weekdayLabel(date, lang),
      startTime: formatMinuteOfDay(candidate.startMinute),
      endTime: formatMinuteOfDay(candidate.startMinute + pkg.durationMinutes),
      team: TEAM_DISPLAY_NAMES[candidate.resourceKey] ?? candidate.resourceKey,
    };
  });
}

export async function findServiceSlots(
  db: Db,
  input: { sessionId: string; serviceKind?: ServiceKind; orderRef?: string; earliestDate?: string; latestDate?: string; timeOfDay?: TimeOfDay },
  lang: Language = "de",
): Promise<FindServiceSlotsResult> {
  let serviceKind = input.serviceKind;
  if (input.orderRef) {
    const [order] = await db
      .select()
      .from(demoServiceOrders)
      .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)))
      .limit(1);
    if (!order) {
      return { ok: false, error: "unknown_order" };
    }
    serviceKind = order.serviceKind as ServiceKind;
  }
  if (!serviceKind) {
    throw new Error("findServiceSlots: serviceKind oder orderRef erforderlich.");
  }

  const pkg = SUPPORT_PACKAGES[serviceKind];
  const t0 = await getSessionT0(db, input.sessionId);
  let fromOffsetDays = 1;
  if (input.earliestDate) {
    const target = parseCivilDate(input.earliestDate);
    fromOffsetDays = Math.max(1, nightsBetween(t0, target));
  }

  // Auftrag E8-04c §2: `latestDate` begrenzt den Suchzeitraum, Standard eine Woche ab
  // `earliestDate`. SEARCH_WINDOW_DAYS bleibt eine harte Obergrenze, damit eine sehr weit
  // entfernte `latestDate` nicht beliebig viele Tage/Blöcke auflöst.
  let toOffsetDays = fromOffsetDays + DEFAULT_SEARCH_SPAN_DAYS;
  if (input.latestDate) {
    const target = parseCivilDate(input.latestDate);
    toOffsetDays = Math.max(fromOffsetDays, nightsBetween(t0, target));
  }
  toOffsetDays = Math.min(toOffsetDays, fromOffsetDays + SEARCH_WINDOW_DAYS);

  const candidates = await findCalendarSlots(db, {
    scenario: "support",
    resourceKeys: pkg.resourceKeys,
    durationMinutes: pkg.durationMinutes,
    fromOffsetDays,
    toOffsetDays,
    sessionId: input.sessionId,
    limit: 3,
    timeOfDay: input.timeOfDay,
  });
  const slots = toServiceSlotViews(candidates, t0, pkg, lang);

  // Auftrag E8-04c §2: ehrliche Antwort statt eines leeren Ergebnisses - wenn eine bestimmte
  // Tageszeit gewünscht war, aber nichts frei ist, darf der Agent die jeweils andere Tageszeit
  // als Ausweich nennen, ohne dass der Besucher glaubt, an dem Tag sei gar nichts frei.
  let alternatives: ServiceSlotView[] = [];
  if (slots.length === 0 && input.timeOfDay) {
    const otherTimeOfDay: TimeOfDay = input.timeOfDay === "morning" ? "afternoon" : "morning";
    const altCandidates = await findCalendarSlots(db, {
      scenario: "support",
      resourceKeys: pkg.resourceKeys,
      durationMinutes: pkg.durationMinutes,
      fromOffsetDays,
      toOffsetDays,
      sessionId: input.sessionId,
      limit: 2,
      timeOfDay: otherTimeOfDay,
    });
    alternatives = toServiceSlotViews(altCandidates, t0, pkg, lang);
  }

  return { ok: true, serviceKind, slots, alternatives };
}

// --- Kennungserzeugung (Auftrag E8-03 §2, analog lib/shop.ts generateOrderId) --------------------

const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomRefSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += REF_ALPHABET[bytes[i] % REF_ALPHABET.length];
  }
  return out;
}

// --- service_commit_appointment -----------------------------------------------------------------

export type CommitServiceResult =
  | { ok: true; kind: "order"; order: ServiceOrderView }
  | { ok: true; kind: "case"; case: ServiceCaseView; freeOfCharge: true }
  | (CalendarRejectionResult & { ok: false })
  | { ok: false; error: "too_late_to_change" | "stale_version" | "not_found" }
  | { ok: false; error: ServiceRejection };

export interface CommitServiceAppointmentInput {
  operationId: string;
  sessionId: string;
  action: "create" | "reschedule";
  slotId: string;
  orderRef?: string;
  expectedVersion?: number;
  serviceKind?: ServiceKind;
  caseId?: string;
  /** Nur für Tests: fester Zeitpunkt für die 24h-Fristprüfung (Standard: echte Uhrzeit), analog `lib/calendar.ts` `RescheduleAppointmentInput.now`. */
  now?: Date;
}

export async function commitServiceAppointment(db: Db, input: CommitServiceAppointmentInput, lang: Language = "de"): Promise<CommitServiceResult> {
  const slot = decodeSlotId(input.slotId);
  if (!slot) {
    return { ok: false, error: "unknown_resource" };
  }
  if (input.caseId) {
    return commitCaseAppointment(db, { operationId: input.operationId, sessionId: input.sessionId, caseId: input.caseId, slot }, lang);
  }
  if (input.action === "reschedule") {
    if (!input.orderRef || input.expectedVersion === undefined) {
      return { ok: false, error: "order_required" };
    }
    return rescheduleServiceOrder(db, { operationId: input.operationId, sessionId: input.sessionId, orderRef: input.orderRef, expectedVersion: input.expectedVersion, slot, now: input.now }, lang);
  }
  return createServiceOrder(db, { operationId: input.operationId, sessionId: input.sessionId, orderRef: input.orderRef, serviceKind: input.serviceKind, slot }, lang);
}

/**
 * `action:"create"` (Auftrag E8-03 §3): bucht ERST den Termin, legt den Auftrag NUR bei Erfolg an
 * (mit `orderRef` für einen bereits vorhandenen `open`-Auftrag, sonst mit frisch erzeugter
 * Kennung) - so bleibt nie ein verwaister Auftrag ohne Termin liegen, wenn der gewünschte Slot
 * inzwischen belegt ist.
 */
async function createServiceOrder(
  db: Db,
  input: { operationId: string; sessionId: string; orderRef?: string; serviceKind?: ServiceKind; slot: DecodedSlot },
  lang: Language,
): Promise<CommitServiceResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "service_order_commit", async (tx) => {
    let serviceKind = input.serviceKind;
    let objectLabel: string | undefined;
    let existingVersion: number | undefined;

    if (input.orderRef) {
      const [existing] = await tx
        .select()
        .from(demoServiceOrders)
        .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)))
        .limit(1);
      if (!existing) {
        return { ok: false, error: "unknown_order" };
      }
      if (existing.status !== "open") {
        return { ok: false, error: "order_not_open" };
      }
      serviceKind = existing.serviceKind as ServiceKind;
      objectLabel = existing.objectLabel;
      existingVersion = existing.version;
    }
    if (!serviceKind) {
      return { ok: false, error: "order_required" };
    }
    const pkg = SUPPORT_PACKAGES[serviceKind];

    const commitResult = await commitAppointmentTx(tx, {
      sessionId: input.sessionId,
      scenario: "support",
      resourceKey: input.slot.resourceKey,
      dayOffset: input.slot.dayOffset,
      startMinute: input.slot.startMinute,
      durationMinutes: pkg.durationMinutes,
      caseRef: input.orderRef,
    });
    if (!commitResult.ok) {
      return commitResult;
    }

    let orderRef = input.orderRef;
    if (orderRef) {
      await tx
        .update(demoServiceOrders)
        .set({
          status: "appointment_confirmed",
          appointmentId: commitResult.appointment.id,
          version: (existingVersion ?? 1) + 1,
          updatedAt: new Date(),
          deleteAfter: await computeServiceDeleteAfter(tx, input.sessionId),
        })
        .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, orderRef)));
    } else {
      if (!objectLabel) {
        const [session] = await tx.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
        const [role] = session?.selectedRoleId ? await tx.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1) : [];
        objectLabel = (role?.seed as ServiceRoleSeedData | undefined)?.objectLabel ?? DEMO_OBJECT_LABEL[lang];
      }
      orderRef = `SV-O${randomRefSuffix(5)}`;
      const inserted = await tx
        .insert(demoServiceOrders)
        .values({
          sessionId: input.sessionId,
          orderRef,
          serviceKind,
          objectLabel,
          status: "appointment_confirmed",
          appointmentId: commitResult.appointment.id,
          version: 1,
          deleteAfter: await computeServiceDeleteAfter(tx, input.sessionId),
        })
        .onConflictDoNothing({ target: [demoServiceOrders.sessionId, demoServiceOrders.orderRef] })
        .returning({ orderRef: demoServiceOrders.orderRef });
      if (inserted.length === 0) {
        throw new Error("createServiceOrder: Auftragskennung kollidiert, erneuter Versuch nötig.");
      }
      await tx.update(demoAppointments).set({ caseRef: orderRef }).where(eq(demoAppointments.id, commitResult.appointment.id));
    }

    const [orderRow] = await tx
      .select()
      .from(demoServiceOrders)
      .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, orderRef)))
      .limit(1);
    return { ok: true, kind: "order", order: await toOrderView(tx, orderRow!, lang) };
  });
}

/**
 * `action:"reschedule"` (Auftrag E8-03 §3): 24h-Frist über `minNoticeMinutes` an
 * `lib/calendar.ts` `rescheduleAppointment` delegiert. Zu spät -> Termin bleibt unverändert
 * bestehen, der Auftrag wechselt nach `manual_review` (Briefing §1.2: "der bestehende Termin
 * bleibt bestehen").
 */
async function rescheduleServiceOrder(
  db: Db,
  input: { operationId: string; sessionId: string; orderRef: string; expectedVersion: number; slot: DecodedSlot; now?: Date },
  lang: Language,
): Promise<CommitServiceResult> {
  const [order] = await db
    .select()
    .from(demoServiceOrders)
    .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)))
    .limit(1);
  if (!order) {
    return { ok: false, error: "unknown_order" };
  }
  if (!order.appointmentId) {
    return { ok: false, error: "order_not_open" };
  }
  const pkg = SUPPORT_PACKAGES[order.serviceKind as ServiceKind];

  const result = await rescheduleCalendarAppointment(db, {
    operationId: input.operationId,
    sessionId: input.sessionId,
    appointmentId: order.appointmentId,
    expectedVersion: input.expectedVersion,
    scenario: "support",
    resourceKey: input.slot.resourceKey,
    dayOffset: input.slot.dayOffset,
    startMinute: input.slot.startMinute,
    durationMinutes: pkg.durationMinutes,
    minNoticeMinutes: SUPPORT_RULES.RESCHEDULE_MIN_NOTICE_HOURS * 60,
    now: input.now,
  });

  if (result.ok) {
    await db
      .update(demoServiceOrders)
      .set({ status: "appointment_confirmed", version: order.version + 1, updatedAt: new Date() })
      .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)));
  } else if (result.error === "too_late_to_change") {
    await db
      .update(demoServiceOrders)
      .set({ status: "manual_review", version: order.version + 1, updatedAt: new Date() })
      .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)));
    return result;
  } else {
    return result;
  }

  const [orderRow] = await db
    .select()
    .from(demoServiceOrders)
    .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)))
    .limit(1);
  return { ok: true, kind: "order", order: await toOrderView(db, orderRow!, lang) };
}

/** Bucht den kostenlosen Nachbesserungstermin eines berechtigten Falls (Auftrag E8-03 §5). */
async function commitCaseAppointment(
  db: Db,
  input: { operationId: string; sessionId: string; caseId: string; slot: DecodedSlot },
  lang: Language,
): Promise<CommitServiceResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "service_case_commit", async (tx) => {
    const [caseRow] = await tx
      .select()
      .from(demoServiceCases)
      .where(and(eq(demoServiceCases.id, input.caseId), eq(demoServiceCases.sessionId, input.sessionId)))
      .limit(1);
    if (!caseRow) {
      return { ok: false, error: "unknown_case" };
    }
    if (!caseRow.eligible || !caseRow.allowedServiceKind) {
      return { ok: false, error: "not_eligible" };
    }
    if (caseRow.appointmentId) {
      return { ok: false, error: "already_scheduled" };
    }
    const pkg = SUPPORT_PACKAGES[caseRow.allowedServiceKind as ServiceKind];

    const commitResult = await commitAppointmentTx(tx, {
      sessionId: input.sessionId,
      scenario: "support",
      resourceKey: input.slot.resourceKey,
      dayOffset: input.slot.dayOffset,
      startMinute: input.slot.startMinute,
      durationMinutes: pkg.durationMinutes,
      caseRef: caseRow.id,
    });
    if (!commitResult.ok) {
      return commitResult;
    }
    await tx
      .update(demoServiceCases)
      .set({ appointmentId: commitResult.appointment.id, status: "scheduled", version: caseRow.version + 1, updatedAt: new Date() })
      .where(eq(demoServiceCases.id, caseRow.id));
    const [updated] = await tx.select().from(demoServiceCases).where(eq(demoServiceCases.id, caseRow.id)).limit(1);
    return { ok: true, kind: "case", case: await toCaseView(tx, updated!, lang), freeOfCharge: true };
  });
}

// --- service_open_case --------------------------------------------------------------------------

export interface OpenServiceCaseInput {
  operationId: string;
  sessionId: string;
  kind: ServiceCaseKind;
  orderRef?: string;
  description: string;
  /** Auftrag E8-12 §6 (B-07): optional, abwärtskompatibel. */
  customerMood?: CustomerMood;
}

export type OpenServiceCaseResult =
  | { ok: true; eligible: boolean; reason: string; caseId: string; allowedServiceKind?: ServiceKind; priority: ServiceCasePriority; order?: { orderRef: string; status: string } }
  | { ok: false; error: ServiceRejection };

/**
 * Prüft Anspruch (erledigter Auftrag, ≤7 Kalendertage seit dem Einsatz, noch keine
 * Nachbesserung) und legt den Fall in jedem Fall an (Briefing §1.5: "keine vorschnelle
 * Ablehnung") - außerhalb der Regel mit `eligible:false`/`status:"manual_review"` statt eines
 * technischen Fehlers. `kind:"callback"` ist immer zulässig (Rückrufanfrage, Briefing §1.2).
 */
export async function openServiceCase(db: Db, input: OpenServiceCaseInput): Promise<OpenServiceCaseResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "service_case_open", async (tx) => {
    let order: typeof demoServiceOrders.$inferSelect | undefined;
    if (input.orderRef) {
      const [row] = await tx
        .select()
        .from(demoServiceOrders)
        .where(and(eq(demoServiceOrders.sessionId, input.sessionId), eq(demoServiceOrders.orderRef, input.orderRef)))
        .limit(1);
      if (!row) {
        return { ok: false, error: "unknown_order" };
      }
      order = row;
    }

    if (input.kind === "complaint") {
      if (!order) {
        return { ok: false, error: "order_required" };
      }
      let eligible = true;
      let reason = "within_remediation_window";
      if (order.status !== "completed") {
        eligible = false;
        reason = "order_not_completed";
      } else if (order.appointmentId) {
        const appointment = await getAppointment(tx, input.sessionId, order.appointmentId);
        if (!appointment) {
          eligible = false;
          reason = "no_service_record";
        } else {
          const occurred = civilDateInBudapest(new Date(appointment.start));
          const t0 = await getSessionT0(tx, input.sessionId);
          const daysSince = nightsBetween(occurred, t0);
          if (daysSince < 0 || daysSince > SUPPORT_RULES.REMEDIATION_WINDOW_DAYS) {
            eligible = false;
            reason = "window_expired";
          }
        }
      } else {
        eligible = false;
        reason = "no_service_record";
      }
      if (eligible) {
        const [existingCase] = await tx
          .select({ id: demoServiceCases.id })
          .from(demoServiceCases)
          .where(
            and(
              eq(demoServiceCases.sessionId, input.sessionId),
              eq(demoServiceCases.orderRef, input.orderRef as string),
              eq(demoServiceCases.kind, "complaint"),
              eq(demoServiceCases.eligible, true),
            ),
          )
          .limit(1);
        if (existingCase) {
          eligible = false;
          reason = "already_remediated";
        }
      }

      const priority = await deriveServiceCasePriority(tx, input.sessionId, input.customerMood);
      const caseId = `SV-F${randomRefSuffix(6)}`;
      await tx.insert(demoServiceCases).values({
        id: caseId,
        sessionId: input.sessionId,
        kind: "complaint",
        orderRef: order.orderRef,
        description: input.description,
        eligible,
        reason,
        allowedServiceKind: eligible ? order.serviceKind : null,
        status: eligible ? "open" : "manual_review",
        priority,
        deleteAfter: await computeServiceDeleteAfter(tx, input.sessionId),
      });
      await markSessionWriteAction(tx, input.sessionId);
      return {
        ok: true,
        eligible,
        reason,
        caseId,
        allowedServiceKind: eligible ? (order.serviceKind as ServiceKind) : undefined,
        priority,
        order: { orderRef: order.orderRef, status: order.status },
      };
    }

    const priority = await deriveServiceCasePriority(tx, input.sessionId, input.customerMood);
    const caseId = `SV-F${randomRefSuffix(6)}`;
    await tx.insert(demoServiceCases).values({
      id: caseId,
      sessionId: input.sessionId,
      kind: "callback",
      orderRef: input.orderRef ?? null,
      description: input.description,
      eligible: true,
      reason: "callback_requested",
      status: "open",
      priority,
      deleteAfter: await computeServiceDeleteAfter(tx, input.sessionId),
    });
    await markSessionWriteAction(tx, input.sessionId);
    return { ok: true, eligible: true, reason: "callback_requested", caseId, priority, order: order ? { orderRef: order.orderRef, status: order.status } : undefined };
  });
}

export { toOrderView, toCaseView };
