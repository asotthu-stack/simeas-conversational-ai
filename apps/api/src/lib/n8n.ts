import type { Config } from "../config.js";
import { signBody } from "./hmac.js";

/** Erreichbarkeits-Ping für /api/ready (Docker-Healthcheck-Pfad, kein Datenzugriff). */
export async function pingN8n(config: Config): Promise<boolean> {
  try {
    const response = await fetch(`${config.N8N_BASE_URL}/healthz`, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

export class N8nApiError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "N8nApiError";
    this.code = code;
  }
}

/**
 * Die sieben Shop-Workflows (Auftrag E4-01/E5-01, erweitert um die zwei Reklamations-/
 * Nachbestand-Workflows aus Auftrag E8-12 §2/§3, `deploy/scripts/n8n-import.sh`) mit ihrer
 * n8n-Workflow-ID aus `workflows/*.json` ("id"-Feld). Grundlage für die zeitfensterbasierte
 * Ausführungssuche (Auftrag E7-03b §3/§4) - manuell synchron zu halten mit den
 * Workflow-Dateien, gleiches Risiko wie die hartkodierte Namensliste in `n8n-import.sh`.
 */
export const SHOP_WORKFLOW_IDS = [
  "JKL1Y9E9a28V5s2Z", // shop-check-stock
  "Q7mZx2Nc9RtY4Lp1", // shop-customer-context
  "F3kD8wVb6HsJ2Qa5", // shop-cart-update
  "T9pL4mXc1KfN7Zr3", // shop-order-create
  "B2vR6yGq8WmH5Tx4", // shop-payment
  "5pFuheeFz9xRgtel", // shop-open-complaint (Auftrag E8-12 §2)
  "YQDsqaiw0IW49ONm", // shop-notify-restock (Auftrag E8-12 §3)
] as const;

/** Die vier Service-Workflows (Auftrag E8-03 §4), nach demselben Muster wie `SHOP_WORKFLOW_IDS`. */
export const SUPPORT_WORKFLOW_IDS = [
  "YyfdWVSqtMfCAHj0", // service-context
  "CbFd2xJqAIFg5JcC", // service-find-slots
  "jhKPfa2ZUG1tXLT6", // service-commit-appointment
  "YbSu74u0KsqehY9t", // service-open-case
] as const;

/** Die fünf Technik-Workflows (Auftrag E8-05 §5), nach demselben Muster wie `SUPPORT_WORKFLOW_IDS`. */
export const TECH_WORKFLOW_IDS = [
  "TS1CtxA9h2LqRj4M", // tech-context
  "TS2DiagB8kNwXp5Q", // tech-run-diagnostics
  "TS3RstC7mVfZy6R2", // tech-restart-node
  "TS4TktD6nGaWq7S3", // tech-create-ticket
  "TS5CbkE5pHbUr8T4", // tech-book-callback
] as const;

/** Die fünf Emotive-Workflows (Auftrag E15-02 §1/§2), nach demselben Muster wie `TECH_WORKFLOW_IDS`. */
export const EMOTIVE_WORKFLOW_IDS = [
  "EM1CtxA9h2LqRj4M", // emotive-context
  "EM2FndB8kNwXp5Qz", // emotive-find-appointments
  "EM3BokC7mVfZy6R2", // emotive-book-appointment
  "EM4CseD6nGaWq7S3", // emotive-create-case
  "EM5HndE5pHbUr8T4", // emotive-request-handoff
] as const;

/** Die sechs Hotel-Workflows (Auftrag E15-03 §0, Befund B-06), nach demselben Muster wie `TECH_WORKFLOW_IDS`. */
export const HOTEL_WORKFLOW_IDS = [
  "HT1CtxA9h2LqRj4Mh1", // hotel-context
  "HT2AvlB8kNwXp5Qh2", // hotel-availability
  "HT3QteC7mVfZy6Rh3", // hotel-quote
  "HT4CmtD6nGaWq7Sh4", // hotel-commit
  "HT5CnlE5pHbUr8Th5", // hotel-cancel
  "HT6ReqF4jScVd9Uh6", // hotel-guest-request
] as const;

/**
 * Alle bekannten Szenario-Workflows (Auftrag E8-03 §4, erweitert E8-05 §5, E15-02 §2, E15-03 §0): Grundlage für
 * `deleteExecutionsForSession` unten - eine Löschung nach Sitzungsende/-widerruf muss auch die
 * n8n-Ausführungen der Service-/Technik-Workflows erfassen, nicht nur die des Shops (sonst wäre
 * Konzept §8 "nachgewiesene Löschung" für `support`-/`techsupport`-Sitzungen unvollständig).
 */
const ALL_SCENARIO_WORKFLOW_IDS = [
  ...SHOP_WORKFLOW_IDS,
  ...SUPPORT_WORKFLOW_IDS,
  ...TECH_WORKFLOW_IDS,
  ...HOTEL_WORKFLOW_IDS,
  ...EMOTIVE_WORKFLOW_IDS,
] as const;

async function n8nApiRequest(config: Config, path: string, init?: RequestInit): Promise<Response> {
  if (!config.N8N_API_KEY) {
    throw new N8nApiError("n8n-API-Schlüssel nicht konfiguriert.", "n8n_not_configured");
  }
  try {
    return await fetch(`${config.N8N_BASE_URL}/api/v1${path}`, {
      ...init,
      headers: { ...(init?.headers ?? {}), "X-N8N-API-KEY": config.N8N_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new N8nApiError("n8n ist nicht erreichbar.", "n8n_unreachable");
  }
}

export interface N8nExecutionSummary {
  id: string;
  workflowId?: string;
  status?: string;
  startedAt?: string;
  stoppedAt?: string;
}

/**
 * `GET /api/v1/executions?workflowId=...` (Auftrag E7-03b §2/§3). Die tatsächlich
 * unterstützten Filter/Feldnamen dieser n8n-Version (2.39.8) sind live gegen die Instanz
 * geprüft, siehe Bericht E7-03b Abschnitt "Fähigkeitsprüfung" - nicht aus der (per WebFetch
 * am 23.09.2026 nicht erreichbaren, siehe E7-03 §8) offiziellen Doku übernommen.
 */
export async function listExecutionsForWorkflow(
  config: Config,
  workflowId: string,
  opts: { limit?: number; cursor?: string } = {},
): Promise<{ executions: N8nExecutionSummary[]; nextCursor: string | null }> {
  const params = new URLSearchParams({ workflowId, limit: String(opts.limit ?? 50) });
  if (opts.cursor) {
    params.set("cursor", opts.cursor);
  }
  const response = await n8nApiRequest(config, `/executions?${params.toString()}`);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new N8nApiError(`n8n antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "n8n_error");
  }
  const body = (await response.json()) as { data?: N8nExecutionSummary[]; results?: N8nExecutionSummary[]; nextCursor?: string | null };
  return { executions: body.data ?? body.results ?? [], nextCursor: body.nextCursor ?? null };
}

/** `DELETE /api/v1/executions/{id}` - `404` gilt wie bei der ElevenLabs-Löschung als Erfolg (Löschidempotenz). */
export async function deleteExecution(config: Config, executionId: string): Promise<void> {
  const response = await n8nApiRequest(config, `/executions/${encodeURIComponent(executionId)}`, { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    const detail = await response.text().catch(() => "");
    throw new N8nApiError(`n8n antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "n8n_error");
  }
}

/** `GET /api/v1/executions/{id}?includeData=true` - für die Korrelationsprüfung (Auftrag E7-03b §3). */
export async function getExecutionDetail(config: Config, executionId: string): Promise<unknown> {
  const response = await n8nApiRequest(config, `/executions/${encodeURIComponent(executionId)}?includeData=true`);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new N8nApiError(`n8n antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "n8n_error");
  }
  return response.json();
}

/**
 * Sucht rekursiv nach einem `x-simeas-session`-Header in einem verschachtelten
 * Ausführungsdatensatz (Auftrag E7-03b §3: Korrelationsprüfung). n8n legt Header von
 * `n8n-nodes-base.webhook` unter `headers` im Node-Ausgabe-JSON ab (case-insensitive
 * Schlüssel möglich) - sucht deshalb nach jedem Objektschlüssel, der case-insensitive
 * "x-simeas-session" entspricht, unabhängig von der genauen Verschachtelungstiefe.
 */
export function findSessionHeaderInExecutionData(data: unknown, sessionId: string): boolean {
  if (Array.isArray(data)) {
    return data.some((item) => findSessionHeaderInExecutionData(item, sessionId));
  }
  if (data && typeof data === "object") {
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (/^x-simeas-session$/i.test(key) && value === sessionId) {
        return true;
      }
      if (findSessionHeaderInExecutionData(value, sessionId)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Karenz um das Sitzungsintervall (Auftrag E7-03b §3), damit ein Werkzeugaufruf kurz vor
 * `started_at`/nach `ended_at` (Netzwerklatenz, Uhrenabweichung Server/n8n-Container) nicht
 * aus dem Suchfenster fällt. Nur zur Vorauswahl der Kandidaten (billige Liste ohne
 * `includeData`) - die tatsächliche Löschentscheidung trifft ausschließlich der exakte
 * `x-simeas-session`-Header-Treffer aus `findSessionHeaderInExecutionData` je Kandidat.
 */
const EXECUTION_WINDOW_GRACE_MS = 2 * 60 * 1000;

export interface DeleteExecutionsForSessionResult {
  deletedCount: number;
  failedCount: number;
}

/**
 * Findet und löscht alle n8n-Ausführungen der bekannten Szenario-Workflows (`ALL_SCENARIO_WORKFLOW_IDS`
 * - Shop, Service, Technik, Hotel und Emotive), die zu dieser Sitzung gehören (Auftrag E7-03b
 * §3/§4). Zuordnung über den exakten `x-simeas-session`-Header im
 * Ausführungsdatensatz (live gegen die Instanz bestätigt, siehe Bericht E7-03b) - das
 * Sitzungsintervall dient nur der billigen Vorauswahl (vermeidet `includeData=true` für
 * jede jemals gelaufene Ausführung), nicht der Löschentscheidung selbst. Wirft `N8nApiError`
 * nur, wenn schon die Liste selbst fehlschlägt (z. B. fehlende Leserechte) - einzelne
 * Detail-/Löschfehler je Ausführung werden gezählt, nicht geworfen (Aufrufer soll die
 * übrige Löschkette nicht deshalb abbrechen müssen).
 */
export async function deleteExecutionsForSession(
  config: Config,
  session: { id: string; startedAt: Date | null; endedAt: Date | null },
): Promise<DeleteExecutionsForSessionResult> {
  if (!session.startedAt) {
    return { deletedCount: 0, failedCount: 0 };
  }
  const windowStart = new Date(session.startedAt.getTime() - EXECUTION_WINDOW_GRACE_MS);
  const windowEnd = new Date((session.endedAt ?? new Date()).getTime() + EXECUTION_WINDOW_GRACE_MS);

  let deletedCount = 0;
  let failedCount = 0;
  for (const workflowId of ALL_SCENARIO_WORKFLOW_IDS) {
    let cursor: string | undefined;
    let keepPaging = true;
    while (keepPaging) {
      const { executions, nextCursor } = await listExecutionsForWorkflow(config, workflowId, { limit: 50, cursor });
      for (const execution of executions) {
        const startedAt = execution.startedAt ? new Date(execution.startedAt) : null;
        if (startedAt && (startedAt < windowStart || startedAt > windowEnd)) {
          continue;
        }
        try {
          const detail = await getExecutionDetail(config, execution.id);
          if (!findSessionHeaderInExecutionData(detail, session.id)) {
            continue;
          }
          await deleteExecution(config, execution.id);
          deletedCount++;
        } catch {
          failedCount++;
        }
      }
      // Ausführungen kommen absteigend nach Startzeit (live bestätigt) - sobald die älteste
      // Ausführung der Seite vor dem Suchfenster liegt, kann keine weitere Seite mehr treffen.
      const oldestOnPage = executions[executions.length - 1]?.startedAt;
      keepPaging = Boolean(nextCursor) && !(oldestOnPage && new Date(oldestOnPage) < windowStart);
      cursor = nextCursor ?? undefined;
    }
  }
  return { deletedCount, failedCount };
}

/**
 * Liest eine vollständige Workflow-Definition (Auftrag E7-04 §5, ADR-010: nur lesend für die
 * Versionserfassung). `GET /api/v1/workflows/{id}` ist ein seit Einführung der n8n-REST-API
 * stabiler Endpunkt (anders als die per WebFetch am 23.09.2026 nicht erreichbare offizielle
 * Referenz, siehe E7-03b §8) - live gegen diese Instanz (n8n 2.39.8) bestätigt: `POST
 * /api/admin/versions/capture` für `shop-check-stock` (`SHOP_WORKFLOW_IDS[0]`) über den
 * Agentenzugang auf `test.simeas.org` aufgerufen, siehe Bericht E7-04. Der vollständige
 * Antwortkörper enthält auch Konto-/Verwaltungsmetadaten (`shared` u. a., siehe Auftrag E7-07
 * §1) und wird hier unverändert zurückgegeben - die Auswahl, was davon in `config_versions`
 * landet, trifft `fetchExternalPayload` in `lib/admin/versions.ts` (Positivliste), nicht diese
 * Funktion.
 */
export async function getWorkflow(config: Config, workflowId: string): Promise<unknown> {
  const response = await n8nApiRequest(config, `/workflows/${encodeURIComponent(workflowId)}`);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new N8nApiError(`n8n antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "n8n_error");
  }
  return response.json();
}

/**
 * Schreibt eine zuvor erfasste Workflow-Definition zurück (Auftrag E7-04 §5 "Rückführung").
 * `PUT /api/v1/workflows/{id}` akzeptiert nur die eigentlichen Definitionsfelder
 * (`name`/`nodes`/`connections`/`settings`) - schreibgeschützte Metadaten aus dem erfassten
 * `payload` (`id`/`active`/`activeVersion`/`createdAt`/`updatedAt`/`versionId`/`tags`/...)
 * werden bewusst NICHT mitgeschickt. Live gegen `shop-check-stock` bestätigt (Bericht E7-04,
 * `test.simeas.org`): eine erfasste Version desselben, unveränderten Stands wurde zurück-
 * geschrieben (`POST /api/admin/versions/:id/restore`), der anschließende `scenario=shop-full`-
 * Selbsttest lief unverändert erfolgreich (Warenkorb-/Bestandsprüfungen dieses Workflows weiterhin
 * 200) - der Workflow blieb aktiv und funktionsfähig. `active` wird über PUT ohnehin nicht
 * verändert (dafür existieren eigene Aktivierungs-Endpunkte, hier nicht benötigt: eine
 * Rückführung ändert nur den Workflow-Inhalt, nie seinen Aktivierungsstatus).
 */
export async function updateWorkflow(config: Config, workflowId: string, payload: unknown): Promise<void> {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const body = {
    name: record.name,
    nodes: record.nodes,
    connections: record.connections,
    settings: record.settings ?? {},
  };
  const response = await n8nApiRequest(config, `/workflows/${encodeURIComponent(workflowId)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new N8nApiError(`n8n antwortete mit Status ${response.status}: ${detail.slice(0, 300)}`, "n8n_error");
  }
}

export interface N8nCapabilityProbeStep {
  statusCode: number;
  ok: boolean;
  /** Nur JSON-Schlüsselnamen der Antwort, nie Werte (kein Schlüsselleck über Feldinhalte). */
  fields?: string[];
}

export interface N8nCapabilityProbe {
  configured: boolean;
  listExecutions?: N8nCapabilityProbeStep;
  listExecutionsFilteredByWorkflow?: N8nCapabilityProbeStep;
  deleteExecutionOnRandomId?: N8nCapabilityProbeStep;
}

async function probeStep(config: Config, path: string, init?: RequestInit): Promise<N8nCapabilityProbeStep> {
  try {
    const response = await n8nApiRequest(config, path, init);
    const body = response.status !== 204 ? await response.json().catch(() => null) : null;
    return { statusCode: response.status, ok: response.ok, fields: body && typeof body === "object" ? Object.keys(body) : undefined };
  } catch {
    return { statusCode: 0, ok: false };
  }
}

/**
 * Ermittelt live gegen die konfigurierte n8n-Instanz, welche Rechte der Schlüssel
 * tatsächlich hat (Auftrag E7-03b §2) - nur Statuscodes und Antwort-Feldnamen, nie der
 * Schlüssel selbst oder Ausführungsinhalte. Grundlage für `GET /api/internal/selftest?scenario=n8n`.
 */
export async function probeN8nApiCapabilities(config: Config): Promise<N8nCapabilityProbe> {
  if (!config.N8N_API_KEY) {
    return { configured: false };
  }
  const [listExecutions, listExecutionsFilteredByWorkflow, deleteExecutionOnRandomId] = await Promise.all([
    probeStep(config, "/executions?limit=1"),
    probeStep(config, `/executions?workflowId=${encodeURIComponent(SHOP_WORKFLOW_IDS[0])}&limit=1`),
    probeStep(config, "/executions/999999999", { method: "DELETE" }),
  ]);
  return { configured: true, listExecutions, listExecutionsFilteredByWorkflow, deleteExecutionOnRandomId };
}

/**
 * Ruft einen `simeas/<scenario>/*`-Webhook HMAC-signiert auf (Auftrag E8-01 §6:
 * Verallgemeinerung von `callShopWebhook`, wie in Auftrag E4-01 für `shop-check-stock`
 * etabliert - HMAC, `x-simeas-session`, Zeitlimit, Fehlerklassen unverändert). Wirft bei
 * Netzwerk-/Statusfehler oder ungültiger Antwortform; Aufrufer fangen dies als
 * `tool_unavailable`-Pfad.
 *
 * Auftrag E8-04 §1 (beim Live-Beleg entdeckte, blockierende E8-03-Altlast, nicht Teil der
 * beiden autorisierten Backend-Korrekturen aus §1a/b, aber ohne diese Korrektur bleibt der
 * geforderte n8n-Livebeleg unerreichbar - siehe Bericht): `service_find_slots`/
 * `service_commit_appointment`/`service_open_case` antworten bei `unknown_order`/`unknown_case`
 * bewusst mit echtem HTTP 404 (Auftrag E8-03 §3), und die zugehörigen n8n-Workflows spiegeln
 * diesen Status direkt am Webhook (`Respond 404`-Knoten). `!response.ok` behandelte das bisher
 * wie jeden anderen technischen Fehler (401/500) und verwarf den tatsächlich gültigen,
 * schemakonformen Antwortkörper - `resolveStatus` in `registerScenarioTool` (das die
 * fachliche 404 für die öffentliche Route bestimmt) bekam den Aufrufer nie zu sehen.
 */
export async function callScenarioWebhook<T>(
  config: Config,
  scenario: string,
  workflowKey: string,
  body: Record<string, unknown>,
  resultSchema: { parse: (value: unknown) => T },
): Promise<T> {
  if (!config.N8N_WEBHOOK_SECRET) {
    throw new Error("N8N_WEBHOOK_SECRET fehlt");
  }
  const requestBody = JSON.stringify(body);
  // Auftrag E12-04b §2: `env` sagt dem Workflow, welchen Rückruf-Hairpin (test/prod) seine
  // internen Folgeaufrufe (/api/internal/...) ansprechen sollen - absichtlich NICHT Teil der
  // signierten `requestBody`: jeder der 22 Workflows prüft die Signatur über sein eigenes, aus
  // den fachlichen Feldern rekonstruiertes `canonical`-Objekt (siehe workflows/*.json, Node
  // "Build ... body"); würde `env` dort hineingerechnet, müssten alle 22 Dateien ihre
  // Rekonstruktion deckungsgleich erweitern - fehleranfällig ohne Sicherheitsgewinn, da `env`
  // kein Geheimnis ist und erst NACH erfolgreicher Signaturprüfung der fachlichen Felder zur
  // Auswahl der Rückruf-Basis gelesen wird (`$('Webhook').first().json.body.env`). Die Signatur
  // bleibt unverändert über die fachlichen Felder; `env` wird erst danach an den tatsächlich
  // gesendeten Körper angehängt.
  const sentBody = JSON.stringify({ ...body, env: config.SIMEAS_ENV === "prod" ? "prod" : "test" });
  const response = await fetch(`${config.N8N_BASE_URL}/webhook/simeas/${scenario}/${workflowKey}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-simeas-signature": signBody(requestBody, config.N8N_WEBHOOK_SECRET),
      "x-simeas-session": String(body.sessionId ?? ""),
    },
    body: sentBody,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`n8n antwortete mit Status ${response.status}`);
  }
  return resultSchema.parse(await response.json());
}

/** Rückwärtskompatibler Alias für die bestehenden fünf Shop-Routen (unverändertes Verhalten). */
export function callShopWebhook<T>(config: Config, path: string, body: Record<string, unknown>, resultSchema: { parse: (value: unknown) => T }): Promise<T> {
  return callScenarioWebhook(config, "shop", path, body, resultSchema);
}
