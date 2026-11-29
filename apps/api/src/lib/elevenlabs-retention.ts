import { eq } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db, DbOrTx } from "../db/client.js";
import { runtimeSettings } from "../db/schema.js";
import { insertAudit } from "./admin/audit.js";
import { getSetting } from "./admin/runtime-settings.js";
import {
  deleteElevenLabsConversation,
  ELEVENLABS_MAX_PAGES,
  ElevenLabsError,
  listElevenLabsAgents,
  listElevenLabsConversations,
  readElevenLabsAgentPrivacyConfig,
  type ElevenLabsAgentPrivacyConfig,
} from "./elevenlabs.js";

/**
 * Auftrag E16-02: täglicher Aufräumlauf (§3) und Konfigurationswächter (§4) für die
 * ElevenLabs-Aufbewahrung. Der Wächter liest nur; der Aufräumlauf löscht ausschließlich über
 * `deleteElevenLabsConversation`. Beide werfen nie nach außen und schreiben nur Zahlen/Ursachencodes
 * (keine Gesprächskennungen, keine Rohantworten) ins Journal und in `runtime_settings`.
 */

export const SWEEP_STATE_KEY = "ELEVENLABS_SWEEP_STATE";
export const AGENT_CONFIG_STATE_KEY = "ELEVENLABS_AGENT_CONFIG_STATE";
export const SWEEP_MAX_DELETIONS = 500;
const DAY_SECONDS = 24 * 60 * 60;
const DAY_MS = DAY_SECONDS * 1000;
/** Fehlgeschlagene Läufe werden nach 6 h erneut versucht, erfolgreiche erst nach 24 h. */
const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;

export type SweepScope = "account" | "simeas";
export type SweepStatus = "ok" | "partial" | "failed" | "unknown";

export interface ElevenLabsSweepState {
  at: string;
  scope: SweepScope;
  found: number;
  deleted: number;
  failed: number;
  state: SweepStatus;
  /** Kurze Ursache ohne Rohantwort, z. B. `http_401`. */
  cause: string | null;
  /** true, wenn die Obergrenze (500 Löschungen bzw. 50 Seiten) erreicht wurde und der Rest am nächsten Tag folgt. */
  moreRemaining: boolean;
  dryRun: boolean;
}

/** Alle in der Konfiguration hinterlegten Agenten (beider Umgebungen) mit Schlüsselname. */
export function configuredAgents(config: Config): Array<{ key: string; agentId: string; isProd: boolean }> {
  const out: Array<{ key: string; agentId: string; isProd: boolean }> = [];
  for (const [key, value] of Object.entries(config)) {
    if (!key.startsWith("ELEVENLABS_AGENT_ID_") || typeof value !== "string" || value.length === 0) continue;
    out.push({ key, agentId: value, isProd: key.endsWith("_PROD") });
  }
  return out;
}

function causeOf(error: unknown): string {
  if (error instanceof ElevenLabsError) {
    // `deleteElevenLabsConversation` meldet Statusfehler als `elevenlabs_error` mit Status im Text.
    const status = error.code === "elevenlabs_error" ? /Status (\d{3})/.exec(error.message)?.[1] : undefined;
    return status ? `http_${status}` : error.code;
  }
  return "unexpected_error";
}

async function writeState(db: DbOrTx, key: string, value: unknown): Promise<void> {
  await db
    .insert(runtimeSettings)
    .values({ key, value, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value, updatedAt: new Date(), updatedBy: null } });
}

async function readState<T>(db: DbOrTx, key: string): Promise<T | null> {
  const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, key)).limit(1);
  return row && row.value && typeof row.value === "object" ? (row.value as T) : null;
}

export const getElevenLabsSweepState = (db: DbOrTx) => readState<ElevenLabsSweepState>(db, SWEEP_STATE_KEY);

/**
 * Löscht (oder zählt bei `dryRun`) alle Gespräche, deren Beginn länger als `RETENTION_DAYS` zurückliegt.
 * Der Zeitvergleich wird zusätzlich lokal geprüft: Ein Gespräch ohne lesbaren Beginn oder neuer als die
 * Grenze wird nie gelöscht, selbst wenn ElevenLabs den Filter ignorieren sollte.
 */
export async function runElevenLabsSweep(db: Db, config: Config, opts: { dryRun?: boolean; now?: Date } = {}): Promise<ElevenLabsSweepState> {
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun === true;
  const scope = await getSetting(db, config, "ELEVENLABS_SWEEP_SCOPE");
  const cutoffUnix = Math.floor(now.getTime() / 1000) - config.RETENTION_DAYS * DAY_SECONDS;
  const result: ElevenLabsSweepState = { at: now.toISOString(), scope, found: 0, deleted: 0, failed: 0, state: "ok", cause: null, moreRemaining: false, dryRun };

  try {
    const agentFilters: Array<string | undefined> = scope === "simeas" ? [...new Set(configuredAgents(config).map((a) => a.agentId))] : [undefined];
    if (scope === "simeas" && agentFilters.length === 0) {
      result.state = "unknown";
      result.cause = "no_agents_configured";
    }
    const toDelete: string[] = [];
    let pages = 0;
    outer: for (const agentId of agentFilters) {
      let cursor: string | null = null;
      for (;;) {
        if (pages >= ELEVENLABS_MAX_PAGES) {
          result.moreRemaining = true;
          break outer;
        }
        pages += 1;
        let page;
        try {
          page = await listElevenLabsConversations(config, { callStartBeforeUnix: cutoffUnix, agentId, cursor });
        } catch (error) {
          result.cause = causeOf(error);
          result.state = toDelete.length > 0 ? "partial" : "failed";
          break outer;
        }
        for (const conv of page.items) {
          if (conv.startTimeUnixSecs === null || conv.startTimeUnixSecs >= cutoffUnix) continue;
          if (!dryRun && toDelete.length >= SWEEP_MAX_DELETIONS) {
            result.moreRemaining = true;
            break outer;
          }
          toDelete.push(conv.conversationId);
        }
        if (!page.hasMore || !page.nextCursor) break;
        cursor = page.nextCursor;
      }
    }
    result.found = toDelete.length;
    if (!dryRun) {
      for (const id of toDelete) {
        try {
          await deleteElevenLabsConversation(config, id);
          result.deleted += 1;
        } catch (error) {
          result.failed += 1;
          result.cause ??= causeOf(error);
        }
      }
      if (result.failed > 0 && result.state === "ok") {
        result.state = result.deleted > 0 ? "partial" : "failed";
      }
    }
  } catch (error) {
    result.state = "failed";
    result.cause = causeOf(error);
  }

  if (!dryRun) {
    try {
      await writeState(db, SWEEP_STATE_KEY, result);
      await insertAudit(db, {
        adminUserId: null,
        action: "elevenlabs.sweep",
        target: result.scope,
        newValue: { found: result.found, deleted: result.deleted, failed: result.failed, state: result.state, cause: result.cause, moreRemaining: result.moreRemaining },
      });
    } catch {
      // Zustand nicht schreibbar: der Lauf selbst ist erledigt, Fehler nie nach außen.
    }
  }
  return result;
}

// --- Konfigurationswächter (§4) -----------------------------------------------------------

export interface AgentConfigDeviation {
  agent: string;
  field: string;
  expected: string;
  actual: string;
}

export interface ElevenLabsAgentConfigState {
  at: string;
  checkedAgents: number;
  state: "ok" | "deviations" | "unknown";
  cause: string | null;
  deviations: AgentConfigDeviation[];
}

export const getElevenLabsAgentConfigState = (db: DbOrTx) => readState<ElevenLabsAgentConfigState>(db, AGENT_CONFIG_STATE_KEY);

const show = (v: unknown): string => (v === null || v === undefined ? "unbekannt" : Array.isArray(v) ? `[${v.join(", ")}]` : String(v));

function checkSimeasAgent(name: string, cfg: ElevenLabsAgentPrivacyConfig, isProd: boolean, out: AgentConfigDeviation[]): void {
  const expectBool = (field: string, expected: boolean, actual: boolean | null) => {
    if (actual !== expected) out.push({ agent: name, field, expected: String(expected), actual: show(actual) });
  };
  expectBool("privacy.record_voice", false, cfg.recordVoice);
  expectBool("auth.enable_auth", true, cfg.enableAuth);
  expectBool("auth.require_origin_header", true, cfg.requireOriginHeader);
  expectBool("sentiment_analysis.enabled", false, cfg.sentimentAnalysisEnabled);
  expectBool("topic_discovery.enabled", false, cfg.topicDiscoveryEnabled);
  const host = isProd ? "simeas.org" : "test.simeas.org";
  if (cfg.allowlist === null || cfg.allowlistMalformed || cfg.allowlist.length !== 1 || cfg.allowlist[0] !== host) {
    out.push({ agent: name, field: "auth.allowlist", expected: `[${host}]`, actual: cfg.allowlist === null ? "unbekannt" : `${show(cfg.allowlist)}${cfg.allowlistMalformed ? " (Eintrag ohne Hostname)" : ""}` });
  }
}

/**
 * Prüft (nur lesend) die Aufbewahrungsfrist aller Agenten des Kontos sowie die Datenschutz-/Zugriffs-
 * einstellungen der in der Konfiguration hinterlegten SIMEAS-Agenten. Ändert nichts bei ElevenLabs.
 */
export async function runElevenLabsAgentConfigCheck(db: Db, config: Config, opts: { now?: Date } = {}): Promise<ElevenLabsAgentConfigState> {
  const result: ElevenLabsAgentConfigState = { at: (opts.now ?? new Date()).toISOString(), checkedAgents: 0, state: "ok", cause: null, deviations: [] };
  try {
    const accountAgents = new Map<string, string | null>();
    let cursor: string | null = null;
    let truncated = false;
    for (let pages = 0; ; pages += 1) {
      if (pages >= ELEVENLABS_MAX_PAGES) {
        truncated = true;
        break;
      }
      const page = await listElevenLabsAgents(config, { cursor });
      for (const a of page.items) accountAgents.set(a.agentId, a.name);
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }

    const simeas = new Map<string, boolean>(); // agentId -> isProd
    for (const a of configuredAgents(config)) simeas.set(a.agentId, a.isProd);
    const allIds = new Set<string>([...accountAgents.keys(), ...simeas.keys()]);
    let unknownAgents = 0;

    for (const agentId of allIds) {
      const inAccount = accountAgents.has(agentId);
      const label = accountAgents.get(agentId) ?? `(Kennung …${agentId.slice(-4)})`;
      if (!inAccount) {
        result.deviations.push({ agent: label, field: "account", expected: "Agent im Konto vorhanden", actual: "fehlt" });
        continue;
      }
      result.checkedAgents += 1;
      let cfg: ElevenLabsAgentPrivacyConfig;
      try {
        cfg = await readElevenLabsAgentPrivacyConfig(config, agentId);
      } catch (error) {
        unknownAgents += 1;
        result.cause ??= causeOf(error);
        continue;
      }
      const name = cfg.name ?? label;
      if (cfg.retentionDays === null) {
        unknownAgents += 1;
        result.cause ??= "missing_field:privacy.retention_days";
      } else if (cfg.retentionDays < 0 || cfg.retentionDays > config.RETENTION_DAYS) {
        result.deviations.push({ agent: name, field: "privacy.retention_days", expected: `0–${config.RETENTION_DAYS}`, actual: String(cfg.retentionDays) });
      }
      if (simeas.has(agentId)) {
        const before = result.deviations.length;
        checkSimeasAgent(name, cfg, simeas.get(agentId) === true, result.deviations);
        // Fehlende Felder gelten als unbekannt, nicht als "in Ordnung"; sie stehen als Abweichung "unbekannt" in der Liste.
        if (result.deviations.slice(before).some((d) => d.actual.includes("unbekannt"))) {
          unknownAgents += 1;
          result.cause ??= "missing_field";
        }
      }
    }

    if (truncated) result.cause ??= "page_limit";
    if (result.deviations.some((d) => !d.actual.includes("unbekannt"))) result.state = "deviations";
    else if (unknownAgents > 0 || truncated || result.deviations.length > 0) result.state = "unknown";
  } catch (error) {
    result.state = "unknown";
    result.cause = causeOf(error);
  }

  try {
    await writeState(db, AGENT_CONFIG_STATE_KEY, result);
  } catch {
    // nie nach außen
  }
  return result;
}

// --- Tagessteuerung -----------------------------------------------------------------------

let running = false;

function isDue(at: string | undefined, failed: boolean, now: Date): boolean {
  const last = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(last)) return true;
  return now.getTime() - last >= (failed ? RETRY_AFTER_FAILURE_MS : DAY_MS);
}

/**
 * Wird regelmäßig vom Server aufgerufen: führt den Wächter (beide Umgebungen) und den Aufräumlauf
 * (nur `SIMEAS_ENV=prod`) höchstens einmal je 24 h aus (nach Fehlschlag nach 6 h erneut). Wirft nie.
 */
export async function runDueElevenLabsMaintenance(db: Db, config: Config, now: Date = new Date()): Promise<void> {
  if (running || !config.ELEVENLABS_API_KEY) return;
  running = true;
  try {
    const guard = await getElevenLabsAgentConfigState(db).catch(() => null);
    if (isDue(guard?.at, guard?.state === "unknown", now)) await runElevenLabsAgentConfigCheck(db, config, { now });
    if (config.SIMEAS_ENV === "prod") {
      const sweep = await getElevenLabsSweepState(db).catch(() => null);
      if (isDue(sweep?.at, sweep?.state === "failed" || sweep?.state === "unknown", now)) await runElevenLabsSweep(db, config, { now });
    }
  } catch {
    // nie nach außen
  } finally {
    running = false;
  }
}
