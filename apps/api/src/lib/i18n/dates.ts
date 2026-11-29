/**
 * Sprachabhängige Wochentags-/Datumsbezeichnungen (Auftrag E10-02b §1.1, erweitert um Ungarisch
 * in E11-02a §1) - ersetzt die vier Kopien `WEEKDAY_LABELS_DE`/`SHOP_WEEKDAY_LABELS_DE` in
 * `lib/hotel.ts`, `lib/service.ts`, `lib/shop.ts`, `lib/tech-simulator.ts`. `Intl.DateTimeFormat`
 * mit `timeZone: "UTC"`, weil `CivilDate` bereits ein aufgelöstes bürgerliches Datum ohne
 * Uhrzeit/Zeitzone ist (wie `weekdayOf`/`addCalendarDays` in `demo-dates.ts`) - keine erneute
 * Zeitzonenumrechnung nötig. Deutsche/englische Ausgaben byte-identisch zu den bisherigen
 * hartcodierten Tabellen (geprüft gegen `Intl.DateTimeFormat("de-DE"/"en-GB", { weekday: "long" })`).
 * Ungarische Wochentage sind bereits kleingeschrieben ("csütörtök"), das Datumsformat lautet
 * "október 30." (geprüft gegen `Intl.DateTimeFormat("hu-HU", ...)`, PM-Vorgabe E11-02a).
 */

import type { Language } from "@simeas/shared";
import type { CivilDate } from "../demo-dates.js";
import { EMOTIVE_RULES } from "../scenario-rules.js";

const LOCALE_BY_LANG: Record<Language, string> = { de: "de-DE", en: "en-GB", hu: "hu-HU" };

/** Locale-Tag je Sprache (z. B. für `Date.prototype.toLocaleDateString`), s. `routes/{service,techsupport}-session.ts`. */
export function localeFor(lang: Language): string {
  return LOCALE_BY_LANG[lang];
}

function toUtcDate(date: CivilDate): Date {
  return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

const WEEKDAY_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
  de: new Intl.DateTimeFormat(LOCALE_BY_LANG.de, { weekday: "long", timeZone: "UTC" }),
  en: new Intl.DateTimeFormat(LOCALE_BY_LANG.en, { weekday: "long", timeZone: "UTC" }),
  hu: new Intl.DateTimeFormat(LOCALE_BY_LANG.hu, { weekday: "long", timeZone: "UTC" }),
};

/** "Mittwoch" (de) / "Wednesday" (en) / "szerda" (hu). */
export function weekdayLabel(date: CivilDate, lang: Language): string {
  return WEEKDAY_FORMATTERS[lang].format(toUtcDate(date));
}

const DATE_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
  de: new Intl.DateTimeFormat(LOCALE_BY_LANG.de, { day: "numeric", month: "long", timeZone: "UTC" }),
  en: new Intl.DateTimeFormat(LOCALE_BY_LANG.en, { day: "numeric", month: "long", timeZone: "UTC" }),
  hu: new Intl.DateTimeFormat(LOCALE_BY_LANG.hu, { day: "numeric", month: "long", timeZone: "UTC" }),
};

/** "30. September" (de) / "30 September" (en-GB) / "október 30." (hu-HU). */
export function dateLabel(date: CivilDate, lang: Language): string {
  return DATE_FORMATTERS[lang].format(toUtcDate(date));
}

const SPOKEN_PARTS_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
  de: spokenPartsFormatter("de"),
  en: spokenPartsFormatter("en"),
  hu: spokenPartsFormatter("hu"),
};

function spokenPartsFormatter(lang: Language): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(LOCALE_BY_LANG[lang], {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: EMOTIVE_RULES.TIME_ZONE,
  });
}

/**
 * Gesprochene Form eines echten Zeitpunkts in der Zeitzone der Demo-Praxis (E15-07a): de
 * "Montag, 19. Oktober, 9:20 Uhr", en "Monday, 19 October, 9:20", hu "hétfő, október 19., 9:20".
 * Bewusst ohne ISO-Zeichen ("T", "Z") - der Sprachagent liest dieses Feld wörtlich vor.
 */
export function spokenDateTimeLabel(instant: Date, lang: Language): string {
  const parts = Object.fromEntries(SPOKEN_PARTS_FORMATTERS[lang].formatToParts(instant).map((p) => [p.type, p.value]));
  const time = `${Number(parts.hour)}:${parts.minute}`;
  if (lang === "de") return `${parts.weekday}, ${parts.day}. ${parts.month}, ${time} Uhr`;
  if (lang === "hu") return `${parts.weekday}, ${parts.month} ${parts.day}., ${time}`;
  return `${parts.weekday}, ${parts.day} ${parts.month}, ${time}`;
}
