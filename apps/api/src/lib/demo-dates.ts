import { DEMO_TIME_ZONE } from "@simeas/shared";

/**
 * T0 und relative Demodaten (Auftrag E8-01 §3, Briefing §0.4): `T0` ist das serverseitig
 * einmal beim Sitzungsstart bestimmte lokale Demo-Datum in `Europe/Budapest`. Alle relativen
 * Beispieldaten ("T0+7", "zweiter kommender Werktag 09:00") werden über die Funktionen hier
 * in konkrete Zeitpunkte übersetzt. Werktag = Montag-Freitag, keine Feiertage (Briefing §0.4).
 *
 * Ohne Zeitzonen-Bibliothek (keine neue Abhängigkeit, Briefing §4.2 "kein Vektordienst" im
 * selben Sparsamkeits-Sinn): `Intl.DateTimeFormat` mit `timeZone: "Europe/Budapest"` liefert die
 * bürgerliche Uhrzeit für einen gegebenen Zeitpunkt; die Umkehrung (bürgerliche Zeit -> UTC)
 * nutzt den Standardtrick "UTC-Zeitstempel raten, tatsächlichen Offset an dieser Stelle
 * nachschlagen, Differenz abziehen" - für Budapest (ein fester Offset über eine ganze
 * Geschäftsstunde hinweg, nie mehrdeutig außerhalb der DST-Umstellungsstunde selbst um 02:00-03:00)
 * eindeutig und für Öffnungszeiten 08:00-17:00 nie in der Umstellungsstunde selbst.
 */

/**
 * Projektweite Zeitzone der Demo (Datenbank-Doku in `db/schema.ts`). Auftrag E15-07b §3 (Befund
 * B-09): `EMOTIVE_RULES.TIME_ZONE` leitet sich hiervon ab. Auftrag E15-07c §2 (Befund B-10): der
 * Wert selbst kommt aus `@simeas/shared`, damit API und Web dieselbe Quelle lesen.
 */
export { DEMO_TIME_ZONE };
const BUDAPEST_TZ = DEMO_TIME_ZONE;

export interface CivilDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

const CIVIL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: BUDAPEST_TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function civilPartsAt(instant: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = CIVIL_FORMATTER.formatToParts(instant);
  const map = Object.fromEntries(parts.filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)])) as Record<string, number>;
  return { year: map.year, month: map.month, day: map.day, hour: map.hour, minute: map.minute, second: map.second };
}

/** Bürgerliches Datum (Europe/Budapest) eines Zeitpunkts - Grundlage für T0. */
export function civilDateInBudapest(instant: Date): CivilDate {
  const { year, month, day } = civilPartsAt(instant);
  return { year, month, day };
}

/**
 * Bürgerliches Datum UND Uhrzeit (Europe/Budapest) eines Zeitpunkts (Auftrag E8-12 §2: Grundlage
 * für die Rückrufzusage-Berechnung in `lib/shop.ts`, die - anders als die Slot-/Kalenderlogik
 * oben - die tatsächliche lokale Uhrzeit von "jetzt" braucht, nicht nur das Datum).
 */
export function civilTimeInBudapest(instant: Date): { date: CivilDate; hour: number; minute: number } {
  const { year, month, day, hour, minute } = civilPartsAt(instant);
  return { date: { year, month, day }, hour, minute };
}

/** Minuten, um die Europe/Budapest an diesem Zeitpunkt gegenüber UTC vorgeht (60 = CET, 120 = CEST). */
function budapestOffsetMinutes(instant: Date): number {
  const { year, month, day, hour, minute, second } = civilPartsAt(instant);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * Übersetzt ein bürgerliches Datum + Uhrzeit in Europe/Budapest in einen konkreten UTC-Zeitpunkt.
 * Zwei Iterationen (erste Schätzung als UTC interpretieren, tatsächlichen Offset an dieser
 * Stelle nachschlagen, korrigieren) - für Zeiten außerhalb der DST-Umstellungsstunde selbst
 * (hier: nie relevant, Geschäftszeiten 08:00-17:00) liefert bereits die erste Korrektur das
 * exakte Ergebnis.
 */
export function civilDateTimeToUtc(date: CivilDate, hour: number, minute: number): Date {
  const guess = new Date(Date.UTC(date.year, date.month - 1, date.day, hour, minute, 0));
  const offset = budapestOffsetMinutes(guess);
  return new Date(guess.getTime() - offset * 60_000);
}

export function formatCivilDate(date: CivilDate): string {
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export function parseCivilDate(value: string): CivilDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`Ungültiges Datum "${value}", erwartet YYYY-MM-DD.`);
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Reine Kalenderarithmetik (keine Zeitzone beteiligt - ein Kalendertag ist überall gleich lang). */
export function addCalendarDays(date: CivilDate, days: number): CivilDate {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

/** 0=Sonntag ... 6=Samstag (reine Kalenderarithmetik, unabhängig von der Zeitzone). */
export function weekdayOf(date: CivilDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

export function isBusinessDay(date: CivilDate): boolean {
  const weekday = weekdayOf(date);
  return weekday >= 1 && weekday <= 5;
}

/** Der nächste Werktag NACH `date` (nie `date` selbst, auch wenn `date` schon ein Werktag ist). */
export function nextBusinessDay(date: CivilDate): CivilDate {
  let candidate = addCalendarDays(date, 1);
  while (!isBusinessDay(candidate)) {
    candidate = addCalendarDays(candidate, 1);
  }
  return candidate;
}

/**
 * Der n-te kommende Werktag nach `from` (Briefing: "zweiter kommender Werktag" = `n=2`).
 * `n` muss mindestens 1 sein.
 */
export function nthUpcomingBusinessDay(from: CivilDate, n: number): CivilDate {
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`nthUpcomingBusinessDay: n muss >= 1 sein, war ${n}.`);
  }
  let candidate = from;
  for (let i = 0; i < n; i++) {
    candidate = nextBusinessDay(candidate);
  }
  return candidate;
}

/** Das serverseitig einmal beim Sitzungsstart bestimmte lokale Demo-Datum (Briefing §0.4). */
export function computeT0(now: Date = new Date()): CivilDate {
  return civilDateInBudapest(now);
}

/** "T0+7"/"T0-2": Kalendertage relativ zu T0, unabhängig von Werktagen. */
export function t0Offset(t0: CivilDate, days: number): CivilDate {
  return addCalendarDays(t0, days);
}

/**
 * Nächtezahl eines Hotelaufenthalts (Anreise inklusive, Abreise exklusiv, Briefing §4.3) -
 * reine Kalendertagsdifferenz, von einer Zeitumstellung zwischen beiden Daten unberührt
 * (Briefing §0.4: "Zeitumstellungen dürfen die Nächtezahl nicht verändern").
 */
export function nightsBetween(arrival: CivilDate, departure: CivilDate): number {
  const arrivalUtc = Date.UTC(arrival.year, arrival.month - 1, arrival.day);
  const departureUtc = Date.UTC(departure.year, departure.month - 1, departure.day);
  return Math.round((departureUtc - arrivalUtc) / 86_400_000);
}

export interface SlotRange {
  start: Date;
  end: Date;
}

/**
 * Löst ein Slotfenster (Datum + Startminute seit Mitternacht + Dauer) in konkrete UTC-Zeitpunkte
 * auf. Start- und Endzeit werden je über die eigene bürgerliche Uhrzeit berechnet (nicht über
 * `start.getTime() + durationMinutes*60000`), damit die Slotdauer in bürgerlicher Zeit exakt
 * erhalten bleibt, selbst wenn ein künftiger Slot einmal eine DST-Umstellung überspannen sollte
 * (Briefing §0.4: "Zeitumstellung darf ... Slotdauer nicht verändern") - bei den hier
 * modellierten Geschäftszeiten (08:00-17:00) kommt das nie vor, die Umsetzung ist unabhängig
 * davon korrekt.
 */
export function slotToUtcRange(date: CivilDate, startMinute: number, durationMinutes: number): SlotRange {
  const startHour = Math.floor(startMinute / 60);
  const startMinuteOfHour = startMinute % 60;
  const start = civilDateTimeToUtc(date, startHour, startMinuteOfHour);

  const endTotalMinutes = startMinute + durationMinutes;
  const endDate = addCalendarDays(date, Math.floor(endTotalMinutes / 1440));
  const endMinuteOfDay = ((endTotalMinutes % 1440) + 1440) % 1440;
  const end = civilDateTimeToUtc(endDate, Math.floor(endMinuteOfDay / 60), endMinuteOfDay % 60);

  return { start, end };
}
