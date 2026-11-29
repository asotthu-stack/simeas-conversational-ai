import { eq } from "drizzle-orm";
import type { Config } from "../config.js";
import { runtimeSettings } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";
import { getSetting } from "./admin/runtime-settings.js";

/**
 * Auftrag E12-01 §1: Guthabenabfrage gegen `GET /v1/user/subscription` (per ElevenLabs-
 * API-Dokumentation: `character_count`/`character_limit` sind das kontoweite Kontingent, aus dem
 * auch Conversational-AI-Gespräche abgebucht werden - dieselben "Credits", die
 * `sessions.elevenlabs_cost_credits` je Gespräch aus dem Post-Call-Webhook führt, siehe
 * `routes/admin/ops.ts`). `tier` ist der Tarifname, `next_character_count_reset_unix` das nächste
 * Rücksetzdatum. Feldnamen hier nicht per WebFetch gegen die Live-Doku dieser Sitzung geprüft
 * (Werkzeugzugriff verweigert) - stattdessen am 03.10.2026 gegen den echten, konfigurierten
 * `ELEVENLABS_API_KEY` ausgeführt und die Antwortform bestätigt (siehe Bericht, Prüfungen).
 */
const SUBSCRIPTION_URL = "https://api.elevenlabs.io/v1/user/subscription";

/**
 * Erwartete Zahlenfelder der Antwort (Auftrag E12-04e Punkt 4) - einzeln benannt, damit ein
 * Übergang nach `state:"unknown"` sagen kann, welche davon fehlen/falsch typisiert sind, statt
 * nur "irgendwas stimmt nicht". WebFetch gegen die Live-Doku war in dieser Sitzung erneut nicht
 * möglich (wie schon am 03.10.2026, siehe Kommentar oben) - die Namen sind deshalb unverändert
 * aus der letzten bestätigten echten Antwort übernommen; die Protokollierung unten (einmalig je
 * Zustandswechsel) macht eine künftige Namensänderung bei ElevenLabs sichtbar, statt stumm auf
 * `unknown` zu bleiben.
 */
const EXPECTED_NUMBER_FIELDS = ["character_count", "character_limit"] as const;

function missingExpectedFields(record: Record<string, unknown>): string[] {
  return EXPECTED_NUMBER_FIELDS.filter((key) => typeof record[key] !== "number");
}

/** Letzter geloggte Grund für `state:"unknown"` (Signatur, kein Geheimniswert/keine Rohantwort) -
 * Entprellung "einmalig je Zustandswechsel"; wird bei einer erfolgreichen Antwort zurückgesetzt. */
let lastLoggedUnknownReason: string | null = null;

function logUnknownOnce(reason: string, message: string): void {
  if (lastLoggedUnknownReason === reason) return;
  lastLoggedUnknownReason = reason;
  console.warn(`[elevenlabs-credits] ${message}`);
}

/** Nur für Tests: Entprellung zurücksetzen, damit Testfälle sich nicht gegenseitig beeinflussen. */
export function clearElevenLabsCreditsLogDedupeForTests(): void {
  lastLoggedUnknownReason = null;
}

/** "Zwischenspeicher mindestens 5 Minuten" (Auftrag E12-01 §1). */
const CACHE_TTL_MS = 5 * 60 * 1000;

export type CreditsFetchState = "ok" | "unknown";

export interface ElevenLabsCreditsSnapshot {
  state: CreditsFetchState;
  usedCredits: number | null;
  totalCredits: number | null;
  remainingCredits: number | null;
  percentRemaining: number | null;
  tier: string | null;
  nextResetAt: Date | null;
  fetchedAt: Date;
}

function unknownSnapshot(fetchedAt: Date): ElevenLabsCreditsSnapshot {
  return {
    state: "unknown",
    usedCredits: null,
    totalCredits: null,
    remainingCredits: null,
    percentRemaining: null,
    tier: null,
    nextResetAt: null,
    fetchedAt,
  };
}

function parseSubscriptionBody(body: unknown, fetchedAt: Date): ElevenLabsCreditsSnapshot {
  if (!body || typeof body !== "object") {
    logUnknownOnce("ok_response:not_an_object", "ElevenLabs-Antwort (200) ist kein JSON-Objekt - state unknown.");
    return unknownSnapshot(fetchedAt);
  }
  const record = body as Record<string, unknown>;
  const missing = missingExpectedFields(record);
  if (missing.length > 0) {
    // Unbekannte/abweichende Antwortform - nie blockierend, siehe Modulkommentar. Geloggt werden
    // nur die Feldnamen, nie der Rest der Antwort.
    logUnknownOnce(`ok_response:missing:${missing.join(",")}`, `ElevenLabs-Antwort (200) ohne erwartete Feld(er): ${missing.join(", ")} - state unknown.`);
    return unknownSnapshot(fetchedAt);
  }
  const used = record.character_count as number;
  const total = record.character_limit as number;
  const tier = typeof record.tier === "string" ? record.tier : null;
  const resetUnix = typeof record.next_character_count_reset_unix === "number" ? record.next_character_count_reset_unix : null;
  if (total <= 0) {
    logUnknownOnce("ok_response:non_positive_limit", `ElevenLabs-Antwort (200) mit character_limit <= 0 (${total}) - state unknown.`);
    return unknownSnapshot(fetchedAt);
  }
  lastLoggedUnknownReason = null;
  const remainingCredits = Math.max(0, total - used);
  return {
    state: "ok",
    usedCredits: used,
    totalCredits: total,
    remainingCredits,
    percentRemaining: (remainingCredits / total) * 100,
    tier,
    nextResetAt: resetUnix ? new Date(resetUnix * 1000) : null,
    fetchedAt,
  };
}

let cache: { snapshot: ElevenLabsCreditsSnapshot; expiresAt: number } | null = null;

/**
 * Fehlertolerant (Auftrag E12-01 §1): fehlende/ungültige `ELEVENLABS_API_KEY`-Berechtigung
 * (401/403), Nichterreichbarkeit oder ein Timeout liefern `state:"unknown"` - das blockiert nie
 * einen Gesprächsstart (siehe `getElevenLabsCreditsStatus` unten, `status:"unknown"` lässt
 * `capacityAvailable` unverändert). Der API-Schlüssel wird nie geloggt.
 */
export async function fetchElevenLabsCredits(config: Config, options?: { force?: boolean }): Promise<ElevenLabsCreditsSnapshot> {
  if (!options?.force && cache && cache.expiresAt > Date.now()) {
    return cache.snapshot;
  }
  const snapshot = await fetchFresh(config);
  cache = { snapshot, expiresAt: Date.now() + CACHE_TTL_MS };
  return snapshot;
}

async function fetchFresh(config: Config): Promise<ElevenLabsCreditsSnapshot> {
  const fetchedAt = new Date();
  if (!config.ELEVENLABS_API_KEY) {
    return unknownSnapshot(fetchedAt);
  }
  let response: Response;
  try {
    response = await fetch(SUBSCRIPTION_URL, {
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return unknownSnapshot(fetchedAt);
  }
  if (!response.ok) {
    let elevenLabsStatus: string | undefined;
    let elevenLabsCode: string | undefined;
    try {
      const errorBody: unknown = await response.json();
      if (errorBody && typeof errorBody === "object") {
        const detail = (errorBody as Record<string, unknown>).detail;
        if (detail && typeof detail === "object") {
          const detailRecord = detail as Record<string, unknown>;
          if (typeof detailRecord.status === "string") elevenLabsStatus = detailRecord.status;
          if (typeof detailRecord.code === "string") elevenLabsCode = detailRecord.code;
        }
      }
    } catch {
      // Fehlerantwort ohne (lesbaren) JSON-Körper - HTTP-Status allein reicht für die Diagnose.
    }
    const parts = [`HTTP ${response.status}`];
    if (elevenLabsStatus) parts.push(`ElevenLabs-Status "${elevenLabsStatus}"`);
    if (elevenLabsCode) parts.push(`ElevenLabs-Code "${elevenLabsCode}"`);
    // Niemals den Schlüssel oder die vollständige Antwort loggen - nur Statuscode/-code.
    logUnknownOnce(`http_error:${response.status}:${elevenLabsStatus ?? ""}:${elevenLabsCode ?? ""}`, `ElevenLabs-Guthabenabfrage fehlgeschlagen (${parts.join(", ")}) - state unknown.`);
    return unknownSnapshot(fetchedAt);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return unknownSnapshot(fetchedAt);
  }
  return parseSubscriptionBody(body, fetchedAt);
}

/** Nur für Tests: erzwingt einen frischen Abruf beim nächsten Aufruf. */
export function clearElevenLabsCreditsCacheForTests(): void {
  cache = null;
}

export type CreditsStatus = "ok" | "warn" | "blocked" | "unknown";

function classifyCredits(snapshot: ElevenLabsCreditsSnapshot, warnPercent: number, blockRemaining: number): CreditsStatus {
  if (snapshot.state === "unknown" || snapshot.remainingCredits === null || snapshot.percentRemaining === null) {
    return "unknown";
  }
  if (blockRemaining > 0 && snapshot.remainingCredits < blockRemaining) {
    return "blocked";
  }
  if (snapshot.percentRemaining < warnPercent) {
    return "warn";
  }
  return "ok";
}

export interface CreditsStatusResult {
  status: CreditsStatus;
  snapshot: ElevenLabsCreditsSnapshot;
  warnPercent: number;
  blockRemaining: number;
}

/**
 * Auftrag E12-01 §2: Zustand gegen die beiden Admin-Schwellen (`CREDITS_WARN_PERCENT`,
 * `CREDITS_BLOCK_REMAINING`, 0 = Sperre aus). `status:"unknown"` (Schlüssel fehlt/keine
 * Leseberechtigung/nicht erreichbar) zählt nie als `"blocked"` - siehe Modulkommentar oben.
 */
export async function getElevenLabsCreditsStatus(db: DbOrTx, config: Config): Promise<CreditsStatusResult> {
  const [snapshot, warnPercent, blockRemaining] = await Promise.all([
    fetchElevenLabsCredits(config),
    getSetting(db, config, "CREDITS_WARN_PERCENT"),
    getSetting(db, config, "CREDITS_BLOCK_REMAINING"),
  ]);
  return { status: classifyCredits(snapshot, warnPercent, blockRemaining), snapshot, warnPercent, blockRemaining };
}

/** Interner Schlüssel für die Einmal-je-Tag-Sperre der Warnmail (Auftrag E12-01 §4), wie `EMERGENCY_STOP_KEY` NICHT über PATCH /api/admin/settings änderbar. */
const CREDITS_ALERT_STATE_KEY = "CREDITS_ALERT_STATE";

interface CreditsAlertState {
  lastAlertDate: string;
  lastStatus: CreditsStatus;
}

function budapestDateKey(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest" }).format(instant);
}

/**
 * "Keine Mailflut: höchstens eine Warnmail je Schwellenübertritt und Tag" (Auftrag E12-01 §4):
 * je (Kalendertag in Europe/Budapest, Status) höchstens eine Mail - ein Wechsel von `warn` auf
 * `blocked` am selben Tag gilt als neuer Übertritt und darf erneut warnen.
 */
export async function shouldSendCreditsAlert(db: DbOrTx, status: CreditsStatus): Promise<boolean> {
  if (status !== "warn" && status !== "blocked") return false;
  const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, CREDITS_ALERT_STATE_KEY)).limit(1);
  const state = row?.value as CreditsAlertState | undefined;
  const todayKey = budapestDateKey(new Date());
  return !(state && state.lastAlertDate === todayKey && state.lastStatus === status);
}

export async function recordCreditsAlertSent(db: DbOrTx, status: "warn" | "blocked"): Promise<void> {
  const state: CreditsAlertState = { lastAlertDate: budapestDateKey(new Date()), lastStatus: status };
  await db
    .insert(runtimeSettings)
    .values({ key: CREDITS_ALERT_STATE_KEY, value: state, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: state, updatedAt: new Date(), updatedBy: null } });
}
