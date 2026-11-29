import type { Config } from "../config.js";

export class ElevenLabsError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "ElevenLabsError";
    this.code = code;
  }
}

export interface ConversationToken {
  token: string;
  conversationId: string;
}

/**
 * Holt ein WebRTC-Verbindungstoken (E1-02 §1). Der `xi-api-key` verlässt den
 * Server nie in Richtung Browser; nur `token` und `conversationId` fließen zurück.
 * Auftrag E8-01 §1: `agentId` kommt vom Aufrufer (`resolveAgentId`, je Sitzungsszenario),
 * nicht mehr fest aus `ELEVENLABS_AGENT_ID_SHOP_TEST`.
 */
export async function fetchConversationToken(config: Config, agentId: string): Promise<ConversationToken> {
  if (!config.ELEVENLABS_API_KEY) {
    throw new ElevenLabsError("ElevenLabs ist nicht konfiguriert.", "elevenlabs_not_configured");
  }
  const url = new URL("https://api.elevenlabs.io/v1/convai/conversation/token");
  url.searchParams.set("agent_id", agentId);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ElevenLabsError("ElevenLabs ist nicht erreichbar.", "elevenlabs_unreachable");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new ElevenLabsError(`ElevenLabs antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "elevenlabs_error");
  }
  const body = (await response.json()) as { token?: string; conversation_id?: string };
  if (!body.token || !body.conversation_id) {
    throw new ElevenLabsError("ElevenLabs-Antwort enthielt kein Token.", "elevenlabs_error");
  }
  return { token: body.token, conversationId: body.conversation_id };
}

export interface AgentPingResult {
  ok: boolean;
  /** Nur Status/Fehlerklasse, nie Schlüssel oder Antwortkörper (Diagnose ohne Secret-Leck). */
  detail: string;
}

/**
 * Löscht eine Konversation bei ElevenLabs (Auftrag E7-03 §5, Konzept §8:
 * "Löschung umfasst ElevenLabs, lokale Kopien und abgeleitete ... Auswertungen").
 * Per WebFetch am 23.09.2026 gegen `elevenlabs.io/docs/api-reference/conversations/delete`
 * geprüft: `DELETE /v1/convai/conversations/{conversation_id}` existiert, keine
 * dokumentierte Tarifeinschränkung (anders als der Enterprise-only `end_call`-Befehl aus
 * E7-01 §6). Die Doku bestätigte den `xi-api-key`-Header für diesen konkreten Endpunkt
 * nicht unabhängig (nur für andere Endpunkte belegt) - übernommen nach demselben Muster
 * wie `fetchConversationToken`/`pingAgentConfig` oben, da alle übrigen ElevenLabs-Aufrufe
 * in diesem Repository ausnahmslos diesen Header verwenden (siehe Bericht, Restpunkte).
 * `404` wird als Erfolg behandelt (Lösch-Idempotenz: die Konversation existiert danach so
 * oder so nicht mehr - deckt auch einen wiederholten Aufruf oder eine bereits durch die
 * ElevenLabs-eigene Aufbewahrungsfrist entfernte Konversation ab). Wirft bei jedem anderen
 * Fehler `ElevenLabsError`; `lib/retention.ts` `purgeSessionData` fängt das, toleriert es
 * und protokolliert es in `data_deletion_log` (Auftrag: "Fehler tolerieren und protokollieren").
 */
export async function deleteElevenLabsConversation(config: Config, conversationId: string): Promise<void> {
  if (!config.ELEVENLABS_API_KEY) {
    throw new ElevenLabsError("ElevenLabs ist nicht konfiguriert.", "elevenlabs_not_configured");
  }
  let response: Response;
  try {
    response = await fetch(`https://api.elevenlabs.io/v1/convai/conversations/${encodeURIComponent(conversationId)}`, {
      method: "DELETE",
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ElevenLabsError("ElevenLabs ist nicht erreichbar.", "elevenlabs_unreachable");
  }
  if (!response.ok && response.status !== 404) {
    const detail = await response.text().catch(() => "");
    throw new ElevenLabsError(`ElevenLabs antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "elevenlabs_error");
  }
}

/**
 * Liest die vollständige Agentenkonfiguration (Auftrag E7-04 §5, ADR-010: nur lesend für die
 * Versionserfassung). Per WebFetch am 23.09.2026 gegen
 * `elevenlabs.io/docs/agents-platform/api-reference/agents/get` geprüft: `GET
 * /v1/convai/agents/{agent_id}` liefert u. a. `agent_id`, `name`, `conversation_config`
 * (enthält den Systemprompt unter `conversation_config.agent.prompt.prompt`),
 * `platform_settings`, aber auch Konto-/Workspace-Metadaten (`access_info` u. a., siehe
 * Auftrag E7-07 §1). Der vollständige Antwortkörper wird hier unverändert zurückgegeben - die
 * Auswahl, was davon in `config_versions` landet, trifft `fetchExternalPayload` in
 * `lib/admin/versions.ts` (Positivliste), nicht diese Funktion.
 */
export async function fetchAgentFullConfig(config: Config, agentId: string): Promise<unknown> {
  if (!config.ELEVENLABS_API_KEY) {
    throw new ElevenLabsError("ElevenLabs ist nicht konfiguriert.", "elevenlabs_not_configured");
  }
  let response: Response;
  try {
    response = await fetch(`https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`, {
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ElevenLabsError("ElevenLabs ist nicht erreichbar.", "elevenlabs_unreachable");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new ElevenLabsError(`ElevenLabs antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "elevenlabs_error");
  }
  return response.json();
}

/**
 * Schreibt eine zuvor erfasste Agentenkonfiguration zurück (Auftrag E7-04 §5 "Rückführung").
 * Per WebFetch gegen `elevenlabs.io/docs/agents-platform/api-reference/agents/update` geprüft:
 * `PATCH /v1/convai/agents/{agent_id}` ist ein Partial-Update - nur `conversation_config` und
 * `platform_settings` werden zurückgeschrieben (nicht `agent_id`/`name`, die sind keine
 * Konversationskonfiguration und sollen von einer Rückführung unberührt bleiben).
 */
export async function updateAgentFullConfig(config: Config, agentId: string, payload: unknown): Promise<void> {
  if (!config.ELEVENLABS_API_KEY) {
    throw new ElevenLabsError("ElevenLabs ist nicht konfiguriert.", "elevenlabs_not_configured");
  }
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const body: Record<string, unknown> = {};
  if ("conversation_config" in record) body.conversation_config = record.conversation_config;
  if ("platform_settings" in record) body.platform_settings = record.platform_settings;

  let response: Response;
  try {
    response = await fetch(`https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`, {
      method: "PATCH",
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ElevenLabsError("ElevenLabs ist nicht erreichbar.", "elevenlabs_unreachable");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new ElevenLabsError(`ElevenLabs antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "elevenlabs_error");
  }
}

/**
 * Konfigurations-Ping für /api/ready (kein Gespräch, siehe Auftrag E4-01 §10). `agentId`
 * kommt vom Aufrufer (Auftrag E8-01 §1: `server.ts` prüft weiterhin den Shop-Agenten, da
 * `/api/ready` ein einzelnes, umgebungsweites Signal bleibt, keine Pro-Szenario-Matrix).
 */
export async function pingAgentConfig(config: Config, agentId: string | undefined): Promise<AgentPingResult> {
  if (!config.ELEVENLABS_API_KEY || !agentId) {
    return { ok: false, detail: "not_configured" };
  }
  try {
    const response = await fetch(`https://api.elevenlabs.io/v1/convai/agents/${agentId}`, {
      headers: { "xi-api-key": config.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(5000),
    });
    return { ok: response.ok, detail: `http_${response.status}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.name : "unknown_error" };
  }
}

// --- Auftrag E16-02 §2: lesende Zugriffe für Aufräumlauf und Konfigurationswächter ----------
// Ausschließlich GET. Fehlermeldungen enthalten nur Statuscode/Fehlerklasse, nie Schlüssel oder Rohantwort.

/** Harte Obergrenze je Lauf (Auftrag E16-02 §2). */
export const ELEVENLABS_MAX_PAGES = 50;
const READ_TIMEOUT_MS = 8000;

async function getJson(config: Config, url: URL): Promise<unknown> {
  if (!config.ELEVENLABS_API_KEY) {
    throw new ElevenLabsError("ElevenLabs ist nicht konfiguriert.", "elevenlabs_not_configured");
  }
  let response: Response;
  try {
    response = await fetch(url, { headers: { "xi-api-key": config.ELEVENLABS_API_KEY }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  } catch {
    throw new ElevenLabsError("ElevenLabs ist nicht erreichbar.", "elevenlabs_unreachable");
  }
  if (!response.ok) {
    // Kein Antwortkörper in der Meldung (kann Kontodetails enthalten); nur der Statuscode.
    throw new ElevenLabsError(`ElevenLabs antwortete mit Status ${response.status}.`, `http_${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new ElevenLabsError("ElevenLabs-Antwort war kein JSON.", "bad_response");
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export interface ElevenLabsConversationSummary {
  conversationId: string;
  agentId: string | null;
  startTimeUnixSecs: number | null;
}

export interface ElevenLabsPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Einträge, die wegen fehlender Pflichtfelder (z. B. Kennung) übersprungen wurden. */
  skipped: number;
}

export async function listElevenLabsConversations(
  config: Config,
  opts: { callStartBeforeUnix: number; agentId?: string; cursor?: string | null; pageSize?: number },
): Promise<ElevenLabsPage<ElevenLabsConversationSummary>> {
  const url = new URL("https://api.elevenlabs.io/v1/convai/conversations");
  url.searchParams.set("call_start_before_unix", String(Math.floor(opts.callStartBeforeUnix)));
  if (opts.agentId) url.searchParams.set("agent_id", opts.agentId);
  url.searchParams.set("page_size", String(opts.pageSize ?? 100));
  if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
  const body = asRecord(await getJson(config, url));
  if (!body || !Array.isArray(body.conversations)) {
    throw new ElevenLabsError("ElevenLabs-Antwort ohne conversations[].", "bad_response");
  }
  const items: ElevenLabsConversationSummary[] = [];
  let skipped = 0;
  for (const entry of body.conversations) {
    const rec = asRecord(entry);
    const conversationId = rec ? str(rec.conversation_id) : null;
    if (!rec || !conversationId) {
      skipped += 1;
      continue;
    }
    items.push({ conversationId, agentId: str(rec.agent_id), startTimeUnixSecs: num(rec.start_time_unix_secs) });
  }
  const nextCursor = str(body.next_cursor);
  // `has_more` fehlt/falsch typisiert: nur weiterlesen, wenn ein Cursor vorhanden ist UND has_more nicht explizit false ist.
  const hasMore = (bool(body.has_more) ?? nextCursor !== null) && nextCursor !== null;
  return { items, nextCursor, hasMore, skipped };
}

export interface ElevenLabsAgentSummary {
  agentId: string;
  name: string | null;
}

export async function listElevenLabsAgents(config: Config, opts: { cursor?: string | null; pageSize?: number } = {}): Promise<ElevenLabsPage<ElevenLabsAgentSummary>> {
  const url = new URL("https://api.elevenlabs.io/v1/convai/agents");
  url.searchParams.set("page_size", String(opts.pageSize ?? 100));
  if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
  const body = asRecord(await getJson(config, url));
  if (!body || !Array.isArray(body.agents)) {
    throw new ElevenLabsError("ElevenLabs-Antwort ohne agents[].", "bad_response");
  }
  const items: ElevenLabsAgentSummary[] = [];
  let skipped = 0;
  for (const entry of body.agents) {
    const rec = asRecord(entry);
    const agentId = rec ? str(rec.agent_id) : null;
    if (!rec || !agentId) {
      skipped += 1;
      continue;
    }
    items.push({ agentId, name: str(rec.name) });
  }
  const nextCursor = str(body.next_cursor);
  const hasMore = (bool(body.has_more) ?? nextCursor !== null) && nextCursor !== null;
  return { items, nextCursor, hasMore, skipped };
}

/** Gelesene Konfigurationsfelder; `null` = fehlt/falsch typisiert ("unbekannt", nie "in Ordnung"). */
export interface ElevenLabsAgentPrivacyConfig {
  agentId: string;
  name: string | null;
  retentionDays: number | null;
  recordVoice: boolean | null;
  enableAuth: boolean | null;
  requireOriginHeader: boolean | null;
  /** `null`, wenn die Allowlist fehlt/kein Array ist; Einträge ohne Hostname werden ausgelassen, was `allowlistMalformed` setzt. */
  allowlist: string[] | null;
  allowlistMalformed: boolean;
  sentimentAnalysisEnabled: boolean | null;
  topicDiscoveryEnabled: boolean | null;
}

export async function readElevenLabsAgentPrivacyConfig(config: Config, agentId: string): Promise<ElevenLabsAgentPrivacyConfig> {
  const body = asRecord(await getJson(config, new URL(`https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`)));
  if (!body) {
    throw new ElevenLabsError("ElevenLabs-Antwort war kein Objekt.", "bad_response");
  }
  const platform = asRecord(body.platform_settings);
  const privacy = asRecord(platform?.privacy);
  const auth = asRecord(platform?.auth);
  const rawAllowlist = auth?.allowlist;
  let allowlist: string[] | null = null;
  let allowlistMalformed = false;
  if (Array.isArray(rawAllowlist)) {
    allowlist = [];
    for (const item of rawAllowlist) {
      const host = str(asRecord(item)?.hostname);
      if (host) allowlist.push(host);
      else allowlistMalformed = true;
    }
  }
  return {
    agentId,
    name: str(body.name),
    retentionDays: num(privacy?.retention_days),
    recordVoice: bool(privacy?.record_voice),
    enableAuth: bool(auth?.enable_auth),
    requireOriginHeader: bool(auth?.require_origin_header),
    allowlist,
    allowlistMalformed,
    sentimentAnalysisEnabled: bool(asRecord(platform?.sentiment_analysis)?.enabled),
    topicDiscoveryEnabled: bool(asRecord(platform?.topic_discovery)?.enabled),
  };
}
