import { z } from "zod";

export const LanguageSchema = z.enum(["de", "en", "hu"]);

export type Language = z.infer<typeof LanguageSchema>;

/**
 * Auftrag E10-01 (PM-Entscheidung), erweitert um Auftrag E11-01a: freigegebene Websprachen,
 * sichtbar im Sprachumschalter. `hu` ist seit E11-01a freigegeben (Rechtstexte folgen erst in
 * E11-01b, bis dahin zeigen die ungarischen Rechtsseiten die englische Fassung mit Hinweis).
 */
export const RELEASED_WEB_LANGUAGES = ["de", "en", "hu"] as const satisfies readonly Language[];

export type ReleasedWebLanguage = (typeof RELEASED_WEB_LANGUAGES)[number];

/**
 * Auftrag E10-02a: Validierung für jeden Client-Wert, der eine Gesprächs-/Ticketsprache angibt
 * (Sitzungsstart, Ticketanforderung, Bewerbercode) - lässt nur die freigegebenen Websprachen zu
 * (siehe `RELEASED_WEB_LANGUAGES` oben).
 */
export const ReleasedWebLanguageSchema = z.enum(RELEASED_WEB_LANGUAGES);
