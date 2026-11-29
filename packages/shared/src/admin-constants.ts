/**
 * Reine Laufzeitkonstanten für den Admin-Vertrag (Vertrag §3.1/§3.2), bewusst OHNE Zod-Import.
 *
 * Befund E7-02 (Bundle-Prüfung): `apps/web/src/admin/*` importiert diese Werte als echte
 * Laufzeitwerte (kein `import type`) - solange sie in derselben Datei wie die Zod-Schemas
 * (`admin.ts`) stehen, zieht das den kompletten `zod`-Läufer (~28 kB gzip) in das eigentlich
 * eager geladene Hauptbündel, weil Rollup nicht zuverlässig erkennt, dass die ungenutzten
 * `z.object(...)`-Aufrufe nebenan seiteneffektfrei sind (empirisch mit einem echten Build
 * geprüft: vor der Trennung erschien ein neuer, aus `index.js` referenzierter Shared-Chunk
 * mit Zod-Quelltext). Diese Datei enthält deshalb ausschließlich Werte ohne Zod-Abhängigkeit;
 * `admin.ts` importiert sie für seine eigenen Schema-Definitionen.
 */

export const ADMIN_SESSION_COOKIE = "simeas_admin";
export const ADMIN_CSRF_COOKIE = "simeas_admin_csrf";
export const ADMIN_CSRF_HEADER = "x-simeas-csrf";

/** Muss mit `SETTING_KEYS` in `apps/api/src/lib/admin/runtime-settings.ts` übereinstimmen. */
export const ADMIN_SETTING_KEYS = [
  "TICKETS_PER_EMAIL_PER_DAY",
  "TICKETS_PER_DAY_GLOBAL",
  "TICKET_BUDGET_SECONDS",
  "MAX_CONCURRENT_SESSIONS",
  "MAX_MINUTES_PER_DAY",
  "MAX_MINUTES_PER_MONTH",
  "MAINTENANCE_MODE",
  "MAINTENANCE_MESSAGE",
  "SCENARIOS_ENABLED",
  "QUALITY_ANALYSIS_MODE",
  // Auftrag E12-01 §2: Schwellen für die ElevenLabs-Guthabenwarnung/-sperre.
  "CREDITS_WARN_PERCENT",
  "CREDITS_BLOCK_REMAINING",
  // Auftrag E16-02 §3: Umfang des täglichen ElevenLabs-Aufräumlaufs (account|simeas).
  "ELEVENLABS_SWEEP_SCOPE",
] as const;

export type AdminSettingKey = (typeof ADMIN_SETTING_KEYS)[number];

/**
 * Numerische Grenzen je Schlüssel für die Formularvalidierung im Frontend (Vertrag §3.2).
 * Das Backend liefert nur einen menschenlesbaren `bounds`-Text (`SettingsOverviewEntry.bounds`),
 * keine strukturierten Grenzen - diese Tabelle ist deshalb eine bewusste Abschrift der
 * `SETTINGS`-Definitionen in `apps/api/src/lib/admin/runtime-settings.ts` und muss bei einer
 * Änderung dort von Hand nachgezogen werden (serverseitig bleibt die Zod-Prüfung ohnehin
 * maßgeblich - eine veraltete Abschrift führt höchstens zu einer zu spät/früh angezeigten
 * Client-Fehlermeldung, nie zu einem falsch akzeptierten Wert).
 */
export const ADMIN_NUMERIC_SETTING_BOUNDS: Partial<Record<AdminSettingKey, { min: number; max: number }>> = {
  TICKETS_PER_EMAIL_PER_DAY: { min: 1, max: 2 },
  TICKETS_PER_DAY_GLOBAL: { min: 1, max: 10_000 },
  TICKET_BUDGET_SECONDS: { min: 60, max: 900 },
  MAX_CONCURRENT_SESSIONS: { min: 1, max: 20 },
  MAX_MINUTES_PER_DAY: { min: 1, max: 100_000 },
  MAX_MINUTES_PER_MONTH: { min: 1, max: 1_000_000 },
  CREDITS_WARN_PERCENT: { min: 0, max: 100 },
  CREDITS_BLOCK_REMAINING: { min: 0, max: 1_000_000 },
};

export const ADMIN_MAINTENANCE_MESSAGE_MAX_LENGTH = 300;
