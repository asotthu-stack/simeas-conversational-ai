// ADMIN_CSRF_HEADER bewusst aus dem zod-freien Unterpfad (Bundle-Befund E7-02, siehe
// packages/shared/src/admin-constants.ts) - alles andere hier sind reine Typen (erased).
import { ADMIN_CSRF_HEADER } from "@simeas/shared/admin-constants";
import {
  type AdminApplicationTicketRequest,
  type AdminApplicationTicketResponse,
  type AdminApplicationTicketsListResponse,
  type AdminAuditListResponse,
  type AdminCreateOkResponse,
  type AdminDisposableOverrideRequest,
  type AdminEmergencyReleaseResponse,
  type AdminEmergencyStopResponse,
  type AdminLoginResponse,
  type AdminLogoutResponse,
  type AdminMeResponse,
  type AdminOverviewResponse,
  type AdminSessionDetailResponse,
  type AdminSessionsListResponse,
  type AdminSettingsListResponse,
  type AdminSettingsPatchResponse,
  type AdminTestTicketRequest,
  type AdminTestTicketResponse,
  type AdminTicketActionResponse,
  type AdminTicketDetailResponse,
  type AdminTicketExceptionRequest,
  type AdminTicketExtendResponse,
  type AdminTicketsListResponse,
  type AdminTotpResponse,
  type AdminTranscriptResponse,
  type AdminTranscriptSearchResponse,
  type AnalysisJobCreateRequest,
  type AnalysisJobCreateResponse,
  type AnalysisJobDetailResponse,
  type AnalysisJobListResponse,
  type ConfigVersionCaptureRequest,
  type ConfigVersionCaptureResponse,
  type ConfigVersionDetail,
  type ConfigVersionDiffResponse,
  type ConfigVersionListResponse,
  type ConfigVersionRestoreResponse,
  type Finding,
  type FindingListResponse,
} from "@simeas/shared";
import { readAdminCsrfCookie } from "./csrf";
import { AdminApiError, type AdminApiErrorCode } from "./types";

async function adminErrorInfoFrom(response: Response): Promise<AdminApiErrorCode> {
  try {
    const body: unknown = await response.json();
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    return typeof code === "string" ? (code as AdminApiErrorCode) : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Wie `demo/session/api.ts` `requestJson`, ergänzt um das CSRF-Double-Submit (Vertrag §3.1):
 * jede zustandsändernde Anfrage bekommt den Header `x-simeas-csrf` mit dem Wert des
 * gleichnamigen Cookies. GET/HEAD ändern nichts serverseitig und brauchen ihn nicht.
 */
async function adminRequestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readAdminCsrfCookie();
    if (csrf) {
      headers[ADMIN_CSRF_HEADER] = csrf;
    }
  }

  let response: Response;
  try {
    response = await fetch(input, { ...init, headers });
  } catch {
    throw new AdminApiError("network_error");
  }
  if (!response.ok) {
    const code = await adminErrorInfoFrom(response);
    throw new AdminApiError(code, response.status);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return { method, headers: { "content-type": "application/json" }, body: body !== undefined ? JSON.stringify(body) : undefined };
}

function queryString<T extends object>(params: T): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params as Record<string, string | number | undefined>)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const asString = search.toString();
  return asString ? `?${asString}` : "";
}

// --- Anmeldung (Vertrag §3.1) ------------------------------------------------

export function adminLogin(username: string, password: string): Promise<AdminLoginResponse> {
  return adminRequestJson<AdminLoginResponse>("/api/admin/login", jsonInit("POST", { username, password }));
}

export function adminLoginTotp(pendingToken: string, auth: { code: string } | { recoveryCode: string }): Promise<AdminTotpResponse> {
  return adminRequestJson<AdminTotpResponse>("/api/admin/login/totp", jsonInit("POST", { pendingToken, ...auth }));
}

export function adminLogout(): Promise<AdminLogoutResponse> {
  return adminRequestJson<AdminLogoutResponse>("/api/admin/logout", { method: "POST" });
}

export function fetchAdminMe(): Promise<AdminMeResponse> {
  return adminRequestJson<AdminMeResponse>("/api/admin/me");
}

// --- Übersicht/Notstopp (Vertrag §3.3/§3.4) ----------------------------------

export function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  return adminRequestJson<AdminOverviewResponse>("/api/admin/overview");
}

export function postEmergencyStop(reason: string): Promise<AdminEmergencyStopResponse> {
  return adminRequestJson<AdminEmergencyStopResponse>("/api/admin/emergency-stop", jsonInit("POST", { reason }));
}

export function postEmergencyStopRelease(reason: string): Promise<AdminEmergencyReleaseResponse> {
  return adminRequestJson<AdminEmergencyReleaseResponse>("/api/admin/emergency-stop/release", jsonInit("POST", { reason }));
}

// --- Laufzeitkonfiguration/Änderungsprotokoll (Vertrag §3.2) -----------------

export function fetchAdminSettings(): Promise<AdminSettingsListResponse> {
  return adminRequestJson<AdminSettingsListResponse>("/api/admin/settings");
}

export function patchAdminSetting(key: string, value: unknown, reason: string): Promise<AdminSettingsPatchResponse> {
  return adminRequestJson<AdminSettingsPatchResponse>("/api/admin/settings", jsonInit("PATCH", { key, value, reason }));
}

export function fetchAdminAudit(params: { limit?: number; cursor?: string } = {}): Promise<AdminAuditListResponse> {
  return adminRequestJson<AdminAuditListResponse>(`/api/admin/audit${queryString(params)}`);
}

// --- Sitzungen (Vertrag §3.4) -------------------------------------------------

export interface AdminSessionsQuery {
  state?: string;
  scenario?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
  /** Auftrag E8-10b §2: blendet Sitzungen mit einem Testticket aus. */
  excludeTestSessions?: boolean;
}

export function fetchAdminSessions(query: AdminSessionsQuery = {}): Promise<AdminSessionsListResponse> {
  return adminRequestJson<AdminSessionsListResponse>(`/api/admin/sessions${queryString(query)}`);
}

export function fetchAdminSessionDetail(id: string): Promise<AdminSessionDetailResponse> {
  return adminRequestJson<AdminSessionDetailResponse>(`/api/admin/sessions/${id}`);
}

// --- Tickets (Vertrag §3.4) ----------------------------------------------------

export interface AdminTicketsQuery {
  q?: string;
  state?: string;
  date?: string;
  cursor?: string;
  limit?: number;
}

export function fetchAdminTickets(query: AdminTicketsQuery = {}): Promise<AdminTicketsListResponse> {
  return adminRequestJson<AdminTicketsListResponse>(`/api/admin/tickets${queryString(query)}`);
}

export function fetchAdminTicketDetail(id: string): Promise<AdminTicketDetailResponse> {
  return adminRequestJson<AdminTicketDetailResponse>(`/api/admin/tickets/${id}`);
}

/** Auftrag E8-10b §2: `code` erscheint nur in dieser einen Antwort, danach nicht mehr. */
export function issueTestTicket(body: AdminTestTicketRequest): Promise<AdminTestTicketResponse> {
  return adminRequestJson<AdminTestTicketResponse>("/api/admin/tickets/test", jsonInit("POST", body));
}

/** Auftrag E9-04 §A2: `code`/`link` erscheinen nur in dieser einen Antwort, danach nicht mehr. */
export function issueApplicationTicket(body: AdminApplicationTicketRequest): Promise<AdminApplicationTicketResponse> {
  return adminRequestJson<AdminApplicationTicketResponse>("/api/admin/tickets/application", jsonInit("POST", body));
}

/** Auftrag E9-04 §A5: angereicherte Liste für die Admin-Karte "Bewerbercodes". */
export function fetchApplicationTickets(): Promise<AdminApplicationTicketsListResponse> {
  return adminRequestJson<AdminApplicationTicketsListResponse>("/api/admin/tickets/application");
}

function postTicketAction(id: string, action: "block" | "unblock" | "resend", reason: string): Promise<AdminTicketActionResponse> {
  return adminRequestJson<AdminTicketActionResponse>(`/api/admin/tickets/${id}/${action}`, jsonInit("POST", { reason }));
}

export const blockTicket = (id: string, reason: string) => postTicketAction(id, "block", reason);
export const unblockTicket = (id: string, reason: string) => postTicketAction(id, "unblock", reason);
export const resendTicket = (id: string, reason: string) => postTicketAction(id, "resend", reason);

export function extendTicket(id: string, reason: string): Promise<AdminTicketExtendResponse> {
  return adminRequestJson<AdminTicketExtendResponse>(`/api/admin/tickets/${id}/extend`, jsonInit("POST", { reason }));
}

export function createTicketException(body: AdminTicketExceptionRequest): Promise<AdminCreateOkResponse> {
  return adminRequestJson<AdminCreateOkResponse>("/api/admin/ticket-exceptions", jsonInit("POST", body));
}

export function setDisposableOverride(body: AdminDisposableOverrideRequest): Promise<AdminCreateOkResponse> {
  return adminRequestJson<AdminCreateOkResponse>("/api/admin/disposable-overrides", jsonInit("POST", body));
}

// --- Transkripte und Suche (Auftrag E7-04 §1/§2) ------------------------------
// Transkript-/Werkzeugprotokollinhalte (transcript.content, toolLogs[].requestJson/responseJson)
// sind NICHT vertrauenswürdige Besucherdaten (CLAUDE.md Regel 6) - dieser Adapter reicht sie nur
// durch; die anzeigenden Komponenten dürfen sie nie als HTML interpretieren oder Links darin
// automatisch aktivieren (siehe SessionDetailPage.tsx).

export function fetchAdminTranscript(sessionId: string): Promise<AdminTranscriptResponse> {
  return adminRequestJson<AdminTranscriptResponse>(`/api/admin/sessions/${sessionId}/transcript`);
}

export interface AdminTranscriptSearchQuery {
  q: string;
  scenario?: string;
  from?: string;
  to?: string;
  onlyWithFindings?: boolean;
}

export function searchAdminTranscripts(query: AdminTranscriptSearchQuery): Promise<AdminTranscriptSearchResponse> {
  return adminRequestJson<AdminTranscriptSearchResponse>(`/api/admin/transcripts/search${queryString(query)}`);
}

// --- Analyse-Warteschlange (Auftrag E7-04 §3) --------------------------------

export function createAnalysisJob(body: AnalysisJobCreateRequest): Promise<AnalysisJobCreateResponse> {
  return adminRequestJson<AnalysisJobCreateResponse>("/api/admin/analysis/jobs", jsonInit("POST", body));
}

export interface AnalysisJobsQuery {
  state?: string;
  cursor?: string;
  limit?: number;
}

export function fetchAnalysisJobs(query: AnalysisJobsQuery = {}): Promise<AnalysisJobListResponse> {
  return adminRequestJson<AnalysisJobListResponse>(`/api/admin/analysis/jobs${queryString(query)}`);
}

export function fetchAnalysisJobDetail(id: string): Promise<AnalysisJobDetailResponse> {
  return adminRequestJson<AnalysisJobDetailResponse>(`/api/admin/analysis/jobs/${id}`);
}

export function cancelAnalysisJob(id: string, reason: string): Promise<AdminCreateOkResponse> {
  return adminRequestJson<AdminCreateOkResponse>(`/api/admin/analysis/jobs/${id}/cancel`, jsonInit("POST", { reason }));
}

// --- Befunde (Auftrag E7-04 §4) ----------------------------------------------

export interface FindingsQuery {
  dimension?: string;
  severity?: string;
  sessionId?: string;
  status?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export function fetchFindings(query: FindingsQuery = {}): Promise<FindingListResponse> {
  return adminRequestJson<FindingListResponse>(`/api/admin/findings${queryString(query)}`);
}

export function fetchFindingDetail(id: string): Promise<Finding> {
  return adminRequestJson<Finding>(`/api/admin/findings/${id}`);
}

export function updateFindingStatus(id: string, status: string, reason: string): Promise<AdminCreateOkResponse> {
  return adminRequestJson<AdminCreateOkResponse>(`/api/admin/findings/${id}/status`, jsonInit("POST", { status, reason }));
}

// --- Versionierung (Auftrag E7-04 §5) ----------------------------------------

export function captureConfigVersion(body: ConfigVersionCaptureRequest): Promise<ConfigVersionCaptureResponse> {
  return adminRequestJson<ConfigVersionCaptureResponse>("/api/admin/versions/capture", jsonInit("POST", body));
}

export interface ConfigVersionsQuery {
  kind?: string;
  externalId?: string;
}

export function fetchConfigVersions(query: ConfigVersionsQuery = {}): Promise<ConfigVersionListResponse> {
  return adminRequestJson<ConfigVersionListResponse>(`/api/admin/versions${queryString(query)}`);
}

export function fetchConfigVersionDetail(id: string): Promise<ConfigVersionDetail> {
  return adminRequestJson<ConfigVersionDetail>(`/api/admin/versions/${id}`);
}

export function diffConfigVersions(fromId: string, toId: string): Promise<ConfigVersionDiffResponse> {
  return adminRequestJson<ConfigVersionDiffResponse>(`/api/admin/versions/diff${queryString({ from: fromId, to: toId })}`);
}

export function restoreConfigVersion(id: string, reason: string): Promise<ConfigVersionRestoreResponse> {
  return adminRequestJson<ConfigVersionRestoreResponse>(`/api/admin/versions/${id}/restore`, jsonInit("POST", { reason }));
}
