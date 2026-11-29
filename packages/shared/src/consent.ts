import { z } from "zod";
import { RELEASED_WEB_LANGUAGES, type ReleasedWebLanguage } from "./language.js";

/**
 * Auftrag E9-02 §B1: Umschalter für die Qualitätsanalyse. `off` (Standard) - es wird nie
 * eine Einwilligung gespeichert, keine Transkripte/Werkzeugprotokolle laufen in den
 * Qualitätsbereich. `claude_api` - bisheriges Verhalten (Einwilligung v2), die eigentliche
 * automatische Auswertung über die Anthropic-API folgt in einem eigenen Auftrag.
 */
export const QUALITY_ANALYSIS_MODES = ["off", "claude_api"] as const;
export type QualityAnalysisMode = (typeof QUALITY_ANALYSIS_MODES)[number];
export const QualityAnalysisModeSchema = z.enum(QUALITY_ANALYSIS_MODES);

/**
 * Auftrag E7-03 §1: Version des im Vorbereitungsschritt angezeigten
 * Einwilligungstexts (`de.json` `realShop.consent.body`/`realScenario.consent.body`). Wird vom
 * Backend beim Setzen der Einwilligung serverseitig gestempelt (`sessions.consent_text_version`).
 * Bei einer inhaltlichen Textänderung wird die betroffene Sprachversion erhöht. Auftrag E9-01
 * Teil B (B4.5): v1 -> v2, Text durch die freigegebenen Rechtstexte
 * (`Docs/Recht/SIMEAS-Rechtstexte-Entwurf-v1.md`) ersetzt.
 *
 * Auftrag E10-01c Teil C2: je Sprache eine eigene Version (Deutsch `v2`, Englisch `v2-en`, siehe
 * `apps/web/src/legal/content.ts`). Die SPA zeigt den Text der gerade aktiven Sprache (`useLocale()`)
 * und sendet die zugehörige Version in `POST /api/session/start` mit; das Backend akzeptiert nur
 * Werte aus `CONSENT_TEXT_VERSIONS` (kein Vertrauen in eine freie Zeichenkette) und stempelt
 * genau den gesendeten, geprüften Wert - nie einen serverseitig geratenen.
 *
 * Auftrag E11-01a: `v2-hu` analog `v2-en` angelegt. Auftrag E11-01b §1: zeigt jetzt die eigene
 * ungarische Rechtstextfassung (`getLegalSectionsHu` in `legal/content.ts`).
 */
export const CONSENT_TEXT_VERSION_BY_LOCALE: Record<ReleasedWebLanguage, string> = { de: "v2", en: "v2-en", hu: "v2-hu" };
export const CONSENT_TEXT_VERSIONS = RELEASED_WEB_LANGUAGES.map((locale) => CONSENT_TEXT_VERSION_BY_LOCALE[locale]) as [string, ...string[]];
export const ConsentTextVersionSchema = z.enum(CONSENT_TEXT_VERSIONS);
export type ConsentTextVersion = z.infer<typeof ConsentTextVersionSchema>;
/** Rückwärtskompatibel: deutsche (Standard-)Version, z. B. für Selbsttest-/Admin-Code ohne Sprachbezug. */
export const CONSENT_TEXT_VERSION = CONSENT_TEXT_VERSION_BY_LOCALE.de;

/**
 * Auftrag E9-01 Teil B (B4.3): Version der Pflicht-Bestätigung vor `POST /api/ticket/request`
 * ("mindestens 16 Jahre alt, Hinweise zur Demo-Nutzung gelesen") - unabhängig von
 * `CONSENT_TEXT_VERSION` oben, weil es sich um eine andere Erklärung handelt (Nutzungsbedingungen,
 * keine datenschutzrechtliche Einwilligung, siehe Entwurf B4.3). Serverseitig in
 * `tickets.terms_version` gestempelt (`lib/tickets.ts` `requestTicket`).
 *
 * Auftrag E10-01c Teil C2: wie oben je Sprache versioniert (Deutsch `v1`, Englisch `v1-en`).
 * Auftrag E11-01a: `v1-hu` analog angelegt. Auftrag E11-01b §1: zeigt jetzt die eigene ungarische
 * Fassung (siehe oben).
 */
export const TICKET_TERMS_VERSION_BY_LOCALE: Record<ReleasedWebLanguage, string> = { de: "v1", en: "v1-en", hu: "v1-hu" };
export const TICKET_TERMS_VERSIONS = RELEASED_WEB_LANGUAGES.map((locale) => TICKET_TERMS_VERSION_BY_LOCALE[locale]) as [string, ...string[]];
export const TicketTermsVersionSchema = z.enum(TICKET_TERMS_VERSIONS);
export type TicketTermsVersion = z.infer<typeof TicketTermsVersionSchema>;
/** Rückwärtskompatibel: deutsche (Standard-)Version, z. B. für interne Admin-/Bewerbungscode-Wege ohne Sprachbezug. */
export const TICKET_TERMS_VERSION = TICKET_TERMS_VERSION_BY_LOCALE.de;

/** `POST /api/session/:id/consent` (Auftrag E7-03 §3): nur Widerruf, kein nachträgliches Opt-in über diesen Weg. */
export const SessionConsentRevokeRequestSchema = z.object({ analysisConsent: z.literal(false) });
export type SessionConsentRevokeRequest = z.infer<typeof SessionConsentRevokeRequestSchema>;

export const SessionConsentRevokeResponseSchema = z.object({ ok: z.literal(true) });
export type SessionConsentRevokeResponse = z.infer<typeof SessionConsentRevokeResponseSchema>;

/** `POST /api/ticket/consent/revoke` (Auftrag E7-03 §3): wirkt auf alle Sitzungen des Tickets. */
export const TicketConsentRevokeResponseSchema = z.object({
  ok: z.literal(true),
  sessionsAffected: z.number().int().nonnegative(),
});
export type TicketConsentRevokeResponse = z.infer<typeof TicketConsentRevokeResponseSchema>;
