import type { AdminApiErrorCode, AdminRole } from "../types";

/**
 * Zustandsdiagramm der Admin-Anmeldung (Auftrag E7-02 §2/§3):
 *
 *   checking ──/me ok──────────────────────────────────────► authenticated
 *   checking ──/me 401──────────────────────────────────────► loggedOut
 *   checking ──/me 503 not_configured───────────────────────► notConfigured
 *   loggedOut ──Anmeldedaten ok (pendingToken)───────────────► loggedOut (loginStep=totp)
 *   loggedOut[totp] ──Code/Wiederherstellungscode ok─────────► authenticated
 *   authenticated ──beliebige Admin-Anfrage antwortet 401────► sessionExpired
 *   sessionExpired ──erneute Anmeldung ok────────────────────► authenticated
 *   authenticated/sessionExpired ──Abmelden──────────────────► loggedOut
 *
 * `sessionExpired` ist bewusst von `loggedOut` getrennt: nur bei `loggedOut`/`checking`
 * verschwindet die Fachoberfläche (AdminApp) - bei `sessionExpired` bleibt sie gemountet
 * und zeigt ein Anmelde-Overlay darüber, damit nicht abgeschickte Formulareingaben
 * erhalten bleiben (Auftrag §3: "ohne Datenverlust in nicht abgeschickten Formularen").
 */
export type AdminSessionStatus = "checking" | "notConfigured" | "loggedOut" | "sessionExpired" | "authenticated";

export type AdminLoginStep = "credentials" | "totp";

export interface AdminSessionState {
  status: AdminSessionStatus;
  loginStep: AdminLoginStep;
  pendingToken: string | null;
  username: string | null;
  role: AdminRole | null;
  loginPending: boolean;
  loginErrorCode: AdminApiErrorCode | null;
  totpPending: boolean;
  totpErrorCode: AdminApiErrorCode | null;
}

export function createInitialAdminSessionState(): AdminSessionState {
  return {
    status: "checking",
    loginStep: "credentials",
    pendingToken: null,
    username: null,
    role: null,
    loginPending: false,
    loginErrorCode: null,
    totpPending: false,
    totpErrorCode: null,
  };
}

export type AdminSessionAction =
  | { type: "INIT_AUTHENTICATED"; username: string; role: AdminRole }
  | { type: "INIT_UNAUTHENTICATED" }
  | { type: "INIT_NOT_CONFIGURED" }
  | { type: "CREDENTIALS_SUBMIT_STARTED" }
  | { type: "CREDENTIALS_SUBMIT_SUCCEEDED"; pendingToken: string }
  | { type: "CREDENTIALS_SUBMIT_FAILED"; code: AdminApiErrorCode }
  | { type: "TOTP_SUBMIT_STARTED" }
  | { type: "TOTP_SUBMIT_SUCCEEDED"; username: string; role: AdminRole }
  | { type: "TOTP_SUBMIT_FAILED"; code: AdminApiErrorCode }
  | { type: "BACK_TO_CREDENTIALS" }
  | { type: "SESSION_EXPIRED" }
  | { type: "LOGGED_OUT" };

export function adminSessionReducer(state: AdminSessionState, action: AdminSessionAction): AdminSessionState {
  switch (action.type) {
    case "INIT_AUTHENTICATED":
      return { ...state, status: "authenticated", username: action.username, role: action.role };

    case "INIT_UNAUTHENTICATED":
      return { ...state, status: "loggedOut" };

    case "INIT_NOT_CONFIGURED":
      return { ...state, status: "notConfigured" };

    case "CREDENTIALS_SUBMIT_STARTED":
      return { ...state, loginPending: true, loginErrorCode: null };

    case "CREDENTIALS_SUBMIT_SUCCEEDED":
      return { ...state, loginPending: false, loginStep: "totp", pendingToken: action.pendingToken, totpErrorCode: null };

    case "CREDENTIALS_SUBMIT_FAILED":
      if (action.code === "not_configured") {
        return { ...state, status: "notConfigured", loginPending: false };
      }
      return { ...state, loginPending: false, loginErrorCode: action.code };

    case "TOTP_SUBMIT_STARTED":
      return { ...state, totpPending: true, totpErrorCode: null };

    case "TOTP_SUBMIT_SUCCEEDED":
      return {
        ...state,
        status: "authenticated",
        loginStep: "credentials",
        pendingToken: null,
        username: action.username,
        role: action.role,
        loginErrorCode: null,
        totpErrorCode: null,
      };

    case "TOTP_SUBMIT_FAILED":
      if (action.code === "not_configured") {
        return { ...state, status: "notConfigured", totpPending: false };
      }
      return { ...state, totpPending: false, totpErrorCode: action.code };

    case "BACK_TO_CREDENTIALS":
      return { ...state, loginStep: "credentials", pendingToken: null, totpErrorCode: null };

    case "SESSION_EXPIRED":
      if (state.status !== "authenticated") {
        return state;
      }
      return { ...state, status: "sessionExpired", loginStep: "credentials", pendingToken: null, loginErrorCode: null, totpErrorCode: null };

    case "LOGGED_OUT":
      return { ...createInitialAdminSessionState(), status: "loggedOut" };

    default:
      return state;
  }
}
