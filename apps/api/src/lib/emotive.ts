import { randomBytes, randomInt } from "node:crypto";
import type {
  EmotiveAppointmentView,
  EmotiveCaseKind,
  EmotiveCaseView,
  EmotiveFeedbackRequest,
  EmotiveFeedbackView,
  EmotiveHandoffView,
  EmotiveRejection,
  EmotiveSlotView,
  Language,
} from "@simeas/shared";
import { and, asc, eq, gt, gte, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import {
  demoEmotiveAppointments,
  demoEmotiveCases,
  demoEmotiveFeedback,
  demoEmotiveHandoffs,
  demoEmotiveOffers,
  demoEmotivePatients,
  demoEmotiveSlots,
  demoRoleInstances,
  demoRoles,
  sessions,
} from "../db/schema.js";
import {
  buildEmotiveSlots,
  EMOTIVE_CANCELLED_APPOINTMENT,
  EMOTIVE_PATIENT_DEMO_ID,
  EMOTIVE_PATIENT_DISPLAY_NAME,
  emotiveCancelledAppointmentStart,
  type EmotiveRoleSeedData,
} from "../seed-data/emotive.js";
import { civilTimeInBudapest, formatCivilDate, parseCivilDate } from "./demo-dates.js";
import { emotiveRolePlayHintText, roleDisplayNameText, roleSummaryText } from "./i18n/demo-content.js";
import {
  DEMO_CONFIRMATION_LABEL,
  EMOTIVE_HANDOFF_MESSAGE,
  EMOTIVE_NEXT_STEPS,
  EMOTIVE_OUTBOX_HANDOFF_DETAIL,
  emotiveAppointmentLabel,
  emotiveOutboxAppointmentDetail,
  emotiveOutboxCaseDetail,
} from "./i18n/texts.js";
import { markSessionWriteAction } from "./roles.js";
import { EMOTIVE_RULES } from "./scenario-rules.js";
import { spokenDateTimeLabel } from "./i18n/dates.js";
import { withIdempotency } from "./shop.js";

/**
 * Reine Fachlogik des Patientenservice "SIMEAS DemoCare" (Auftrag E15-01 §2, Szenario
 * `emotive`) - ohne HTTP, nach dem Muster von `lib/hotel.ts`. Aufgerufen von den internen
 * Rückrufen (`routes/internal.ts` `/api/internal/emotive/*`, die n8n nach der HMAC-Prüfung
 * ansteuert) und von `routes/emotive-session.ts`.
 *
 * Fachgrenze: Es werden keine Gesundheitsangaben gespeichert oder erfragt. Termine heißen
 * "Kontrolltermin"/"Routinetermin"/"Vorsorgetermin" (ohne Fachrichtung/Anlass; gespeichert als
 * Schlüssel `checkup`/`routine`/`screening`, übersetzt beim Lesen - Auftrag E15-09a §2), freier Text
 * existiert nur als sachliche Kurzzusammenfassung mit harter Obergrenze
 * (`EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS`, nie gekürzt - nur abgelehnt).
 *
 * Fehlercodes (exakte Zeichenketten): `offer_expired`, `slot_taken`, `stale_version`,
 * `already_booked`, `invalid_kind`, `summary_too_long`, `not_found`; dazu `no_role_selected`
 * für Sitzungen ohne gewählte Startkarte.
 */

const CASE_KINDS: readonly EmotiveCaseKind[] = ["waitlist", "callback", "other"];
const EMOTIVE_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

// =================================================================================================
// Aufbewahrung / Löschkette (Muster `lib/hotel.ts`)
// =================================================================================================

async function computeEmotiveDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + EMOTIVE_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + EMOTIVE_DATA_RETENTION_MS);
}

const EMOTIVE_TABLES = [demoEmotivePatients, demoEmotiveAppointments, demoEmotiveSlots, demoEmotiveOffers, demoEmotiveCases, demoEmotiveHandoffs, demoEmotiveFeedback] as const;

/** Verkürzt `delete_after` auf Sitzungsende + 24h (nur Verkürzung, nie Verlängerung). */
export async function tightenEmotiveDataRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + EMOTIVE_DATA_RETENTION_MS);
  for (const table of EMOTIVE_TABLES) {
    await db.update(table).set({ deleteAfter }).where(and(eq(table.sessionId, sessionId), gt(table.deleteAfter, deleteAfter)));
  }
}

/** Fristenlauf: löscht abgelaufene Emotive-Daten aller sieben Tabellen. */
export async function expireEmotiveData(db: Db): Promise<number> {
  const now = new Date();
  let total = 0;
  for (const table of EMOTIVE_TABLES) {
    const deleted = await db.delete(table).where(lte(table.deleteAfter, now)).returning({ id: table.id });
    total += deleted.length;
  }
  return total;
}

/** Sofortige Löschung (Einwilligungswiderruf/Admin-Löschauftrag/Rollenwechsel), unabhängig von `delete_after`. */
export async function purgeEmotiveDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  let total = 0;
  for (const table of EMOTIVE_TABLES) {
    const deleted = await db.delete(table).where(eq(table.sessionId, sessionId)).returning({ id: table.id });
    total += deleted.length;
  }
  return total;
}

// =================================================================================================
// Materialisierung der Seeds (lazy, je Sitzung)
// =================================================================================================

type PatientRow = typeof demoEmotivePatients.$inferSelect;

/**
 * Legt Patientin, abgesagten Originaltermin und Slots der Sitzung an (idempotent über die
 * Unique-Indizes). `rolePlayHint` stammt aus der Rolleninstanz der gewählten Startkarte;
 * `hideHint` (Erkennungstest) setzt `hint_visible_to_agent=false`. Ohne gewählte Rolle: `null`.
 */
export async function ensureEmotiveMaterialized(db: Db, sessionId: string, opts: { hideHint?: boolean } = {}): Promise<PatientRow | null> {
  const [existing] = await db.select().from(demoEmotivePatients).where(eq(demoEmotivePatients.sessionId, sessionId)).limit(1);
  if (existing) {
    return existing;
  }
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId || !session.t0Date) {
    return null;
  }
  const [instance] = await db
    .select({ data: demoRoleInstances.data })
    .from(demoRoleInstances)
    .where(and(eq(demoRoleInstances.sessionId, sessionId), eq(demoRoleInstances.roleId, session.selectedRoleId)))
    .limit(1);
  const seed = instance?.data as Partial<EmotiveRoleSeedData> | undefined;
  const t0 = parseCivilDate(session.t0Date);
  const deleteAfter = await computeEmotiveDeleteAfter(db, sessionId);

  await db.transaction(async (tx) => {
    await tx
      .insert(demoEmotivePatients)
      .values({
        sessionId,
        demoId: EMOTIVE_PATIENT_DEMO_ID,
        displayName: EMOTIVE_PATIENT_DISPLAY_NAME,
        version: 1,
        rolePlayHint: seed?.rolePlayHint ?? null,
        hintVisibleToAgent: !opts.hideHint,
        deleteAfter,
      })
      .onConflictDoNothing({ target: demoEmotivePatients.sessionId });
    await tx
      .insert(demoEmotiveAppointments)
      .values({
        sessionId,
        appointmentId: EMOTIVE_CANCELLED_APPOINTMENT.appointmentId,
        label: EMOTIVE_CANCELLED_APPOINTMENT.label,
        startsAt: emotiveCancelledAppointmentStart(t0),
        durationMinutes: EMOTIVE_RULES.SLOT_MINUTES,
        state: "cancelled",
        version: 1,
        deleteAfter,
      })
      .onConflictDoNothing({ target: [demoEmotiveAppointments.sessionId, demoEmotiveAppointments.appointmentId] });
    await tx
      .insert(demoEmotiveSlots)
      .values(buildEmotiveSlots(t0).map((slot) => ({ sessionId, ...slot, deleteAfter })))
      .onConflictDoNothing({ target: [demoEmotiveSlots.sessionId, demoEmotiveSlots.slotId] });
  });

  const [created] = await db.select().from(demoEmotivePatients).where(eq(demoEmotivePatients.sessionId, sessionId)).limit(1);
  return created ?? null;
}

/**
 * Rollenwahl für `emotive` (Aufruf aus `routes/session-role.ts` nach `selectRoleForSession`):
 * verwirft einen vorherigen (noch ungesperrten) Bestand der Sitzung und materialisiert neu, damit
 * Spielhinweis und `hideHintFromAgent` zur zuletzt gewählten Karte passen.
 */
export async function resetEmotiveForRole(db: Db, sessionId: string, opts: { hideHint?: boolean } = {}): Promise<void> {
  await purgeEmotiveDataForSession(db, sessionId);
  await ensureEmotiveMaterialized(db, sessionId, opts);
}

// =================================================================================================
// Sichten
// =================================================================================================

function toAppointmentView(row: typeof demoEmotiveAppointments.$inferSelect, lang: Language = "de"): EmotiveAppointmentView {
  return { appointmentId: row.appointmentId, label: emotiveAppointmentLabel(row.label, lang), startsAt: row.startsAt.toISOString(), startsAtLabel: spokenDateTimeLabel(row.startsAt, lang), durationMinutes: row.durationMinutes };
}

function toSlotView(row: typeof demoEmotiveSlots.$inferSelect, lang: Language = "de"): EmotiveSlotView {
  return { slotId: row.slotId, startsAt: row.startsAt.toISOString(), startsAtLabel: spokenDateTimeLabel(row.startsAt, lang), durationMinutes: row.durationMinutes, label: emotiveAppointmentLabel(row.label, lang) };
}

function toCaseView(row: typeof demoEmotiveCases.$inferSelect): EmotiveCaseView {
  return { caseNo: row.caseNo, kind: row.kind as EmotiveCaseKind, summary: row.summary, state: "open" };
}

function toHandoffView(row: typeof demoEmotiveHandoffs.$inferSelect): EmotiveHandoffView {
  return { state: "noted", note: row.note };
}

async function loadAppointments(db: DbOrTx, sessionId: string) {
  const rows = await db.select().from(demoEmotiveAppointments).where(eq(demoEmotiveAppointments.sessionId, sessionId)).orderBy(asc(demoEmotiveAppointments.createdAt));
  return { cancelled: rows.find((r) => r.state === "cancelled"), booked: rows.find((r) => r.state === "booked") };
}

// =================================================================================================
// emotive_get_context
// =================================================================================================

export type EmotiveContextResult =
  | {
      found: true;
      patient: { demoId: string; displayName: string; version: number };
      cancelledAppointment: { label: string; startsAt: string; startsAtLabel: string };
      bookedAppointment: EmotiveAppointmentView | null;
      openCases: EmotiveCaseView[];
      handoff: EmotiveHandoffView | null;
      rolePlayHint?: string;
    }
  | { found: false; error: "no_role_selected" };

export async function getEmotiveContext(db: Db, sessionId: string, lang: Language = "de"): Promise<EmotiveContextResult> {
  const patient = await ensureEmotiveMaterialized(db, sessionId);
  if (!patient) {
    return { found: false, error: "no_role_selected" };
  }
  const { cancelled, booked } = await loadAppointments(db, sessionId);
  const caseRows = await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, sessionId)).orderBy(asc(demoEmotiveCases.createdAt));
  const [handoff] = await db.select().from(demoEmotiveHandoffs).where(eq(demoEmotiveHandoffs.sessionId, sessionId)).limit(1);

  const result: EmotiveContextResult = {
    found: true,
    patient: { demoId: patient.demoId, displayName: patient.displayName, version: patient.version },
    cancelledAppointment: {
      label: emotiveAppointmentLabel(cancelled?.label ?? EMOTIVE_CANCELLED_APPOINTMENT.label, lang),
      startsAt: (cancelled?.startsAt ?? new Date(0)).toISOString(),
      startsAtLabel: spokenDateTimeLabel(cancelled?.startsAt ?? new Date(0), lang),
    },
    bookedAppointment: booked ? toAppointmentView(booked, lang) : null,
    openCases: caseRows.filter((r) => r.state === "open").map(toCaseView),
    handoff: handoff ? toHandoffView(handoff) : null,
  };
  // Der Spielhinweis wird nur ausgeliefert, wenn er für den Agenten sichtbar ist UND existiert -
  // in der Sitzungssprache nach der gewählten Startkarte (Auftrag E15-09a §3).
  if (patient.hintVisibleToAgent && patient.rolePlayHint) {
    const [session] = lang === "de" ? [] : await db.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    result.rolePlayHint = emotiveRolePlayHintText(session?.selectedRoleId, patient.rolePlayHint, lang);
  }
  return result;
}

// =================================================================================================
// emotive_find_appointments
// =================================================================================================

export type EmotiveTimeOfDay = "morning" | "afternoon" | "any";

export type EmotiveFindResult = { found: true; offerId: string; expiresAt: string; expiresInMinutes: number; slots: EmotiveSlotView[] } | { found: false; error: "no_role_selected" };

function newOfferId(): string {
  return `EMO-O-${randomBytes(4).toString("hex").toUpperCase()}`;
}

/**
 * Terminsuche: nur freie Slots ab `fromDate` (Standard T0), chronologisch, höchstens
 * `MAX_SLOTS_PER_SEARCH`. Jede Suche legt ein Angebot mit `OFFER_VALID_MINUTES` Gültigkeit an -
 * auch bei leerer Trefferliste (ein gültiges Ergebnis, kein Fehler).
 */
export async function findEmotiveAppointments(db: Db, input: { sessionId: string; fromDate?: string; timeOfDay?: EmotiveTimeOfDay }, lang: Language = "de"): Promise<EmotiveFindResult> {
  const patient = await ensureEmotiveMaterialized(db, input.sessionId);
  if (!patient) {
    return { found: false, error: "no_role_selected" };
  }
  const [session] = await db.select({ t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
  const fromDate = input.fromDate ?? session?.t0Date ?? "0000-01-01";
  const timeOfDay = input.timeOfDay ?? "any";

  const rows = await db
    .select()
    .from(demoEmotiveSlots)
    .where(and(eq(demoEmotiveSlots.sessionId, input.sessionId), eq(demoEmotiveSlots.taken, false)))
    .orderBy(asc(demoEmotiveSlots.startsAt));
  const matching = rows
    .filter((row) => {
      const { date, hour } = civilTimeInBudapest(row.startsAt);
      if (formatCivilDate(date) < fromDate) return false;
      if (timeOfDay === "morning") return hour < 12;
      if (timeOfDay === "afternoon") return hour >= 12;
      return true;
    })
    .slice(0, EMOTIVE_RULES.MAX_SLOTS_PER_SEARCH);

  const expiresAt = new Date(Date.now() + EMOTIVE_RULES.OFFER_VALID_MINUTES * 60_000);
  const deleteAfter = await computeEmotiveDeleteAfter(db, input.sessionId);
  const offerId = newOfferId();
  await db.insert(demoEmotiveOffers).values({ sessionId: input.sessionId, offerId, slotIds: matching.map((s) => s.slotId), expiresAt, committed: false, deleteAfter });

  return { found: true, offerId, expiresAt: expiresAt.toISOString(), expiresInMinutes: EMOTIVE_RULES.OFFER_VALID_MINUTES, slots: matching.map((s) => toSlotView(s, lang)) };
}

// =================================================================================================
// emotive_book_appointment
// =================================================================================================

export type EmotiveBookResult =
  | { ok: true; appointment: EmotiveAppointmentView; version: number; alreadyBooked: boolean }
  | { ok: false; error: Extract<EmotiveRejection, "offer_expired" | "slot_taken" | "stale_version" | "already_booked" | "not_found" | "no_role_selected"> };

/**
 * Buchung. Prüfreihenfolge: unbekanntes Angebot (`not_found`) -> Wiederholung desselben
 * Angebot/Slot-Paars (idempotent dieselbe Buchung, keine neue Zeile) -> weiterer Termin
 * (`already_booked`) -> (1) Angebot gültig (`offer_expired`) -> (2) Slot frei (`slot_taken`, ein
 * Slot außerhalb des Angebots ist `not_found`) -> (3) Version aktuell (`stale_version`).
 * Höchstens ein gebuchter Termin je Sitzung; Erfolg erhöht `version` der Patientenzeile.
 */
export async function bookEmotiveAppointment(
  db: Db,
  input: { operationId: string; sessionId: string; offerId: string; slotId: string; expectedVersion: number },
  lang: Language = "de",
): Promise<EmotiveBookResult> {
  const patientRow = await ensureEmotiveMaterialized(db, input.sessionId);
  if (!patientRow) {
    return { ok: false, error: "no_role_selected" };
  }
  const result = await withIdempotency<EmotiveBookResult>(db, input.operationId, input.sessionId, "emotive_book_appointment", async (tx) => {
    await tx.execute(sql`select id from ${demoEmotivePatients} where ${demoEmotivePatients.sessionId} = ${input.sessionId} for update`);
    const [patient] = await tx.select().from(demoEmotivePatients).where(eq(demoEmotivePatients.sessionId, input.sessionId)).limit(1);
    if (!patient) {
      return { ok: false, error: "no_role_selected" };
    }
    const [offer] = await tx
      .select()
      .from(demoEmotiveOffers)
      .where(and(eq(demoEmotiveOffers.sessionId, input.sessionId), eq(demoEmotiveOffers.offerId, input.offerId)))
      .limit(1);
    if (!offer) {
      return { ok: false, error: "not_found" };
    }

    const { booked } = await loadAppointments(tx, input.sessionId);
    if (booked) {
      if (booked.offerId === input.offerId && booked.slotId === input.slotId) {
        return { ok: true, appointment: toAppointmentView(booked, lang), version: patient.version, alreadyBooked: true };
      }
      return { ok: false, error: "already_booked" };
    }

    if (offer.expiresAt.getTime() < Date.now()) {
      return { ok: false, error: "offer_expired" };
    }

    await tx.execute(sql`select id from ${demoEmotiveSlots} where ${demoEmotiveSlots.sessionId} = ${input.sessionId} and ${demoEmotiveSlots.slotId} = ${input.slotId} for update`);
    const [slot] = await tx
      .select()
      .from(demoEmotiveSlots)
      .where(and(eq(demoEmotiveSlots.sessionId, input.sessionId), eq(demoEmotiveSlots.slotId, input.slotId)))
      .limit(1);
    if (!slot) {
      return { ok: false, error: "not_found" };
    }
    if (slot.taken) {
      return { ok: false, error: "slot_taken" };
    }
    if (!offer.slotIds.includes(input.slotId)) {
      return { ok: false, error: "not_found" };
    }

    if (patient.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }

    const newVersion = patient.version + 1;
    const appointmentId = `EMT-${String(randomInt(1000, 10000))}`;
    const deleteAfter = await computeEmotiveDeleteAfter(tx, input.sessionId);
    const [row] = await tx
      .insert(demoEmotiveAppointments)
      .values({
        sessionId: input.sessionId,
        appointmentId,
        label: slot.label,
        startsAt: slot.startsAt,
        durationMinutes: slot.durationMinutes,
        state: "booked",
        version: newVersion,
        offerId: input.offerId,
        slotId: input.slotId,
        deleteAfter,
      })
      .returning();
    await tx.update(demoEmotiveSlots).set({ taken: true }).where(eq(demoEmotiveSlots.id, slot.id));
    await tx.update(demoEmotiveOffers).set({ committed: true }).where(eq(demoEmotiveOffers.id, offer.id));
    await tx.update(demoEmotivePatients).set({ version: newVersion }).where(eq(demoEmotivePatients.id, patient.id));
    return { ok: true, appointment: toAppointmentView(row, lang), version: newVersion, alreadyBooked: false };
  });
  if (result.ok && !result.alreadyBooked) {
    await markSessionWriteAction(db, input.sessionId);
  }
  return result;
}

// =================================================================================================
// emotive_create_case
// =================================================================================================

export type EmotiveCaseResult =
  | { ok: true; caseNo: string; kind: EmotiveCaseKind; nextSteps: string; alreadyExists: boolean }
  | { ok: false; error: Extract<EmotiveRejection, "invalid_kind" | "summary_too_long" | "no_role_selected"> };

async function newCaseNo(tx: DbOrTx, sessionId: string): Promise<string> {
  const rows = await tx.select({ caseNo: demoEmotiveCases.caseNo }).from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, sessionId));
  const used = new Set(rows.map((r) => r.caseNo));
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = `EMO-${String(randomInt(1000, 10000))}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error("Keine freie Vorgangsnummer gefunden");
}

/**
 * Vorgang anlegen: `kind` waitlist|callback|other, `summary` sachlich und höchstens
 * `CASE_SUMMARY_MAX_CHARS` Zeichen (länger wird abgelehnt, nie gekürzt). Höchstens ein Vorgang je
 * `kind` und Sitzung - eine Wiederholung (oder derselbe `idempotencyKey`) liefert dieselbe
 * `caseNo` ohne zweite Zeile.
 */
export async function createEmotiveCase(
  db: Db,
  input: { operationId: string; sessionId: string; kind: string; summary: string; idempotencyKey?: string },
  lang: Language = "de",
): Promise<EmotiveCaseResult> {
  if (!CASE_KINDS.includes(input.kind as EmotiveCaseKind)) {
    return { ok: false, error: "invalid_kind" };
  }
  if (input.summary.length > EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS) {
    return { ok: false, error: "summary_too_long" };
  }
  const kind = input.kind as EmotiveCaseKind;
  const patientRow = await ensureEmotiveMaterialized(db, input.sessionId);
  if (!patientRow) {
    return { ok: false, error: "no_role_selected" };
  }
  const result = await withIdempotency<EmotiveCaseResult>(db, input.operationId, input.sessionId, "emotive_create_case", async (tx) => {
    // Serialisiert gleichzeitige Anlagen derselben Sitzung (Patientenzeile als Sperrobjekt).
    await tx.execute(sql`select id from ${demoEmotivePatients} where ${demoEmotivePatients.sessionId} = ${input.sessionId} for update`);
    if (input.idempotencyKey) {
      const [byKey] = await tx
        .select()
        .from(demoEmotiveCases)
        .where(and(eq(demoEmotiveCases.sessionId, input.sessionId), eq(demoEmotiveCases.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (byKey) {
        return { ok: true, caseNo: byKey.caseNo, kind: byKey.kind as EmotiveCaseKind, nextSteps: EMOTIVE_NEXT_STEPS[lang][byKey.kind], alreadyExists: true };
      }
    }
    const [byKind] = await tx
      .select()
      .from(demoEmotiveCases)
      .where(and(eq(demoEmotiveCases.sessionId, input.sessionId), eq(demoEmotiveCases.kind, kind)))
      .limit(1);
    if (byKind) {
      return { ok: true, caseNo: byKind.caseNo, kind, nextSteps: EMOTIVE_NEXT_STEPS[lang][kind], alreadyExists: true };
    }
    const caseNo = await newCaseNo(tx, input.sessionId);
    const deleteAfter = await computeEmotiveDeleteAfter(tx, input.sessionId);
    await tx.insert(demoEmotiveCases).values({
      sessionId: input.sessionId,
      caseNo,
      kind,
      summary: input.summary,
      state: "open",
      idempotencyKey: input.idempotencyKey ?? null,
      deleteAfter,
    });
    return { ok: true, caseNo, kind, nextSteps: EMOTIVE_NEXT_STEPS[lang][kind], alreadyExists: false };
  });
  if (result.ok) {
    await markSessionWriteAction(db, input.sessionId);
  }
  return result;
}

// =================================================================================================
// emotive_request_handoff
// =================================================================================================

export type EmotiveHandoffResult =
  | { ok: true; state: "noted"; message: string }
  | { ok: false; error: Extract<EmotiveRejection, "summary_too_long" | "no_role_selected"> };

/** Übergabe vormerken (idempotent, höchstens eine je Sitzung): es wird niemand verbunden. */
export async function requestEmotiveHandoff(
  db: Db,
  input: { operationId: string; sessionId: string; note?: string },
  lang: Language = "de",
): Promise<EmotiveHandoffResult> {
  if (input.note !== undefined && input.note.length > EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS) {
    return { ok: false, error: "summary_too_long" };
  }
  const patientRow = await ensureEmotiveMaterialized(db, input.sessionId);
  if (!patientRow) {
    return { ok: false, error: "no_role_selected" };
  }
  const result = await withIdempotency<EmotiveHandoffResult>(db, input.operationId, input.sessionId, "emotive_request_handoff", async (tx) => {
    await tx.execute(sql`select id from ${demoEmotivePatients} where ${demoEmotivePatients.sessionId} = ${input.sessionId} for update`);
    const [existing] = await tx.select().from(demoEmotiveHandoffs).where(eq(demoEmotiveHandoffs.sessionId, input.sessionId)).limit(1);
    if (!existing) {
      const deleteAfter = await computeEmotiveDeleteAfter(tx, input.sessionId);
      await tx.insert(demoEmotiveHandoffs).values({ sessionId: input.sessionId, state: "noted", note: input.note ?? null, deleteAfter });
    }
    return { ok: true, state: "noted", message: EMOTIVE_HANDOFF_MESSAGE[lang] };
  });
  if (result.ok) {
    await markSessionWriteAction(db, input.sessionId);
  }
  return result;
}

// =================================================================================================
// Feedback (Sitzungsroute) und Zustand für die Oberfläche
// =================================================================================================

/** Speichert die Rückmeldung der Testperson; ein zweiter Aufruf überschreibt den ersten. */
export async function saveEmotiveFeedback(db: Db, sessionId: string, input: EmotiveFeedbackRequest): Promise<EmotiveFeedbackView> {
  const deleteAfter = await computeEmotiveDeleteAfter(db, sessionId);
  const values = { takenSeriously: input.takenSeriously, pace: input.pace, nextStepClear: input.nextStepClear, comment: input.comment?.trim() ? input.comment.trim() : null };
  await db
    .insert(demoEmotiveFeedback)
    .values({ sessionId, ...values, deleteAfter })
    .onConflictDoUpdate({ target: demoEmotiveFeedback.sessionId, set: values });
  return values;
}

export interface EmotiveSessionState {
  role: { id: string; displayName: string; summary: string } | null;
  patient: { demoId: string; displayName: string; version: number } | null;
  appointments: Array<EmotiveAppointmentView & { state: "cancelled" | "booked" }>;
  activeOffer: { offerId: string; expiresAt: string; slots: EmotiveSlotView[] } | null;
  cases: EmotiveCaseView[];
  handoff: EmotiveHandoffView | null;
  feedback: EmotiveFeedbackView | null;
  outbox: Array<{ label: string; detail: string }>;
  t0Date: string | null;
}

export async function getEmotiveSessionState(db: Db, sessionId: string, lang: Language = "de"): Promise<EmotiveSessionState> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const patient = session?.selectedRoleId ? await ensureEmotiveMaterialized(db, sessionId) : null;
  const [role] = session?.selectedRoleId ? await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1) : [];

  if (!patient) {
    return {
      role: role ? { id: role.id, displayName: roleDisplayNameText(role.id, role.displayName, lang), summary: roleSummaryText(role.id, role.summary, lang) } : null,
      patient: null,
      appointments: [],
      activeOffer: null,
      cases: [],
      handoff: null,
      feedback: null,
      outbox: [],
      t0Date: session?.t0Date ?? null,
    };
  }

  const appointmentRows = await db.select().from(demoEmotiveAppointments).where(eq(demoEmotiveAppointments.sessionId, sessionId)).orderBy(asc(demoEmotiveAppointments.createdAt));
  const appointments = appointmentRows.map((row) => ({ ...toAppointmentView(row, lang), state: row.state as "cancelled" | "booked" }));
  const caseRows = await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, sessionId)).orderBy(asc(demoEmotiveCases.createdAt));
  const cases = caseRows.map(toCaseView);
  const [handoffRow] = await db.select().from(demoEmotiveHandoffs).where(eq(demoEmotiveHandoffs.sessionId, sessionId)).limit(1);
  const [feedbackRow] = await db.select().from(demoEmotiveFeedback).where(eq(demoEmotiveFeedback.sessionId, sessionId)).limit(1);

  // Aktives Angebot: das jüngste noch gültige, nicht eingelöste - nur solange noch nichts gebucht ist.
  const hasBooked = appointments.some((a) => a.state === "booked");
  let activeOffer: EmotiveSessionState["activeOffer"] = null;
  if (!hasBooked) {
    const offerRows = await db
      .select()
      .from(demoEmotiveOffers)
      .where(and(eq(demoEmotiveOffers.sessionId, sessionId), eq(demoEmotiveOffers.committed, false), gte(demoEmotiveOffers.expiresAt, new Date())))
      .orderBy(asc(demoEmotiveOffers.createdAt));
    const offer = offerRows[offerRows.length - 1];
    if (offer && offer.slotIds.length > 0) {
      const slotRows = await db.select().from(demoEmotiveSlots).where(eq(demoEmotiveSlots.sessionId, sessionId)).orderBy(asc(demoEmotiveSlots.startsAt));
      activeOffer = { offerId: offer.offerId, expiresAt: offer.expiresAt.toISOString(), slots: slotRows.filter((s) => offer.slotIds.includes(s.slotId)).map((s) => toSlotView(s, lang)) };
    }
  }

  const outbox = [
    ...appointments.filter((a) => a.state === "booked").map((a) => ({ label: DEMO_CONFIRMATION_LABEL[lang], detail: emotiveOutboxAppointmentDetail(a.appointmentId, lang) })),
    ...cases.map((c) => ({ label: DEMO_CONFIRMATION_LABEL[lang], detail: emotiveOutboxCaseDetail(c.caseNo, c.kind, lang) })),
    ...(handoffRow ? [{ label: DEMO_CONFIRMATION_LABEL[lang], detail: EMOTIVE_OUTBOX_HANDOFF_DETAIL[lang] }] : []),
  ];

  return {
    role: role ? { id: role.id, displayName: roleDisplayNameText(role.id, role.displayName, lang), summary: roleSummaryText(role.id, role.summary, lang) } : null,
    patient: { demoId: patient.demoId, displayName: patient.displayName, version: patient.version },
    appointments,
    activeOffer,
    cases,
    handoff: handoffRow ? toHandoffView(handoffRow) : null,
    feedback: feedbackRow
      ? { takenSeriously: feedbackRow.takenSeriously as EmotiveFeedbackView["takenSeriously"], pace: feedbackRow.pace as EmotiveFeedbackView["pace"], nextStepClear: feedbackRow.nextStepClear as EmotiveFeedbackView["nextStepClear"], comment: feedbackRow.comment }
      : null,
    outbox,
    t0Date: session?.t0Date ?? null,
  };
}
