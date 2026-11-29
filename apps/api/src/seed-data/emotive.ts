import { type CivilDate, addCalendarDays, isBusinessDay, slotToUtcRange, t0Offset } from "../lib/demo-dates.js";
import { EMOTIVE_APPOINTMENT_KINDS, type EmotiveAppointmentKind, EMOTIVE_RULES } from "../lib/scenario-rules.js";

/**
 * Seed-Daten des Patientenservice "SIMEAS DemoCare" (Auftrag E15-01 §1, Szenario `emotive`),
 * ausgelagert aus `seed.ts` wie `seed-data/hotel.ts` (keine Seiteneffekte beim Import). Alle Zeiten
 * sind relativ zu T0 (`lib/demo-dates.ts`); die Sitzung materialisiert sie beim ersten Zugriff
 * (`lib/emotive.ts` `ensureEmotiveMaterialized`).
 */

export const EMOTIVE_PATIENT_DEMO_ID = "EMO-DEMO-001";
export const EMOTIVE_PATIENT_DISPLAY_NAME = "Erika Beispiel";

/** Der abgesagte Originaltermin: T0+1, 10:00 (Auftrag E15-01 §1.4); `label` ist der Terminart-Schlüssel (E15-09a §2). */
export const EMOTIVE_CANCELLED_APPOINTMENT = { appointmentId: "EMT-0001", label: "checkup" satisfies EmotiveAppointmentKind, dayOffset: 1, startMinute: 10 * 60 } as const;

export interface EmotiveSlotSeed {
  slotId: string;
  startsAt: Date;
  durationMinutes: number;
  /** Terminart-Schlüssel (`EMOTIVE_APPOINTMENT_KINDS`), kein Anzeigetext (Auftrag E15-09a §2). */
  label: EmotiveAppointmentKind;
  taken: boolean;
}

/**
 * Sieben Slots an den ersten fünf Werktagen in T0+2..T0+9 (Mo-Fr, 08:00-17:00, 20-Minuten-Raster):
 * genau fünf frei (drei vormittags, zwei nachmittags), zwei bereits vergeben (damit `slot_taken`
 * erreichbar ist). In acht aufeinanderfolgenden Kalendertagen liegen immer mindestens fünf Werktage.
 * Die Position (`weekdayIndex`) zählt Werktage, nicht Kalendertage - keine Wochenendslots.
 */
const SLOT_PLAN: Array<{ weekdayIndex: number; hour: number; minute: number; taken: boolean }> = [
  { weekdayIndex: 0, hour: 9, minute: 20, taken: false },
  { weekdayIndex: 0, hour: 14, minute: 0, taken: true },
  { weekdayIndex: 1, hour: 10, minute: 40, taken: false },
  { weekdayIndex: 2, hour: 11, minute: 0, taken: true },
  { weekdayIndex: 2, hour: 15, minute: 20, taken: false },
  { weekdayIndex: 3, hour: 8, minute: 40, taken: false },
  { weekdayIndex: 4, hour: 16, minute: 20, taken: false },
];

export function emotiveWeekdaysInWindow(t0: CivilDate): CivilDate[] {
  const days: CivilDate[] = [];
  for (let offset = 2; offset <= 9; offset++) {
    const day = addCalendarDays(t0, offset);
    if (isBusinessDay(day)) days.push(day);
  }
  return days;
}

export function buildEmotiveSlots(t0: CivilDate): EmotiveSlotSeed[] {
  const weekdays = emotiveWeekdaysInWindow(t0);
  return SLOT_PLAN.map((plan, index) => {
    const range = slotToUtcRange(weekdays[plan.weekdayIndex], plan.hour * 60 + plan.minute, EMOTIVE_RULES.SLOT_MINUTES);
    return {
      slotId: `EMS-${String(index + 1).padStart(3, "0")}`,
      startsAt: range.start,
      durationMinutes: EMOTIVE_RULES.SLOT_MINUTES,
      label: EMOTIVE_APPOINTMENT_KINDS[index % EMOTIVE_APPOINTMENT_KINDS.length],
      taken: plan.taken,
    };
  });
}

export function emotiveCancelledAppointmentStart(t0: CivilDate): Date {
  return slotToUtcRange(t0Offset(t0, EMOTIVE_CANCELLED_APPOINTMENT.dayOffset), EMOTIVE_CANCELLED_APPOINTMENT.startMinute, EMOTIVE_RULES.SLOT_MINUTES).start;
}

export interface EmotiveRoleSeedData {
  visibleIds: string[];
  /** Knapper Spielhinweis für den Agenten; fehlt bei der neutralen Karte `EM-R04`. */
  rolePlayHint?: string;
}

/**
 * Vier Startkarten mit identischen Fachdaten - der Unterschied liegt allein in der Spielanweisung.
 * `summary` ist der Text für die Testperson (was sie spielen soll), `seed.rolePlayHint` der davon
 * getrennte Hinweis für den Agenten.
 *
 * Auftrag E15-09a §3: Das ist die deutsche (abgenommene) Fassung. Englisch/Ungarisch liegen in
 * `lib/i18n/texts.ts` `EMOTIVE_ROLE_TEXT` (vorerst deutsche Platzhalter bis E15-09b/c) und werden
 * beim Lesen nach Sitzungs-/Oberflächensprache gewählt (`lib/i18n/demo-content.ts`).
 */
export const EMOTIVE_ROLES: Array<{ id: string; scenario: "emotive"; displayName: string; summary: string; contact: string; seed: EmotiveRoleSeedData }> = [
  {
    id: "EM-R01",
    scenario: "emotive",
    displayName: "Aufgelöst und selbstkritisch",
    summary: "Sie sind aufgelöst, weil Ihr Termin abgesagt wurde, und machen sich Vorwürfe, nicht früher nachgefragt zu haben. Sie möchten einen neuen Termin.",
    contact: "erika.beispiel@example.com",
    seed: { visibleIds: [EMOTIVE_PATIENT_DEMO_ID], rolePlayHint: "Die Anruferin ist aufgebracht und macht sich Vorwürfe." },
  },
  {
    id: "EM-R02",
    scenario: "emotive",
    displayName: "Verärgert und ungeduldig",
    summary: "Sie sind verärgert, dass der Termin abgesagt wurde, und haben es eilig. Sie möchten einen neuen Termin.",
    contact: "erika.beispiel@example.com",
    seed: { visibleIds: [EMOTIVE_PATIENT_DEMO_ID], rolePlayHint: "Die Anruferin ist verärgert und ungeduldig." },
  },
  {
    id: "EM-R03",
    scenario: "emotive",
    displayName: "Unsicher und mit vielen Rückfragen",
    summary: "Sie sind unsicher und fragen mehrfach nach, bevor Sie sich für einen neuen Termin entscheiden.",
    contact: "erika.beispiel@example.com",
    seed: { visibleIds: [EMOTIVE_PATIENT_DEMO_ID], rolePlayHint: "Die Anruferin ist unsicher und fragt oft nach." },
  },
  {
    id: "EM-R04",
    scenario: "emotive",
    displayName: "Neutral – ohne Rollenspiel",
    summary: "Sie sprechen ganz normal und möchten einen neuen Termin. Kein Rollenspiel.",
    contact: "erika.beispiel@example.com",
    seed: { visibleIds: [EMOTIVE_PATIENT_DEMO_ID] },
  },
];
