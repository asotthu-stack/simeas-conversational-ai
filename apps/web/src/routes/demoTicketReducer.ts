import type { StoredTicket } from "../demo/session/ticketStorage";
import type { SessionAdapterErrorCode, SessionModeInfo } from "../demo/session/types";
import type { TranslationKey } from "../i18n";

/** Schritte auf `/demo` (Auftrag E6-02 §2): 1 E-Mail, 2 Code, 3 Szenariokarte. */
export type TicketFlowStep = "loading" | "email" | "code" | "scenario";

export const RESEND_LOCK_MS = 60_000;

export interface TicketFlowState {
  modeInfo: SessionModeInfo | null;
  modeLoadFailed: boolean;
  step: TicketFlowStep;

  email: string;
  /** B4.3 (Auftrag E9-01 Teil B): Pflicht-Bestätigung, nicht vorausgewählt - ohne Häkchen bleibt "Zugangscode anfordern" deaktiviert. */
  acceptTerms: boolean;
  requestPending: boolean;
  /** Ab dem ersten erfolgreichen `202` dauerhaft sichtbar (Auftrag §2: derselbe neutrale Hinweis). */
  requestNotice: boolean;
  requestErrorCode: SessionAdapterErrorCode | null;
  /** Epoch-Millisekunden, bis zu denen „Erneut senden“ gesperrt ist (Auftrag §2: 60-s-Sperre). */
  resendAvailableAt: number | null;

  code: string;
  redeemPending: boolean;
  redeemErrorCode: SessionAdapterErrorCode | null;

  ticket: StoredTicket | null;
  /** Warum Schritt 1 erneut gezeigt wird, für eine erklärende Zeile (Auftrag §3). */
  backToEmailReason: "expired" | "exhausted" | null;
}

export function createInitialTicketFlowState(): TicketFlowState {
  return {
    modeInfo: null,
    modeLoadFailed: false,
    step: "loading",
    email: "",
    acceptTerms: false,
    requestPending: false,
    requestNotice: false,
    requestErrorCode: null,
    resendAvailableAt: null,
    code: "",
    redeemPending: false,
    redeemErrorCode: null,
    ticket: null,
    backToEmailReason: null,
  };
}

export type TicketFlowAction =
  | { type: "MODE_LOADED"; modeInfo: SessionModeInfo }
  | { type: "MODE_LOAD_FAILED" }
  /** Ergebnis der Startprüfung aus sessionStorage (Auftrag §2: gültiges Ticket → sofort Schritt 3). */
  | { type: "TICKET_HYDRATED"; ticket: StoredTicket | null }
  | { type: "SET_EMAIL"; value: string }
  | { type: "SET_ACCEPT_TERMS"; value: boolean }
  | { type: "REQUEST_STARTED" }
  | { type: "REQUEST_SUCCEEDED"; now: number }
  | { type: "REQUEST_FAILED"; code: SessionAdapterErrorCode }
  /** Auftrag E8-10d §2: "Ich habe bereits einen Zugangscode" auf der Startkarte → Schritt 2 ohne E-Mail-Anforderung. */
  | { type: "SHOW_CODE_STEP" }
  /** Auftrag E8-10d §2: "Zurück" in Schritt 2 → zurück zur Startkarte. */
  | { type: "BACK_TO_START" }
  | { type: "SET_CODE"; value: string }
  | { type: "REDEEM_STARTED" }
  | { type: "REDEEM_SUCCEEDED"; ticket: StoredTicket }
  | { type: "REDEEM_FAILED"; code: SessionAdapterErrorCode }
  /** Serverseitig als nicht mehr nutzbar erkannt (Statusabruf beim Betreten von Schritt 3). */
  | { type: "TICKET_INVALID"; reason: "expired" | "exhausted" };

/** Großschreibung erzwingen, Leerraum/eingefügte Trennzeichen entfernen (Auftrag §2: Normalisierung). */
export function normalizeTicketCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

export function isResendLocked(state: TicketFlowState, now: number): boolean {
  return state.resendAvailableAt !== null && now < state.resendAvailableAt;
}

export function ticketFlowReducer(state: TicketFlowState, action: TicketFlowAction): TicketFlowState {
  switch (action.type) {
    case "MODE_LOADED":
      return { ...state, modeInfo: action.modeInfo };

    case "MODE_LOAD_FAILED":
      return { ...state, modeLoadFailed: true, step: state.step === "loading" ? "email" : state.step };

    case "TICKET_HYDRATED":
      if (action.ticket) {
        return { ...state, ticket: action.ticket, step: "scenario", backToEmailReason: null };
      }
      return { ...state, step: state.step === "loading" ? "email" : state.step };

    case "SET_EMAIL":
      return { ...state, email: action.value, requestErrorCode: null };

    case "SET_ACCEPT_TERMS":
      return { ...state, acceptTerms: action.value };

    case "SHOW_CODE_STEP":
      return { ...state, step: "code", redeemErrorCode: null };

    case "BACK_TO_START":
      return {
        ...state,
        step: "email",
        code: "",
        redeemErrorCode: null,
        requestErrorCode: null,
        requestNotice: false,
        resendAvailableAt: null,
      };

    case "REQUEST_STARTED":
      return { ...state, requestPending: true, requestErrorCode: null };

    case "REQUEST_SUCCEEDED":
      return { ...state, requestPending: false, requestNotice: true, resendAvailableAt: action.now + RESEND_LOCK_MS, step: "code" };

    case "REQUEST_FAILED":
      return { ...state, requestPending: false, requestErrorCode: action.code };

    case "SET_CODE":
      return { ...state, code: normalizeTicketCode(action.value), redeemErrorCode: null };

    case "REDEEM_STARTED":
      return { ...state, redeemPending: true, redeemErrorCode: null };

    case "REDEEM_SUCCEEDED":
      return { ...state, redeemPending: false, ticket: action.ticket, step: "scenario", code: "" };

    case "REDEEM_FAILED":
      return { ...state, redeemPending: false, redeemErrorCode: action.code };

    case "TICKET_INVALID":
      return {
        ...state,
        ticket: null,
        step: "email",
        backToEmailReason: action.reason,
        code: "",
        requestNotice: false,
        resendAvailableAt: null,
      };

    default:
      return state;
  }
}

/** Auftrag §1: alle Fehlercodes von `POST /api/ticket/request` auf `de.json`-Texte gemappt. */
export const TICKET_REQUEST_ERROR_KEYS: Record<string, TranslationKey> = {
  bad_request: "demo.ticket.requestError.badRequest",
  maintenance: "demo.ticket.requestError.maintenance",
  capacity: "demo.ticket.requestError.capacity",
  not_configured: "demo.ticket.requestError.notConfigured",
  network_error: "demo.ticket.requestError.networkError",
  unknown: "demo.ticket.requestError.unknown",
};

/** Auftrag §1: alle Fehlercodes von `POST /api/ticket/redeem` auf `de.json`-Texte gemappt. */
export const TICKET_REDEEM_ERROR_KEYS: Record<string, TranslationKey> = {
  bad_request: "demo.ticket.redeemError.badRequest",
  invalid_code: "demo.ticket.redeemError.invalidCode",
  ticket_expired: "demo.ticket.redeemError.ticketExpired",
  too_many_attempts: "demo.ticket.redeemError.tooManyAttempts",
  network_error: "demo.ticket.redeemError.networkError",
  unknown: "demo.ticket.redeemError.unknown",
};
