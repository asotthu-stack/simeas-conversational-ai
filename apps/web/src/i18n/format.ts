import type { ReleasedWebLanguage } from "@simeas/shared";

/**
 * Auftrag E10-01 §A4 (PM-Entscheidung): Englisch im en-GB-Stil (Tag Monat Jahr, 24-Stunden-Uhr,
 * Euro `€`) statt en-US. Ein Helfer für alle vormals fest auf `"de-DE"` verdrahteten Stellen.
 * Auftrag E11-01a: `hu-HU` (Datum "3. október", Wochentage klein, 24-Stunden-Uhr, Dezimalkomma).
 */
const LOCALE_TAG: Record<ReleasedWebLanguage, string> = { de: "de-DE", en: "en-GB", hu: "hu-HU" };

export function localeTag(locale: ReleasedWebLanguage): string {
  return LOCALE_TAG[locale];
}

const DEFAULT_DATE_OPTIONS: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
const DEFAULT_TIME_OPTIONS: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
const DEFAULT_DATETIME_OPTIONS: Intl.DateTimeFormatOptions = { ...DEFAULT_DATE_OPTIONS, ...DEFAULT_TIME_OPTIONS };

export function formatDate(locale: ReleasedWebLanguage, value: string | number | Date, options: Intl.DateTimeFormatOptions = DEFAULT_DATE_OPTIONS): string {
  return new Date(value).toLocaleDateString(localeTag(locale), options);
}

export function formatTime(locale: ReleasedWebLanguage, value: string | number | Date, options: Intl.DateTimeFormatOptions = DEFAULT_TIME_OPTIONS): string {
  return new Date(value).toLocaleTimeString(localeTag(locale), options);
}

export function formatDateTime(locale: ReleasedWebLanguage, value: string | number | Date, options: Intl.DateTimeFormatOptions = DEFAULT_DATETIME_OPTIONS): string {
  return new Date(value).toLocaleString(localeTag(locale), options);
}

export function formatWeekday(locale: ReleasedWebLanguage, value: string | number | Date, options: Intl.DateTimeFormatOptions = { weekday: "long" }): string {
  return new Date(value).toLocaleDateString(localeTag(locale), options);
}

export function formatCurrencyEur(locale: ReleasedWebLanguage, amount: number): string {
  // Auftrag E11-01a: `currencyDisplay: "narrowSymbol"` erzwingen - die hu-HU-CLDR-Daten liefern
  // für den Standard-`"symbol"`-Stil den Code "EUR" statt "€" (de-DE/en-GB bleiben mit
  // `narrowSymbol` unverändert "€"), PM-Vorgabe ist aber durchgehend "16 €".
  return amount.toLocaleString(localeTag(locale), { style: "currency", currency: "EUR", currencyDisplay: "narrowSymbol" });
}

export function formatNumber(locale: ReleasedWebLanguage, amount: number, options?: Intl.NumberFormatOptions): string {
  return amount.toLocaleString(localeTag(locale), options);
}
