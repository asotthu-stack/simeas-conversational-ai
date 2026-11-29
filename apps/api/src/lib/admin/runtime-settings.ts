import { QUALITY_ANALYSIS_MODES, QualityAnalysisModeSchema, ScenarioIdSchema, type QualityAnalysisMode } from "@simeas/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { DbOrTx } from "../../db/client.js";
import { runtimeSettings, type AdminRole } from "../../db/schema.js";
import { insertAudit } from "./audit.js";

/**
 * Laufzeit-änderbare Schlüssel (Auftrag E7-01 §2). Jeder Schlüssel hat ein
 * Zod-Schema (Grenzen) und einen Standard, der aus `config.ts` abgeleitet
 * wird - ein DB-Wert überschreibt diesen Standard, solange eine Zeile
 * existiert. `SCENARIOS_ENABLED` hat keinen Env-Standard (siehe Kommentar
 * unten); alle übrigen Schlüssel spiegeln exakt den zugehörigen `config.X`-Wert.
 */
export const SETTING_KEYS = [
  "TICKETS_PER_EMAIL_PER_DAY",
  "TICKETS_PER_DAY_GLOBAL",
  "TICKET_BUDGET_SECONDS",
  "MAX_CONCURRENT_SESSIONS",
  "MAX_MINUTES_PER_DAY",
  "MAX_MINUTES_PER_MONTH",
  "MAINTENANCE_MODE",
  "MAINTENANCE_MESSAGE",
  "SCENARIOS_ENABLED",
  // Auftrag E9-02 §B1: Umschalter für die Qualitätsanalyse (off/claude_api) - die businessseitige
  // Prüfung "claude_api nur mit gesetztem ANTHROPIC_API_KEY" sitzt nicht hier (wie bei
  // SCENARIOS_ENABLED/agentConfigured), sondern in routes/admin/settings.ts (409, nicht 400).
  "QUALITY_ANALYSIS_MODE",
  // Auftrag E12-01 §2: Schwellen für die ElevenLabs-Guthabenwarnung/-sperre, kein Env-Standard
  // (feste Vorgabewerte, wie bei SCENARIOS_ENABLED) - Herleitung siehe Bericht E12-01.
  "CREDITS_WARN_PERCENT",
  "CREDITS_BLOCK_REMAINING",
  // Auftrag E16-02 §3: Umfang des täglichen ElevenLabs-Aufräumlaufs.
  "ELEVENLABS_SWEEP_SCOPE",
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

export type ScenarioEnabledMap = Record<z.infer<typeof ScenarioIdSchema>, boolean>;

// Heute nur "shop" real (Auftrag E7-01 §2/Konzept §7); die drei übrigen Szenarien folgen
// in Etappe 8 und sind bis dahin bewusst deaktiviert (kein Agent/Workflow vorhanden).
// `emotive` (Auftrag E15-01) ist bis zur Freigabe in E15-08 aus.
const DEFAULT_SCENARIOS_ENABLED: ScenarioEnabledMap = { shop: true, support: false, hotel: false, techsupport: false, emotive: false };

// Gespeicherte Werte aus der Zeit vor einem neuen Szenario kennen dessen Schlüssel nicht: ein
// strikter Record würde sie komplett verwerfen (Rückfall auf die Vorgabe) bzw. ein PATCH der
// bisherigen Oberfläche würde abgelehnt. Fehlende Schlüssel werden deshalb mit der Vorgabe gefüllt.
const ScenarioMapSchema = z.partialRecord(ScenarioIdSchema, z.boolean()).transform((map): ScenarioEnabledMap => ({ ...DEFAULT_SCENARIOS_ENABLED, ...map }));

interface SettingDef<T> {
  schema: z.ZodType<T>;
  /** Kurzbeschreibung der Grenze für `GET /api/admin/settings` (Menschentext, kein Zod-Introspection-Hack). */
  bounds: string;
  defaultFromConfig: (config: Config) => T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SETTINGS: Record<SettingKey, SettingDef<any>> = {
  TICKETS_PER_EMAIL_PER_DAY: { schema: z.number().int().min(1).max(2), bounds: "1–2", defaultFromConfig: (c) => c.TICKETS_PER_EMAIL_PER_DAY },
  TICKETS_PER_DAY_GLOBAL: { schema: z.number().int().min(1).max(10_000), bounds: "1–10000", defaultFromConfig: (c) => c.TICKETS_PER_DAY_GLOBAL },
  // ≤900: Agent-Deckel (ADR-006, ElevenLabs max_duration_seconds) - ein größerer Wert
  // würde ein Ticket ausstellen, das ein einzelnes Gespräch technisch nie ausschöpfen kann.
  TICKET_BUDGET_SECONDS: { schema: z.number().int().min(60).max(900), bounds: "60–900 (Agent-Deckel, ADR-006)", defaultFromConfig: (c) => c.TICKET_BUDGET_SECONDS },
  // Obergrenze 20: kein technisches Limit, sondern eine Betriebsschranke gegen einen
  // Tippfehler - der tatsächlich tragende Deckel ist `agent_concurrency_limit` im
  // ElevenLabs-Dashboard (laut E6-04-Prüfbericht Nachtrag aktuell 1 für den Testagenten);
  // ein hier gesetzter höherer Wert bleibt wirkungslos, wenn der Agent selbst blockiert.
  MAX_CONCURRENT_SESSIONS: { schema: z.number().int().min(1).max(20), bounds: "1–20 (Hinweis: wirkt nur bis zum agent_concurrency_limit im ElevenLabs-Dashboard)", defaultFromConfig: (c) => c.MAX_CONCURRENT_SESSIONS },
  MAX_MINUTES_PER_DAY: { schema: z.number().int().min(1).max(100_000), bounds: "1–100000", defaultFromConfig: (c) => c.MAX_MINUTES_PER_DAY },
  MAX_MINUTES_PER_MONTH: { schema: z.number().int().min(1).max(1_000_000), bounds: "1–1000000", defaultFromConfig: (c) => c.MAX_MINUTES_PER_MONTH },
  MAINTENANCE_MODE: { schema: z.boolean(), bounds: "true/false", defaultFromConfig: (c) => c.MAINTENANCE_MODE },
  MAINTENANCE_MESSAGE: { schema: z.string().max(300), bounds: "max. 300 Zeichen", defaultFromConfig: (c) => c.MAINTENANCE_MESSAGE },
  SCENARIOS_ENABLED: { schema: ScenarioMapSchema, bounds: "Map je Szenario (shop|support|hotel|techsupport|emotive) -> true/false", defaultFromConfig: () => DEFAULT_SCENARIOS_ENABLED },
  QUALITY_ANALYSIS_MODE: { schema: QualityAnalysisModeSchema, bounds: QUALITY_ANALYSIS_MODES.join("|"), defaultFromConfig: (c) => c.QUALITY_ANALYSIS_MODE },
  // Auftrag E12-01 §2: Standard 20 % (Warnbanner/Admin-Karte ab diesem Restanteil).
  CREDITS_WARN_PERCENT: { schema: z.number().int().min(0).max(100), bounds: "0–100 (Prozent verbleibend)", defaultFromConfig: () => 20 },
  // Standard 6500: ≈ eine 15-Minuten-Gesprächsminute kostet laut den letzten vier echten
  // Testgesprächen dieses Projekts (03.10.2026, siehe Bericht E12-01 §2) rund 395–439 Credits -
  // 6500 deckt ein volles 15-Minuten-Gespräch (15 × ~435) nicht mehr sicher ab. 0 = Sperre aus.
  CREDITS_BLOCK_REMAINING: { schema: z.number().int().min(0).max(1_000_000), bounds: "≥0 Credits (0 = Sperre aus)", defaultFromConfig: () => 6500 },
  // Auftrag E16-02 §3 (Entscheidung Andreas 29.11.2026): Standard `account` = alle Agenten des Kontos.
  ELEVENLABS_SWEEP_SCOPE: {
    schema: z.enum(["account", "simeas"]),
    bounds: "account (alle Agenten des Kontos, Standard) | simeas (nur die in der Konfiguration hinterlegten SIMEAS-Agenten) - Umfang des täglichen Löschlaufs für ElevenLabs-Gespräche älter als RETENTION_DAYS",
    defaultFromConfig: () => "account",
  },
};

export function settingDef(key: SettingKey): SettingDef<unknown> {
  return SETTINGS[key];
}

export interface SettingTypeMap {
  TICKETS_PER_EMAIL_PER_DAY: number;
  TICKETS_PER_DAY_GLOBAL: number;
  TICKET_BUDGET_SECONDS: number;
  MAX_CONCURRENT_SESSIONS: number;
  MAX_MINUTES_PER_DAY: number;
  MAX_MINUTES_PER_MONTH: number;
  MAINTENANCE_MODE: boolean;
  MAINTENANCE_MESSAGE: string;
  SCENARIOS_ENABLED: ScenarioEnabledMap;
  QUALITY_ANALYSIS_MODE: QualityAnalysisMode;
  CREDITS_WARN_PERCENT: number;
  CREDITS_BLOCK_REMAINING: number;
  ELEVENLABS_SWEEP_SCOPE: "account" | "simeas";
}

export function isSettingKey(value: string): value is SettingKey {
  return (SETTING_KEYS as readonly string[]).includes(value);
}

/** Interner Schlüssel für den Notstopp (Auftrag E7-01 §3) - bewusst NICHT über PATCH /api/admin/settings änderbar. */
export const EMERGENCY_STOP_KEY = "EMERGENCY_STOP";
export interface EmergencyStopState {
  active: boolean;
  reason?: string;
  since?: string;
  /** MAINTENANCE_MODE-Wert vor der Aktivierung, damit die Freigabe ihn korrekt wiederherstellt statt Wartung immer auszuschalten. */
  previousMaintenance?: boolean;
}

/**
 * Kurzlebiger In-Prozess-Cache (Auftrag E7-01 §2: "≤5s ohne Neustart"). Ein
 * einzelner Fastify-Prozess pro Umgebung (kein horizontal skalierter Betrieb,
 * siehe `lib/session-bus.ts`-Einschränkung) macht einen In-Memory-Cache hier
 * sicher: kein zweiter Prozess könnte einen veralteten Stand servieren.
 */
const CACHE_TTL_MS = 5_000;
const cache = new Map<string, { value: unknown; expiresAt: number }>();

async function readRaw(db: DbOrTx, key: string): Promise<unknown> {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, key)).limit(1);
  const value = row ? row.value : undefined;
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function invalidate(key: string): void {
  cache.delete(key);
}

/** Nur für Tests: erzwingt einen DB-Neulesevorgang beim nächsten Aufruf. */
export function clearRuntimeSettingsCacheForTests(): void {
  cache.clear();
}

export async function getSetting<K extends SettingKey>(db: DbOrTx, config: Config, key: K): Promise<SettingTypeMap[K]> {
  const def = SETTINGS[key];
  const raw = await readRaw(db, key);
  if (raw === undefined) {
    return def.defaultFromConfig(config);
  }
  const parsed = def.schema.safeParse(raw);
  return parsed.success ? parsed.data : def.defaultFromConfig(config);
}

export interface SettingsOverviewEntry {
  key: SettingKey;
  value: unknown;
  default: unknown;
  source: "db" | "env";
  bounds: string;
}

/** `GET /api/admin/settings` (Auftrag E7-01 §2). */
export async function listSettings(db: DbOrTx, config: Config): Promise<SettingsOverviewEntry[]> {
  const entries: SettingsOverviewEntry[] = [];
  for (const key of SETTING_KEYS) {
    const def = SETTINGS[key];
    const raw = await readRaw(db, key);
    const parsedRaw = raw === undefined ? undefined : def.schema.safeParse(raw);
    const hasDbValue = parsedRaw?.success === true;
    entries.push({
      key,
      value: hasDbValue ? parsedRaw.data : def.defaultFromConfig(config),
      default: def.defaultFromConfig(config),
      source: hasDbValue ? "db" : "env",
      bounds: def.bounds,
    });
  }
  return entries;
}

export type SetSettingError = { ok: false; error: "invalid_value" };
export type SetSettingResult = { ok: true; oldValue: unknown; newValue: unknown } | SetSettingError;

/** `PATCH /api/admin/settings` (Auftrag E7-01 §2): validiert, schreibt, protokolliert. */
export async function setSetting(
  db: DbOrTx,
  config: Config,
  key: SettingKey,
  value: unknown,
  actor: { adminUserId: string; role: AdminRole; reason: string; ipHash?: string },
): Promise<SetSettingResult> {
  const def = SETTINGS[key];
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, error: "invalid_value" };
  }
  const oldValue = await getSetting(db, config, key);

  await db
    .insert(runtimeSettings)
    .values({ key, value: parsed.data, updatedAt: new Date(), updatedBy: actor.adminUserId })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: parsed.data, updatedAt: new Date(), updatedBy: actor.adminUserId } });
  invalidate(key);

  await insertAudit(db, {
    adminUserId: actor.adminUserId,
    actorRole: actor.role,
    action: "settings.update",
    target: key,
    oldValue,
    newValue: parsed.data,
    reason: actor.reason,
    ipHash: actor.ipHash,
  });

  return { ok: true, oldValue, newValue: parsed.data };
}

export async function getEmergencyStopState(db: DbOrTx): Promise<EmergencyStopState> {
  const raw = await readRaw(db, EMERGENCY_STOP_KEY);
  if (raw && typeof raw === "object" && "active" in (raw as Record<string, unknown>)) {
    return raw as EmergencyStopState;
  }
  return { active: false };
}

export async function setEmergencyStopState(db: DbOrTx, state: EmergencyStopState): Promise<void> {
  await db
    .insert(runtimeSettings)
    .values({ key: EMERGENCY_STOP_KEY, value: state, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: state, updatedAt: new Date(), updatedBy: null } });
  invalidate(EMERGENCY_STOP_KEY);
}

export { DEFAULT_SCENARIOS_ENABLED };
