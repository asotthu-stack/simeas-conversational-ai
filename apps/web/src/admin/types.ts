import type {
  AdminApplicationTicketListItem,
  AdminApplicationTicketRequest,
  AdminApplicationTicketResponse,
  AdminApplicationTicketsListResponse,
  AdminAuditEntry,
  AdminDemoState,
  AdminOverviewResponse,
  AdminRole,
  AdminSessionCallReport,
  AdminSessionClientEvent,
  AdminSessionDetailResponse,
  AdminSessionEvent,
  AdminSessionListItem,
  AdminSettingEntry,
  AdminSettingKey,
  AdminTestTicketRequest,
  AdminTestTicketResponse,
  AdminTicketDetailResponse,
  AdminTicketListItem,
  AdminTranscriptResponse,
  AdminTranscriptSearchItem,
  AnalysisDimension,
  AnalysisJob,
  AnalysisJobDetailResponse,
  AnalysisJobState,
  AnalysisSeverity,
  ConfigVersion,
  ConfigVersionDetail,
  ConfigVersionDiffEntry,
  ConfigVersionKind,
  Finding,
  FindingStatus,
  ScenarioEnabledMap,
  TicketKind,
} from "@simeas/shared";

export type {
  AdminApplicationTicketListItem,
  AdminApplicationTicketRequest,
  AdminApplicationTicketResponse,
  AdminApplicationTicketsListResponse,
  AdminAuditEntry,
  AdminDemoState,
  AdminOverviewResponse,
  AdminRole,
  AdminSessionCallReport,
  AdminSessionClientEvent,
  AdminSessionDetailResponse,
  AdminSessionEvent,
  AdminSessionListItem,
  AdminSettingEntry,
  AdminSettingKey,
  AdminTestTicketRequest,
  AdminTestTicketResponse,
  AdminTicketDetailResponse,
  AdminTicketListItem,
  AdminTranscriptResponse,
  AdminTranscriptSearchItem,
  AnalysisDimension,
  AnalysisJob,
  AnalysisJobDetailResponse,
  AnalysisJobState,
  AnalysisSeverity,
  ConfigVersion,
  ConfigVersionDetail,
  ConfigVersionDiffEntry,
  ConfigVersionKind,
  Finding,
  FindingStatus,
  ScenarioEnabledMap,
  TicketKind,
};

/**
 * Fehlercode aus dem Backend (`ApiError.error.code`, Vertrag `Docs/Etappen/E7-01-Admin-Backend.md`
 * Abschnitt 3) oder ein lokal erkannter Netzwerkfehler. Die Anzeige entscheidet die aufrufende
 * Ansicht (wie beim Besuchersitzungs-Adapter, `demo/session/types.ts`), nicht dieser Adapter.
 */
export type AdminApiErrorCode =
  | "bad_request"
  | "invalid_credentials"
  | "forbidden"
  | "not_configured"
  | "unauthorized"
  | "unknown_key"
  | "invalid_value"
  | "agent_not_configured"
  | "analysis_not_configured"
  | "not_found"
  | "already_blocked"
  | "not_blocked"
  | "ticket_expired"
  | "ticket_exhausted"
  | "already_extended"
  | "maintenance"
  | "capacity"
  | "network_error"
  | "unknown";

export class AdminApiError extends Error {
  readonly code: AdminApiErrorCode;
  readonly status?: number;

  constructor(code: AdminApiErrorCode, status?: number) {
    super(`Admin-API-Fehler: ${code}`);
    this.name = "AdminApiError";
    this.code = code;
    this.status = status;
  }
}

/** `true`, wenn eine Admin-Sitzung nicht (mehr) gültig ist - Auslöser für "Sitzung abgelaufen" (Auftrag §3). */
export function isAdminSessionExpired(error: unknown): boolean {
  return error instanceof AdminApiError && error.code === "unauthorized";
}
