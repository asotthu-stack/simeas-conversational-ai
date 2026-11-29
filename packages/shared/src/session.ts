import { z } from "zod";
import { QualityAnalysisModeSchema } from "./consent.js";
import { ScenarioIdSchema } from "./scenario.js";

/**
 * Sitzungszustände gemäß SIMEAS-Konzept §5.
 */
export const SessionStateSchema = z.enum([
  "preparing",
  "connecting",
  "active",
  "ended",
  "expired",
  "aborted",
]);

export type SessionState = z.infer<typeof SessionStateSchema>;

/**
 * Antwort von `GET /api/session/mode` (Auftrag E4-02 §1, erweitert in
 * E6-01 §6): teilt der SPA mit, ob ein Testcode-Zugang möglich ist
 * (`test`/`dev`) und ob das Ticketsystem sowie freie Kapazität zur Verfügung
 * stehen. Enthält bewusst keine internen Zahlen (Kontingente, Zähler).
 */
/**
 * Auftrag E8-01 §1: Zustand je Szenario, damit die SPA "folgt" zuverlässig anzeigen kann.
 * `enabled` = Admin-Freischaltung (`SCENARIOS_ENABLED`), `agentConfigured` = ein
 * `ELEVENLABS_AGENT_ID_<SCENARIO>` (bzw. für `shop` ersatzweise `..._SHOP_TEST`) ist gesetzt.
 * Ein Sitzungsstart für ein Szenario ohne konfigurierten Agenten scheitert unabhängig von
 * `enabled` mit `503 scenario_unavailable` (siehe `lib/agents.ts` `resolveAgentId`).
 */
export const ScenarioModeStatusSchema = z.object({
  enabled: z.boolean(),
  agentConfigured: z.boolean(),
  /**
   * Auftrag E10-02a: Verfügbarkeit je Gesprächssprache (= aktiviert UND ein Agent dieser Sprache
   * konfiguriert, siehe `lib/agents.ts` `resolveAgentId`/`isAgentConfigured`). `enabled`/
   * `agentConfigured` oben bleiben unverändert (Rückwärtskompatibilität, Deutsch) - `languages`
   * ist eine reine Ergänzung. `hu` (Auftrag E11-02a §3) ist optional, nicht `z.boolean()` wie
   * `de`/`en`: `RELEASED_WEB_LANGUAGES` bleibt de/en (Auftrag E11-02a, Freigabe folgt erst in
   * E11-01a), bestehende Mock-/Testobjekte in `apps/web` ohne `hu`-Feld bleiben dadurch gültig;
   * die echte API-Antwort setzt `hu` trotzdem immer explizit (nie weggelassen).
   */
  languages: z.object({ de: z.boolean(), en: z.boolean(), hu: z.boolean().optional() }),
});
export type ScenarioModeStatus = z.infer<typeof ScenarioModeStatusSchema>;

export const SessionModeResponseSchema = z.object({
  mode: z.enum(["test", "prod"]),
  ticketing: z.boolean(),
  maintenance: z.boolean(),
  /** Auftrag E7-01 §2: admin-gepflegter Wartungstext, leer wenn keiner gesetzt ist. */
  maintenanceMessage: z.string(),
  capacityAvailable: z.boolean(),
  /**
   * Auftrag E12-01 §2: Grund, warum `capacityAvailable` gerade `false` ist (nur gesetzt, wenn
   * tatsächlich eine Kapazitätssperre greift - unabhängig von `maintenance`, die separat geprüft
   * wird). "credits": ElevenLabs-Guthaben unter `CREDITS_BLOCK_REMAINING`.
   */
  capacityUnavailableReason: z.enum(["concurrency", "quota", "credits"]).nullable(),
  /** Auftrag E8-01 §1: je Szenario Freischaltung UND Agentenkonfiguration. */
  scenarios: z.record(ScenarioIdSchema, ScenarioModeStatusSchema),
  /** Auftrag E9-02 §B2: aktueller Qualitätsanalyse-Modus, steuert Einwilligungs-Oberfläche/-Widerruf. */
  qualityAnalysis: QualityAnalysisModeSchema,
});

export type SessionModeResponse = z.infer<typeof SessionModeResponseSchema>;

/**
 * SSE-Ereignis `session.terminated` (Auftrag E7-01 §3): der Betreiber hat die
 * Sitzung per Notstopp beendet. Bislang der einzige Grund; als String statt
 * Enum belassen, falls ein künftiger Betriebsgrund hinzukommt.
 */
export const SessionTerminatedEventSchema = z.object({
  reason: z.literal("emergency_stop"),
});

export type SessionTerminatedEvent = z.infer<typeof SessionTerminatedEventSchema>;
