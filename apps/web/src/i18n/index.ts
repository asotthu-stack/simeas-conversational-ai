import type { ReleasedWebLanguage } from "@simeas/shared";
import de from "./de.json";
import en from "./en.json";
import hu from "./hu.json";

type Dictionary = typeof de;
export type TranslationKey = keyof Dictionary;

const dictionaries: Record<ReleasedWebLanguage, Partial<Record<TranslationKey, string>>> = { de, en, hu };

/**
 * Aktuell aktive Sprache für alle `t()`/`tf()`-Aufrufe ohne expliziten `locale`-Parameter -
 * gesetzt von `LocaleProvider` (routes/LocaleContext.tsx) synchron beim Rendern, bevor Kinder
 * gerendert werden. So bleiben die hunderten bestehenden `t("…")`-Aufrufe im Code unverändert
 * (Auftrag E10-01 §A1: "bestehende Aufrufe möglichst unverändert lassen"), ohne die Sprache durch
 * jede Komponente einzeln durchreichen zu müssen.
 */
let activeLocale: ReleasedWebLanguage = "de";

export function setActiveLocale(locale: ReleasedWebLanguage): void {
  activeLocale = locale;
}

export function getActiveLocale(): ReleasedWebLanguage {
  return activeLocale;
}

/** `en.json`/`hu.json` lassen `admin.*` bewusst aus (Admin-Bereich bleibt deutsch) - Rückfall auf `de`. */
export function t(key: TranslationKey, locale: ReleasedWebLanguage = activeLocale): string {
  return dictionaries[locale]?.[key] ?? dictionaries.de[key] ?? key;
}

/** Wie t(), ersetzt aber `{platzhalter}` im Text durch die übergebenen Werte. */
export function tf(key: TranslationKey, values: Record<string, string | number>, locale: ReleasedWebLanguage = activeLocale): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    t(key, locale),
  );
}
