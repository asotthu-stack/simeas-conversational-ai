import { randomBytes } from "node:crypto";
import type {
  Language,
  TechActionStatus,
  TechCallbackView,
  TechContactPreference,
  TechDeviceKind,
  TechDeviceStatus,
  TechDeviceView,
  TechDiagnosisState,
  TechDiagnosticCode,
  TechDiagnosticView,
  TechTestType,
  TechTicketView,
  TechTimeOfDay,
} from "@simeas/shared";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { demoRoleInstances, demoRoles, demoTechActions, demoTechDevices, demoTechDiagnostics, demoTechTickets, sessionEvents, sessions } from "../db/schema.js";
import {
  type AppointmentView,
  type CalendarRejectionResult,
  commitAppointmentTx,
  findSlots as findCalendarSlots,
  getAppointment,
  getSessionT0,
  type SlotCandidate,
} from "./calendar.js";
import { civilDateInBudapest, type CivilDate, formatCivilDate, nightsBetween, parseCivilDate, t0Offset } from "./demo-dates.js";
import { deviceLocationText, roleSummaryText } from "./i18n/demo-content.js";
import { weekdayLabel } from "./i18n/dates.js";
import { TECH_CONNECTIVITY_WORDS, TECH_RELOCATE_LOCATION, TECH_SIGNAL_LABEL_WORDS, TECH_TEST_TYPE_LABEL, TECH_UNKNOWN_LOCATION, techDiagnosisStepText, techRestartStepText } from "./i18n/texts.js";
import { markSessionWriteAction } from "./roles.js";
import { TECH_RULES } from "./scenario-rules.js";
import { withIdempotency } from "./shop.js";

/**
 * Geschäftslogik und Simulator des technischen Supports "SIMEAS Connect" (Auftrag E8-05 §1-§4,
 * Briefing §2). Baut auf den generischen E8-01-Bausteinen auf (`lib/calendar.ts`, `lib/roles.ts`),
 * analog `lib/service.ts` für die Service-Hotline. Der Abschnitt "Reine Zustandsmaschine" unten
 * enthält ausschließlich Funktionen ohne Datenbankzugriff (Auftrag E8-05 §2: "reine Funktionen +
 * DB-Zugriff getrennt"); alle übrigen Funktionen lesen/schreiben die Tabellen.
 */

// =================================================================================================
// Reine Zustandsmaschine (keine DB-Zugriffe) - Auftrag E8-05 §2
// =================================================================================================

export interface TechDeviceState {
  kind: TechDeviceKind;
  status: TechDeviceStatus;
  signalLevel: number | null;
  location: string | null;
  knownIssue: TechDiagnosticCode | null;
}

export interface DiagnosticOutcome {
  code: TechDiagnosticCode | null;
  values: Record<string, string | number>;
}

function signalLabel(mbps: number, lang: Language): string {
  const words = TECH_SIGNAL_LABEL_WORDS[lang];
  return mbps < TECH_RULES.SIGNAL_LEVEL_WEAK_BELOW_MBPS ? words.weak : mbps < TECH_RULES.SIGNAL_LEVEL_STRONG_AT_OR_ABOVE_MBPS ? words.medium : words.strong;
}

/**
 * Deterministische Diagnose (Auftrag E8-05 §2, Briefing §2.4): liest ausschließlich den
 * übergebenen Gerätezustand, keine Zufälligkeit, kein "besserer Wert" ohne passende
 * Zustandsänderung vorher. `knownIssue` ist die einzige Ursache je Testart:
 * - `status`/`connection`: SIM-N02 (Knoten hängt) bzw. SIM-U03 (Hub lokal erreichbar, extern
 *   ausgefallen) werden gemeldet, sonst kein Befund.
 * - `signal`/`speed`: SIM-W01 (schwaches Signal) wird gemeldet; der synthetische Mbit/s-Wert
 *   kommt unverändert aus `device.signalLevel` (18 vor, 72 nach Standortwechsel, Briefing §2.4).
 */
export function computeDiagnosticResult(device: TechDeviceState, testType: TechTestType, lang: Language = "de"): DiagnosticOutcome {
  const words = TECH_CONNECTIVITY_WORDS[lang];
  switch (testType) {
    case "status":
      return { code: device.knownIssue === "SIM-N02" ? "SIM-N02" : null, values: { status: device.status } };
    case "connection": {
      if (device.knownIssue === "SIM-U03") {
        return { code: "SIM-U03", values: { lokal: words.reachable, extern: words.down } };
      }
      if (device.knownIssue === "SIM-N02") {
        return { code: "SIM-N02", values: { lokal: words.notReachable } };
      }
      return { code: null, values: { lokal: words.reachable, extern: words.reachable } };
    }
    case "signal": {
      const mbps = device.signalLevel ?? 0;
      return { code: device.knownIssue === "SIM-W01" ? "SIM-W01" : null, values: { signalstufe: signalLabel(mbps, lang), standort: device.location ?? TECH_UNKNOWN_LOCATION[lang] } };
    }
    case "speed":
    default:
      return { code: device.knownIssue === "SIM-W01" ? "SIM-W01" : null, values: { mbit_s: device.signalLevel ?? 0 } };
  }
}

/** Neustart heilt ausschließlich SIM-N02 (Briefing §2.4: "beseitigt weder schlechten Standort noch bekannte Anschlussstörung"). */
export function applyRestartHeal(device: TechDeviceState): Partial<Pick<TechDeviceState, "status" | "knownIssue">> {
  if (device.knownIssue === "SIM-N02") {
    return { status: "online", knownIssue: null };
  }
  return {};
}

/** Standortwechsel (Besucheraktion) heilt ausschließlich SIM-W01, mit dem synthetischen Zielwert aus TECH_RULES (Briefing §2.4). */
export function applyRelocateHeal(device: TechDeviceState, lang: Language = "de"): Partial<Pick<TechDeviceState, "location" | "signalLevel" | "knownIssue">> {
  if (device.knownIssue === "SIM-W01") {
    return { location: TECH_RELOCATE_LOCATION[lang], signalLevel: TECH_RULES.WEAK_SIGNAL_AFTER_MBPS, knownIssue: null };
  }
  return {};
}

export interface DiagnosisTimelineDiagnostic {
  createdAt: Date;
  code: TechDiagnosticCode | null;
}

/**
 * Diagnosezustand aus dem tatsächlichen Verlauf abgeleitet (Auftrag E8-05 §2, Briefing §2.8):
 * `unexamined` -> `diagnosed` -> `action_pending` -> `verified`|`escalated`. Ein Ticket ist
 * immer der Endzustand `escalated`. Ohne bisherige Diagnose bleibt es `unexamined`. Eine Aktion
 * (Neustart-Abschluss oder Standortwechsel) OHNE anschließende neue Diagnose bleibt
 * `action_pending` ("Gerät online" ist keine Bestätigung durch eine neue Prüfung); erst eine
 * DANACH gelaufene Diagnose mit `code:null` ergibt `verified` - zeigt sie weiterhin einen Code,
 * bleibt es `action_pending` (Briefing §2.8: "bekannte Anschlussstörung ... führt zum passenden
 * Eskalationspfad" statt fälschlich "verified").
 */
export function deriveDiagnosisState(input: { hasTicket: boolean; diagnostics: DiagnosisTimelineDiagnostic[]; lastActionAt: Date | null }): TechDiagnosisState {
  if (input.hasTicket) {
    return "escalated";
  }
  if (input.diagnostics.length === 0) {
    return "unexamined";
  }
  const lastDiagnostic = input.diagnostics[input.diagnostics.length - 1];
  if (!input.lastActionAt) {
    return "diagnosed";
  }
  if (input.lastActionAt.getTime() > lastDiagnostic.createdAt.getTime()) {
    return "action_pending";
  }
  return lastDiagnostic.code === null ? "verified" : "action_pending";
}

// =================================================================================================
// Kennungserzeugung (analog lib/service.ts randomRefSuffix)
// =================================================================================================

const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomRefSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += REF_ALPHABET[bytes[i] % REF_ALPHABET.length];
  }
  return out;
}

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

function formatMinuteOfDay(minute: number): string {
  const h = Math.floor(minute / 60).toString().padStart(2, "0");
  const m = (minute % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

// =================================================================================================
// Bereinigung (Auftrag E8-10 §2, Befund A-02, analog `lib/hotel.ts`)
// =================================================================================================

const TECH_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

async function computeTechDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + TECH_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + TECH_DATA_RETENTION_MS);
}

/** Verkürzt `deleteAfter` auf Sitzungsende + 24h, aufgerufen an denselben Stellen wie `tightenHotelDataRetention`. */
export async function tightenTechDataRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + TECH_DATA_RETENTION_MS);
  await db.update(demoTechDevices).set({ deleteAfter }).where(and(eq(demoTechDevices.sessionId, sessionId), gt(demoTechDevices.deleteAfter, deleteAfter)));
  await db.update(demoTechDiagnostics).set({ deleteAfter }).where(and(eq(demoTechDiagnostics.sessionId, sessionId), gt(demoTechDiagnostics.deleteAfter, deleteAfter)));
  await db.update(demoTechActions).set({ deleteAfter }).where(and(eq(demoTechActions.sessionId, sessionId), gt(demoTechActions.deleteAfter, deleteAfter)));
  await db.update(demoTechTickets).set({ deleteAfter }).where(and(eq(demoTechTickets.sessionId, sessionId), gt(demoTechTickets.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-10 §2): löscht abgelaufene Geräte/Diagnosen/Aktionen/Tickets, analog `expireHotelData`. */
export async function expireTechData(db: Db): Promise<number> {
  const now = new Date();
  // Reihenfolge nach FK: `demo_tech_tickets.appointment_id` referenziert `demo_appointments.id`
  // ohne `onDelete` (schema.ts) - Geräte/Diagnosen/Aktionen haben keinen solchen Verweis und
  // dürfen in beliebiger Reihenfolge zuerst gelöscht werden.
  const devices = await db.delete(demoTechDevices).where(lte(demoTechDevices.deleteAfter, now)).returning({ deviceId: demoTechDevices.deviceId });
  const diagnostics = await db.delete(demoTechDiagnostics).where(lte(demoTechDiagnostics.deleteAfter, now)).returning({ id: demoTechDiagnostics.id });
  const actions = await db.delete(demoTechActions).where(lte(demoTechActions.deleteAfter, now)).returning({ id: demoTechActions.id });
  const tickets = await db.delete(demoTechTickets).where(lte(demoTechTickets.deleteAfter, now)).returning({ id: demoTechTickets.id });
  return devices.length + diagnostics.length + actions.length + tickets.length;
}

/**
 * Sofortige Löschung bei Einwilligungswiderruf/manuellem Admin-Löschauftrag (Auftrag E8-10 §2,
 * Befund A-02), unabhängig von `deleteAfter` - aufgerufen aus `lib/retention.ts` `purgeSessionData`.
 * MUSS vor `purgeCalendarDataForSession` (`lib/calendar.ts`) laufen, s. o. (FK auf `demo_appointments`).
 */
export async function purgeTechDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const devices = await db.delete(demoTechDevices).where(eq(demoTechDevices.sessionId, sessionId)).returning({ deviceId: demoTechDevices.deviceId });
  const diagnostics = await db.delete(demoTechDiagnostics).where(eq(demoTechDiagnostics.sessionId, sessionId)).returning({ id: demoTechDiagnostics.id });
  const actions = await db.delete(demoTechActions).where(eq(demoTechActions.sessionId, sessionId)).returning({ id: demoTechActions.id });
  const tickets = await db.delete(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId)).returning({ id: demoTechTickets.id });
  return devices.length + diagnostics.length + actions.length + tickets.length;
}

// =================================================================================================
// Seed-Materialisierung (Auftrag E8-05 §1, analog lib/service.ts ensureServiceOrdersMaterialized)
// =================================================================================================

export interface TechDeviceSeed {
  deviceId: string;
  kind: TechDeviceKind;
  status: TechDeviceStatus;
  signalLevel?: number | null;
  location?: string | null;
  knownIssue?: TechDiagnosticCode | null;
}

export interface TechRoleSeedData {
  visibleIds?: string[];
  contractRef: string;
  devices: TechDeviceSeed[];
}

/**
 * Materialisiert die Geräte einer Rolle für diese Sitzung (Auftrag E8-05 §1), lazy beim ersten
 * Werkzeugaufruf statt schon bei der Rollenwahl - `lib/roles.ts` (E8-01) bleibt dadurch generisch.
 * Idempotent über `onConflictDoNothing` auf `(session_id, device_id)`. Setzt bewusst NICHT
 * `markSessionWriteAction` - das Nachladen des Ausgangsbestands ist keine vom Besucher ausgelöste
 * Änderung (Briefing §0.3: die Rolle sperrt erst nach der ERSTEN echten Aktion).
 */
export async function ensureTechDevicesMaterialized(db: Db, sessionId: string, roleId: string): Promise<void> {
  const [instance] = await db
    .select({ data: demoRoleInstances.data })
    .from(demoRoleInstances)
    .where(and(eq(demoRoleInstances.sessionId, sessionId), eq(demoRoleInstances.roleId, roleId)))
    .limit(1);
  const seed = instance?.data as TechRoleSeedData | undefined;
  if (!seed?.devices || seed.devices.length === 0) {
    return;
  }
  const deleteAfter = await computeTechDeleteAfter(db, sessionId);
  for (const device of seed.devices) {
    await db
      .insert(demoTechDevices)
      .values({
        sessionId,
        deviceId: device.deviceId,
        kind: device.kind,
        status: device.status,
        signalLevel: device.signalLevel ?? null,
        location: device.location ?? null,
        knownIssue: device.knownIssue ?? null,
        version: 1,
        deleteAfter,
      })
      .onConflictDoNothing({ target: [demoTechDevices.sessionId, demoTechDevices.deviceId] });
  }
}

/**
 * Defensive Materialisierung für Schreibpfade, die (anders als `tech_get_context`) nicht immer
 * zuerst durchlaufen werden müssen - z. B. wenn die Besucheroberfläche den Standortwechsel-Knopf
 * anzeigt, bevor der Agent `tech_get_context` aufgerufen hat. Ohne gewählte Rolle ein No-op.
 */
async function ensureMaterializedForSession(db: Db, sessionId: string): Promise<void> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (session?.selectedRoleId) {
    await ensureTechDevicesMaterialized(db, sessionId, session.selectedRoleId);
  }
}

// =================================================================================================
// Ansichten (DB -> öffentlicher Vertrag)
// =================================================================================================

function toDeviceView(row: typeof demoTechDevices.$inferSelect, lang: Language): TechDeviceView {
  return {
    deviceId: row.deviceId,
    kind: row.kind as TechDeviceKind,
    status: row.status as TechDeviceStatus,
    signalLevel: row.signalLevel,
    location: deviceLocationText(row.location, lang),
    version: row.version,
  };
}

function toDeviceState(row: typeof demoTechDevices.$inferSelect, lang: Language = "de"): TechDeviceState {
  return {
    kind: row.kind as TechDeviceKind,
    status: row.status as TechDeviceStatus,
    signalLevel: row.signalLevel,
    location: deviceLocationText(row.location, lang),
    knownIssue: row.knownIssue as TechDiagnosticCode | null,
  };
}

function toDiagnosticView(row: typeof demoTechDiagnostics.$inferSelect): TechDiagnosticView {
  return {
    diagnosticId: row.id,
    deviceId: row.deviceId,
    testType: row.testType as TechTestType,
    code: row.code as TechDiagnosticCode | null,
    values: row.values,
    simulated: true,
    createdAt: row.createdAt.toISOString(),
  };
}

function toTechCallbackView(appointment: AppointmentView, lang: Language): TechCallbackView {
  const date = civilDateInBudapest(new Date(appointment.start));
  return { id: appointment.id, start: appointment.start, end: appointment.end, weekdayLabel: weekdayLabel(date, lang), status: appointment.status, version: appointment.version };
}

async function toTicketView(db: DbOrTx, row: typeof demoTechTickets.$inferSelect, lang: Language): Promise<TechTicketView> {
  const callback = row.appointmentId ? await getAppointment(db, row.sessionId, row.appointmentId) : null;
  return {
    ticketId: row.id,
    summary: row.summary,
    diagnosticIds: row.diagnosticIds,
    stepsTaken: row.stepsTaken,
    contactPreference: row.contactPreference as TechContactPreference,
    priority: row.priority as "normal" | "high",
    status: row.status as "open" | "callback_scheduled",
    version: row.version,
    callback: callback ? toTechCallbackView(callback, lang) : null,
  };
}

/** Diagnosezustand der Sitzung (session-weit über alle Geräte, Auftrag E8-05 §2 - jede Demo-Rolle hat genau ein untersuchtes Gerät). */
export async function computeDiagnosisState(db: DbOrTx, sessionId: string): Promise<TechDiagnosisState> {
  const [ticket] = await db.select({ id: demoTechTickets.id }).from(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId)).limit(1);
  const diagnosticRows = await db
    .select({ createdAt: demoTechDiagnostics.createdAt, code: demoTechDiagnostics.code })
    .from(demoTechDiagnostics)
    .where(eq(demoTechDiagnostics.sessionId, sessionId))
    .orderBy(asc(demoTechDiagnostics.createdAt));
  const actionRows = await db
    .select({ updatedAt: demoTechActions.updatedAt })
    .from(demoTechActions)
    .where(and(eq(demoTechActions.sessionId, sessionId), eq(demoTechActions.status, "done")));
  const relocateRows = await db
    .select({ timestamp: sessionEvents.timestamp })
    .from(sessionEvents)
    .where(and(eq(sessionEvents.sessionId, sessionId), eq(sessionEvents.stepId, "tech_visitor_relocate")));
  const actionTimes = [...actionRows.map((row) => row.updatedAt.getTime()), ...relocateRows.map((row) => new Date(row.timestamp).getTime())];
  const lastActionAt = actionTimes.length > 0 ? new Date(Math.max(...actionTimes)) : null;

  return deriveDiagnosisState({
    hasTicket: Boolean(ticket),
    diagnostics: diagnosticRows.map((row) => ({ createdAt: row.createdAt, code: row.code as TechDiagnosticCode | null })),
    lastActionAt,
  });
}

// --- tech_get_context ----------------------------------------------------------------------------

export type TechContextResult =
  | { found: true; role: { id: string; displayName: string; summary: string; contractRef: string }; devices: TechDeviceView[]; tickets: TechTicketView[]; diagnosisState: TechDiagnosisState }
  | { found: false; error: "no_role_selected" };

export async function getTechContext(db: Db, sessionId: string, lang: Language = "de"): Promise<TechContextResult> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId) {
    return { found: false, error: "no_role_selected" };
  }
  await ensureTechDevicesMaterialized(db, sessionId, session.selectedRoleId);

  const [role] = await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
  if (!role) {
    return { found: false, error: "no_role_selected" };
  }
  const seed = role.seed as TechRoleSeedData;
  const deviceRows = await db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, sessionId));
  const ticketRows = await db.select().from(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId)).orderBy(asc(demoTechTickets.createdAt));
  const tickets = await Promise.all(ticketRows.map((row) => toTicketView(db, row, lang)));
  const diagnosisState = await computeDiagnosisState(db, sessionId);

  return {
    found: true,
    role: { id: role.id, displayName: role.displayName, summary: roleSummaryText(role.id, role.summary, lang), contractRef: seed.contractRef },
    devices: deviceRows.map((row) => toDeviceView(row, lang)),
    tickets,
    diagnosisState,
  };
}

// --- tech_run_diagnostics --------------------------------------------------------------------------

export type RunDiagnosticsResult = { ok: true; diagnostic: TechDiagnosticView; eventStep: "tech_diagnostics" | "tech_verification" } | { ok: false; error: "unknown_device" };

export async function runDiagnostics(db: Db, input: { sessionId: string; deviceId: string; testType: TechTestType }, lang: Language = "de"): Promise<RunDiagnosticsResult> {
  const [device] = await db.select().from(demoTechDevices).where(and(eq(demoTechDevices.sessionId, input.sessionId), eq(demoTechDevices.deviceId, input.deviceId))).limit(1);
  if (!device) {
    return { ok: false, error: "unknown_device" };
  }
  const stateBefore = await computeDiagnosisState(db, input.sessionId);
  const outcome = computeDiagnosticResult(toDeviceState(device, lang), input.testType, lang);
  const id = `TS-D${randomRefSuffix(6)}`;
  const [row] = await db
    .insert(demoTechDiagnostics)
    .values({ id, sessionId: input.sessionId, deviceId: input.deviceId, testType: input.testType, code: outcome.code, values: outcome.values, simulated: true, deleteAfter: await computeTechDeleteAfter(db, input.sessionId) })
    .returning();
  return { ok: true, diagnostic: toDiagnosticView(row), eventStep: stateBefore === "action_pending" ? "tech_verification" : "tech_diagnostics" };
}

// --- tech_restart_node -------------------------------------------------------------------------------

export type RestartNodeResult =
  | { ok: true; status: "done"; actionId: string; device: TechDeviceView }
  | { ok: false; error: "unknown_device" | "not_confirmed" | "action_in_progress" | "stale_version" };

/**
 * Startet ausschließlich den simulierten N1 neu (Auftrag E8-05 §3: ein Hub oder eine fremde ID
 * gilt als `unknown_device`). Idempotenz über `operationId` (= der je HTTP-Aufruf frische
 * `registerScenarioTool`-`toolCallId`, Auftrag E8-05 §1/§3): eine Wiederholung MIT genau dieser
 * Kennung liefert dasselbe zwischengespeicherte Ergebnis (`withIdempotency`), nie eine zweite
 * Aktion. `action_in_progress` schützt zusätzlich gegen eine ANDERE, gleichzeitige Anfrage,
 * solange eine `demo_tech_actions`-Zeile noch `in_progress` ist (in dieser synchronen Umsetzung
 * nur durch eine vorab künstlich eingefügte Zeile erreichbar, siehe Tests - kein Job-Mechanismus,
 * Briefing §2.6).
 */
export async function restartNode(
  db: Db,
  input: { operationId: string; sessionId: string; deviceId: string; confirmed: boolean; expectedVersion: number },
  lang: Language = "de",
): Promise<RestartNodeResult> {
  await ensureMaterializedForSession(db, input.sessionId);
  return withIdempotency(db, input.operationId, input.sessionId, "tech_restart", async (tx) => {
    await tx.execute(
      sql`select ${demoTechDevices.deviceId} from ${demoTechDevices} where ${demoTechDevices.sessionId} = ${input.sessionId} and ${demoTechDevices.deviceId} = ${input.deviceId} for update`,
    );
    const [device] = await tx.select().from(demoTechDevices).where(and(eq(demoTechDevices.sessionId, input.sessionId), eq(demoTechDevices.deviceId, input.deviceId))).limit(1);
    if (!device || device.kind !== "node_n1") {
      return { ok: false, error: "unknown_device" };
    }
    if (!input.confirmed) {
      return { ok: false, error: "not_confirmed" };
    }
    const [inProgress] = await tx
      .select({ id: demoTechActions.id })
      .from(demoTechActions)
      .where(and(eq(demoTechActions.sessionId, input.sessionId), eq(demoTechActions.deviceId, input.deviceId), eq(demoTechActions.status, "in_progress")))
      .limit(1);
    if (inProgress) {
      return { ok: false, error: "action_in_progress" };
    }
    if (device.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }

    const actionId = `TS-A${randomRefSuffix(6)}`;
    const deleteAfter = await computeTechDeleteAfter(tx, input.sessionId);
    await tx.insert(demoTechActions).values({ id: actionId, sessionId: input.sessionId, deviceId: input.deviceId, toolCallId: input.operationId, status: "in_progress", deleteAfter });

    const heal = applyRestartHeal(toDeviceState(device, lang));
    const [updated] = await tx
      .update(demoTechDevices)
      .set({ ...heal, version: device.version + 1, updatedAt: new Date(), deleteAfter })
      .where(and(eq(demoTechDevices.sessionId, input.sessionId), eq(demoTechDevices.deviceId, input.deviceId)))
      .returning();
    await tx.update(demoTechActions).set({ status: "done", updatedAt: new Date() }).where(eq(demoTechActions.id, actionId));
    await markSessionWriteAction(tx, input.sessionId);

    return { ok: true, status: "done", actionId, device: toDeviceView(updated, lang) };
  });
}

// --- Besucheraktion: Standortwechsel (Auftrag E8-05 §4) ------------------------------------------

export type RelocateNodeResult = { ok: true; device: TechDeviceView } | { ok: false; error: "not_applicable" };

/**
 * Ändert die Demo-Topologie eines N1 mit aktuell festgestelltem SIM-W01 (Auftrag E8-05 §4: "nur
 * Rolle mit SIM-W01"). Kein Werkzeugerfolg - der Aufrufer (`routes/techsupport-session.ts`)
 * erzeugt separat das als Besucheraktion gekennzeichnete Ereignis `tech_visitor_relocate`.
 */
export async function relocateNode(db: Db, sessionId: string, lang: Language = "de"): Promise<RelocateNodeResult> {
  await ensureMaterializedForSession(db, sessionId);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select ${demoTechDevices.deviceId} from ${demoTechDevices} where ${demoTechDevices.sessionId} = ${sessionId} for update`);
    const [device] = await tx.select().from(demoTechDevices).where(and(eq(demoTechDevices.sessionId, sessionId), eq(demoTechDevices.knownIssue, "SIM-W01"))).limit(1);
    if (!device) {
      return { ok: false, error: "not_applicable" };
    }
    const heal = applyRelocateHeal(toDeviceState(device, lang), lang);
    const [updated] = await tx
      .update(demoTechDevices)
      .set({ ...heal, version: device.version + 1, updatedAt: new Date(), deleteAfter: await computeTechDeleteAfter(tx, sessionId) })
      .where(and(eq(demoTechDevices.sessionId, sessionId), eq(demoTechDevices.deviceId, device.deviceId)))
      .returning();
    await markSessionWriteAction(tx, sessionId);
    return { ok: true, device: toDeviceView(updated, lang) };
  });
}

// --- tech_create_ticket -------------------------------------------------------------------------------

export type CreateTicketResult = { ok: true; ticket: TechTicketView } | { ok: false; error: "unknown_diagnostic" };

interface TimelineEntry {
  createdAt: Date;
  text: string;
}

/** Baut die tatsächlich ausgeführten Schritte aus den Tabellen (Auftrag E8-05 §3), nie aus dem Freitext. */
function buildStepsTaken(diagnostics: Array<typeof demoTechDiagnostics.$inferSelect>, actions: Array<typeof demoTechActions.$inferSelect>, lang: Language): string[] {
  const entries: TimelineEntry[] = [];
  for (const diagnostic of diagnostics) {
    const label = TECH_TEST_TYPE_LABEL[lang][diagnostic.testType as TechTestType] ?? diagnostic.testType;
    entries.push({
      createdAt: diagnostic.createdAt,
      text: techDiagnosisStepText(label, diagnostic.deviceId, diagnostic.code, lang),
    });
  }
  for (const action of actions) {
    entries.push({ createdAt: action.updatedAt, text: techRestartStepText(action.deviceId, action.status === "done", lang) });
  }
  return entries.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((entry) => entry.text);
}

/**
 * Legt ein Supportticket an (Auftrag E8-05 §3): `diagnosticIds` müssen tatsächlich zu dieser
 * Sitzung gehören (sonst `unknown_diagnostic`, vom Aufrufer als 400 beantwortet - keine
 * erfundenen Messungen). `stepsTaken`/`priority` werden ausschließlich aus den betroffenen
 * Geräten abgeleitet (SIM-U03 -> `priority:"high"`).
 */
export async function createTicket(
  db: Db,
  input: { operationId: string; sessionId: string; summary: string; diagnosticIds: string[]; contactPreference: TechContactPreference },
  lang: Language = "de",
): Promise<CreateTicketResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "tech_ticket_create", async (tx) => {
    const diagnosticRows = await tx
      .select()
      .from(demoTechDiagnostics)
      .where(and(eq(demoTechDiagnostics.sessionId, input.sessionId), inArray(demoTechDiagnostics.id, input.diagnosticIds)));
    if (diagnosticRows.length !== new Set(input.diagnosticIds).size) {
      return { ok: false, error: "unknown_diagnostic" };
    }
    const deviceIds = [...new Set(diagnosticRows.map((row) => row.deviceId))];
    const allDiagnosticsForDevices = await tx
      .select()
      .from(demoTechDiagnostics)
      .where(and(eq(demoTechDiagnostics.sessionId, input.sessionId), inArray(demoTechDiagnostics.deviceId, deviceIds)))
      .orderBy(asc(demoTechDiagnostics.createdAt));
    const allActionsForDevices = await tx
      .select()
      .from(demoTechActions)
      .where(and(eq(demoTechActions.sessionId, input.sessionId), inArray(demoTechActions.deviceId, deviceIds)))
      .orderBy(asc(demoTechActions.updatedAt));
    const stepsTaken = buildStepsTaken(allDiagnosticsForDevices, allActionsForDevices, lang);
    const priority: "normal" | "high" = diagnosticRows.some((row) => row.code === "SIM-U03") ? "high" : "normal";

    const id = `TS-T${randomRefSuffix(6)}`;
    await tx.insert(demoTechTickets).values({
      id,
      sessionId: input.sessionId,
      summary: input.summary,
      diagnosticIds: input.diagnosticIds,
      stepsTaken,
      contactPreference: input.contactPreference,
      priority,
      status: "open",
      deleteAfter: await computeTechDeleteAfter(tx, input.sessionId),
    });
    await markSessionWriteAction(tx, input.sessionId);
    const [row] = await tx.select().from(demoTechTickets).where(eq(demoTechTickets.id, id)).limit(1);
    return { ok: true, ticket: await toTicketView(tx, row!, lang) };
  });
}

// --- tech_find_callback_slots ----------------------------------------------------------------------

const CALLBACK_RESOURCE_KEY = "support-agent";
/** Suchfenster/-spanne analog `lib/service.ts` (Auftrag E8-04c §2-Muster). */
const SEARCH_WINDOW_DAYS = 21;
const DEFAULT_SEARCH_SPAN_DAYS = 6;

function toCallbackSlotViews(candidates: SlotCandidate[], t0: CivilDate, lang: Language): Array<{ slotId: string; date: string; weekdayLabel: string; startTime: string; endTime: string }> {
  return candidates.map((candidate) => {
    const date = t0Offset(t0, candidate.dayOffset);
    return {
      slotId: encodeSlotId(candidate.resourceKey, candidate.dayOffset, candidate.startMinute),
      date: formatCivilDate(date),
      weekdayLabel: weekdayLabel(date, lang),
      startTime: formatMinuteOfDay(candidate.startMinute),
      endTime: formatMinuteOfDay(candidate.startMinute + TECH_RULES.CALLBACK_SLOT_MINUTES),
    };
  });
}

export interface FindTechCallbackSlotsResult {
  slots: ReturnType<typeof toCallbackSlotViews>;
  alternatives: ReturnType<typeof toCallbackSlotViews>;
}

export async function findTechCallbackSlots(
  db: Db,
  input: { sessionId: string; earliestDate?: string; timeOfDay?: TechTimeOfDay; latestDate?: string },
  lang: Language = "de",
): Promise<FindTechCallbackSlotsResult> {
  const t0 = await getSessionT0(db, input.sessionId);
  let fromOffsetDays = 1;
  if (input.earliestDate) {
    fromOffsetDays = Math.max(1, nightsBetween(t0, parseCivilDate(input.earliestDate)));
  }
  let toOffsetDays = fromOffsetDays + DEFAULT_SEARCH_SPAN_DAYS;
  if (input.latestDate) {
    toOffsetDays = Math.max(fromOffsetDays, nightsBetween(t0, parseCivilDate(input.latestDate)));
  }
  toOffsetDays = Math.min(toOffsetDays, fromOffsetDays + SEARCH_WINDOW_DAYS);

  const candidates = await findCalendarSlots(db, {
    scenario: "techsupport",
    resourceKeys: [CALLBACK_RESOURCE_KEY],
    durationMinutes: TECH_RULES.CALLBACK_SLOT_MINUTES,
    fromOffsetDays,
    toOffsetDays,
    sessionId: input.sessionId,
    limit: 3,
    timeOfDay: input.timeOfDay,
  });
  const slots = toCallbackSlotViews(candidates, t0, lang);

  let alternatives: ReturnType<typeof toCallbackSlotViews> = [];
  if (slots.length === 0 && input.timeOfDay) {
    const otherTimeOfDay: TechTimeOfDay = input.timeOfDay === "morning" ? "afternoon" : "morning";
    const altCandidates = await findCalendarSlots(db, {
      scenario: "techsupport",
      resourceKeys: [CALLBACK_RESOURCE_KEY],
      durationMinutes: TECH_RULES.CALLBACK_SLOT_MINUTES,
      fromOffsetDays,
      toOffsetDays,
      sessionId: input.sessionId,
      limit: 2,
      timeOfDay: otherTimeOfDay,
    });
    alternatives = toCallbackSlotViews(altCandidates, t0, lang);
  }
  return { slots, alternatives };
}

// --- tech_book_callback -------------------------------------------------------------------------------

export type BookTechCallbackResult = { ok: true; ticket: TechTicketView } | (CalendarRejectionResult & { ok: false }) | { ok: false; error: "stale_version" | "not_found" | "unknown_ticket" };

export async function bookTechCallback(
  db: Db,
  input: { operationId: string; sessionId: string; ticketId: string; expectedVersion: number; slotId: string },
  lang: Language = "de",
): Promise<BookTechCallbackResult> {
  const slot = decodeSlotId(input.slotId);
  if (!slot) {
    return { ok: false, error: "unknown_resource" };
  }
  return withIdempotency(db, input.operationId, input.sessionId, "tech_callback_book", async (tx) => {
    const [ticket] = await tx.select().from(demoTechTickets).where(and(eq(demoTechTickets.sessionId, input.sessionId), eq(demoTechTickets.id, input.ticketId))).limit(1);
    if (!ticket) {
      return { ok: false, error: "unknown_ticket" };
    }
    if (ticket.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }
    const commitResult = await commitAppointmentTx(tx, {
      sessionId: input.sessionId,
      scenario: "techsupport",
      resourceKey: slot.resourceKey,
      dayOffset: slot.dayOffset,
      startMinute: slot.startMinute,
      durationMinutes: TECH_RULES.CALLBACK_SLOT_MINUTES,
      caseRef: input.ticketId,
    });
    if (!commitResult.ok) {
      return commitResult;
    }
    await tx
      .update(demoTechTickets)
      .set({ appointmentId: commitResult.appointment.id, status: "callback_scheduled", version: ticket.version + 1, updatedAt: new Date() })
      .where(eq(demoTechTickets.id, input.ticketId));
    const [updated] = await tx.select().from(demoTechTickets).where(eq(demoTechTickets.id, input.ticketId)).limit(1);
    return { ok: true, ticket: await toTicketView(tx, updated!, lang) };
  });
}

// --- GET /api/session/:id/techsupport/state -------------------------------------------------------

export interface TechSessionState {
  role: { id: string; displayName: string; summary: string; contractRef: string } | null;
  devices: TechDeviceView[];
  diagnostics: TechDiagnosticView[];
  diagnosisState: TechDiagnosisState;
  actions: Array<{ actionId: string; deviceId: string; status: TechActionStatus; createdAt: string }>;
  tickets: TechTicketView[];
  t0Date: string | null;
}

export async function getTechSessionState(db: Db, sessionId: string, lang: Language = "de"): Promise<TechSessionState> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId) {
    return { role: null, devices: [], diagnostics: [], diagnosisState: "unexamined", actions: [], tickets: [], t0Date: session?.t0Date ?? null };
  }
  await ensureTechDevicesMaterialized(db, sessionId, session.selectedRoleId);

  const [role] = await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
  const seed = role?.seed as TechRoleSeedData | undefined;
  const deviceRows = await db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, sessionId));
  const diagnosticRows = await db.select().from(demoTechDiagnostics).where(eq(demoTechDiagnostics.sessionId, sessionId)).orderBy(desc(demoTechDiagnostics.createdAt));
  const actionRows = await db.select().from(demoTechActions).where(eq(demoTechActions.sessionId, sessionId)).orderBy(desc(demoTechActions.createdAt));
  const ticketRows = await db.select().from(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId)).orderBy(asc(demoTechTickets.createdAt));
  const tickets = await Promise.all(ticketRows.map((row) => toTicketView(db, row, lang)));
  const diagnosisState = await computeDiagnosisState(db, sessionId);

  return {
    role: role ? { id: role.id, displayName: role.displayName, summary: roleSummaryText(role.id, role.summary, lang), contractRef: seed?.contractRef ?? "" } : null,
    devices: deviceRows.map((row) => toDeviceView(row, lang)),
    diagnostics: diagnosticRows.map(toDiagnosticView),
    diagnosisState,
    actions: actionRows.map((row) => ({ actionId: row.id, deviceId: row.deviceId, status: row.status as TechActionStatus, createdAt: row.createdAt.toISOString() })),
    tickets,
    t0Date: session.t0Date,
  };
}
