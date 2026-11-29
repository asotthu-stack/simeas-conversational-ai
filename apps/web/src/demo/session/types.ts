import type {
  EmotiveFeedbackRequest,
  EmotiveSessionStateResponse,
  HotelSessionStateResponse,
  RoleListDemoIdentity,
  RoleListItem,
  ServiceSessionStateResponse,
  SessionModeResponse,
  SessionRole,
  SessionState,
  ShopCustomer,
  ShopOrderState,
  ShopStateResponse,
  TechDeviceView,
  TechSessionStateResponse,
  TicketState,
  WorkflowEvent,
} from "@simeas/shared";

export type SessionMode = "test" | "prod";

/**
 * Antwort von `GET /api/session/mode` (Auftrag E4-02 §1, erweitert E6-01 §6/E6-02 §1/E8-01 §1).
 * Direkt der Vertrag aus `@simeas/shared`, statt eine eigene, leicht abweichende Kopie zu pflegen -
 * so bleiben `maintenanceMessage`/`scenarios` (Auftrag E8-02 §1) automatisch synchron.
 */
export type SessionModeInfo = SessionModeResponse;

export type { RoleListItem, SessionRole };

/** Antwort von `GET /api/session/:id/support/state` (Auftrag E8-03 §8, E8-04 §2/§3). */
export type ServiceSessionState = ServiceSessionStateResponse;

/** Antwort von `GET /api/session/:id/techsupport/state` (Auftrag E8-05 §9.2, E8-06 §1). */
export type TechSessionState = TechSessionStateResponse;

/** Antwort von `GET /api/session/:id/hotel/state` (Auftrag E8-07 §9, E8-08 §1). */
export type HotelSessionState = HotelSessionStateResponse;

/** Antwort von `GET /api/session/:id/emotive/state` (Auftrag E15-01 §3, E15-04b §1). */
export type EmotiveSessionState = EmotiveSessionStateResponse;

/** Eingabe von `POST /api/session/:id/emotive/feedback` (Auftrag E15-04b §3). */
export type EmotiveFeedbackInput = EmotiveFeedbackRequest;

/** Antwort von `POST /api/session/:id/techsupport/relocate-node` bei Erfolg (Auftrag E8-05 §9.1). */
export interface TechRelocateSuccess {
  ok: true;
  device: TechDeviceView;
}

/** Nicht anwendbar (409 `not_applicable`, Auftrag E8-05 §9.1) - `message` kommt direkt vom Backend, nie ein Rohfehlercode. */
export interface TechRelocateRejected {
  ok: false;
  message: string;
}

export type TechRelocateResult = TechRelocateSuccess | TechRelocateRejected;

export type { TicketState };

/** Antwort von `POST /api/ticket/request` (Auftrag E6-01 §2): immer `202`, s. `requestTicket()`. */
export interface TicketRequestResult {
  ok: true;
  message: string;
}

/** Antwort von `POST /api/ticket/redeem` (Auftrag E6-01 §4). */
export interface TicketRedeemResult {
  ticketToken: string;
  budgetRemainingSeconds: number;
  expiresAt: string;
}

/** Antwort von `GET /api/ticket/status` (Auftrag E6-02 §3, kleine Backend-Ergänzung). */
export interface TicketStatusResult {
  state: TicketState;
  budgetRemainingSeconds: number;
  expiresAt: string;
}

/** Antwort von `POST /api/session/start` (Schnittstellenvertrag E4-01 §2). */
export interface StartedSession {
  sessionId: string;
  sessionToken: string;
  conversationToken: string;
  agentId: string;
  budgetSeconds: number;
  expiresAt: string;
}

/** Antwort von `GET /api/session/:id`. */
export interface SessionSnapshot {
  id: string;
  scenario: string;
  state: SessionState;
  remainingSeconds: number;
}

/**
 * Fehlercode aus dem Backend (`ApiError.error.code`) oder ein lokal erkannter
 * Netzwerkfehler. Die Anzeige (Text je Code, Auftrag E4-02 §6) entscheidet
 * die aufrufende Ansicht, nicht der Adapter.
 */
export type SessionAdapterErrorCode =
  | "invalid_test_code"
  | "session_active"
  | "ticket_pending"
  | "elevenlabs_error"
  | "elevenlabs_unreachable"
  | "bad_request"
  | "unauthorized"
  | "not_found"
  | "network_error"
  /** Auftrag E6-01/E6-02: Fehlercodes des Ticketwegs (`/api/ticket/*`, `/api/session/start` mit `ticketToken`). */
  | "ticket_invalid"
  | "ticket_expired"
  | "ticket_exhausted"
  | "invalid_code"
  | "too_many_attempts"
  | "maintenance"
  | "capacity"
  | "quota"
  | "not_configured"
  /** Auftrag E7-01 §3.3/E7-02: `POST /api/session/start` lehnt ein per `SCENARIOS_ENABLED` deaktiviertes Szenario ab. */
  | "scenario_disabled"
  /** Auftrag E8-01 §1: kein Agent für dieses Szenario konfiguriert. */
  | "scenario_unavailable"
  /** Auftrag E8-01 §2/E8-02 §2: Fehlercodes der generischen Rollenwahl (`POST /api/session/:id/role`). */
  | "role_not_found"
  | "role_locked"
  /** Auftrag E5-01/E5-02: Fehlercodes der Shop-Routen (`shop/customer`, `/pay`, `/order/modify`, `/order/cancel`). */
  | "unknown_customer"
  | "order_locked"
  | "no_pending_order"
  | "order_mismatch"
  | "version_mismatch"
  | "payment_unavailable"
  | "payment_rejected"
  | "order_not_found"
  | "not_pending"
  | "amount_mismatch"
  | "not_modifiable"
  | "not_cancellable"
  /** Auftrag E8-14 §2: Fehlercodes von `POST /api/session/:id/reconnect` (`scenario_unavailable` oben bereits vorhanden). */
  | "not_active"
  | "reconnect_limit"
  | "unknown";

export class SessionAdapterError extends Error {
  readonly code: SessionAdapterErrorCode;
  readonly status?: number;
  /** Nur bei `session_active` (409, Auftrag E4-03 §3): Ablaufzeitpunkt der blockierenden Sitzung. */
  readonly expiresAt?: string;

  constructor(code: SessionAdapterErrorCode, status?: number, expiresAt?: string) {
    super(`Sitzungsfehler: ${code}`);
    this.name = "SessionAdapterError";
    this.code = code;
    this.status = status;
    this.expiresAt = expiresAt;
  }
}

export type { WorkflowEvent, ShopStateResponse };

/** Antwort von `GET /api/session/roles?scenario=…` (Auftrag E8-02 §2). */
export interface RoleListResult {
  roles: RoleListItem[];
  /** Nur Szenario `emotive` (Auftrag E15-04a). */
  demoIdentity?: RoleListDemoIdentity;
}

/** Antwort von `POST /api/session/:id/role` (Auftrag E8-01 §2). */
export interface RoleSelectResult {
  ok: true;
  role: SessionRole;
}

/** Antwort von `GET /api/session/:id/role` (Auftrag E8-01 §2). */
export interface RoleGetResult {
  role: SessionRole | null;
  locked: boolean;
}

/** Antwort von `POST /api/session/:id/shop/customer` (Auftrag E5-01 §3). */
export interface CustomerSelectionResult {
  ok: true;
  customer: ShopCustomer;
}

/** Antwort von `POST /api/session/:id/shop/order/modify`. */
export interface OrderModifyResult {
  ok: true;
  cart: ShopStateResponse["cart"];
}

/** Antwort von `POST /api/session/:id/shop/order/cancel`. */
export interface OrderCancelResult {
  ok: true;
  order: { id: string; version: number; status: "cancelled" };
}

/** Antwort von `POST /api/session/:id/shop/pay`. */
export interface PayResult {
  ok: true;
  order: ShopOrderState;
}

/** Antwort von `POST /api/session/:id/reconnect` (Auftrag E8-14 §2). */
export interface ReconnectResult {
  conversationToken: string;
  agentId: string;
  reconnectsUsed: number;
}
