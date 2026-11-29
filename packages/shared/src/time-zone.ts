/**
 * Projektweite Zeitzone der Demo (Auftrag E15-07c §2, Befund B-10): einzige Quelle für API
 * (`DEMO_TIME_ZONE` in `apps/api/src/lib/demo-dates.ts`, davon abgeleitet `EMOTIVE_RULES.TIME_ZONE`)
 * und Web (Zeitanzeige des Patientenservice in `demo/real-scenario/emotive/data.ts`) - kein zweites
 * Literal in einer Anzeigeschicht.
 */
export const DEMO_TIME_ZONE = "Europe/Budapest";
