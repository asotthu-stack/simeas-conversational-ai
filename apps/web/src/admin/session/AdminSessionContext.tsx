import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type PropsWithChildren } from "react";
import { adminLogin, adminLoginTotp, adminLogout, fetchAdminMe } from "../api";
import { AdminApiError, type AdminApiErrorCode } from "../types";
import { adminSessionReducer, createInitialAdminSessionState, type AdminSessionState } from "./reducer";

export interface AdminSessionContextValue {
  state: AdminSessionState;
  submitCredentials: (username: string, password: string) => Promise<void>;
  submitTotp: (auth: { code: string } | { recoveryCode: string }) => Promise<void>;
  backToCredentials: () => void;
  logout: () => Promise<void>;
  /** Von Datenabrufen aufgerufen, die `AdminApiError("unauthorized")` fangen (Auftrag §3). */
  reportUnauthorized: () => void;
}

const AdminSessionCtx = createContext<AdminSessionContextValue | null>(null);

function codeOf(error: unknown): AdminApiErrorCode {
  return error instanceof AdminApiError ? error.code : "unknown";
}

export function AdminSessionProvider({ children }: PropsWithChildren) {
  const [state, dispatch] = useReducer(adminSessionReducer, undefined, createInitialAdminSessionState);
  // Hält Callbacks referenzstabil (leere Dependency-Arrays), liest aber immer den
  // aktuellen Zustand - vermeidet veraltete Closures ohne den Zustand selbst
  // zum Dependency-Array jedes Callbacks machen zu müssen.
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    fetchAdminMe()
      .then((me) => {
        if (cancelled) return;
        if (me.username && me.role) {
          dispatch({ type: "INIT_AUTHENTICATED", username: me.username, role: me.role });
        } else {
          dispatch({ type: "INIT_UNAUTHENTICATED" });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        dispatch(codeOf(error) === "not_configured" ? { type: "INIT_NOT_CONFIGURED" } : { type: "INIT_UNAUTHENTICATED" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const submitCredentials = useCallback(async (username: string, password: string) => {
    dispatch({ type: "CREDENTIALS_SUBMIT_STARTED" });
    try {
      const result = await adminLogin(username, password);
      dispatch({ type: "CREDENTIALS_SUBMIT_SUCCEEDED", pendingToken: result.pendingToken });
    } catch (error) {
      dispatch({ type: "CREDENTIALS_SUBMIT_FAILED", code: codeOf(error) });
    }
  }, []);

  const submitTotp = useCallback(async (auth: { code: string } | { recoveryCode: string }) => {
    const pendingToken = stateRef.current.pendingToken;
    if (!pendingToken) {
      return;
    }
    dispatch({ type: "TOTP_SUBMIT_STARTED" });
    try {
      const result = await adminLoginTotp(pendingToken, auth);
      // /api/admin/login/totp liefert kein role-Feld (Vertrag §3.1) - dieser Weg ist laut
      // Auftrag E7-01e §3 ausschließlich der Inhaberzugang (role="owner"); der Agentenzugang
      // hat keinen Browser-Loginpfad, nur Loopback+Token.
      dispatch({ type: "TOTP_SUBMIT_SUCCEEDED", username: result.username, role: "owner" });
    } catch (error) {
      dispatch({ type: "TOTP_SUBMIT_FAILED", code: codeOf(error) });
    }
  }, []);

  const backToCredentials = useCallback(() => dispatch({ type: "BACK_TO_CREDENTIALS" }), []);

  const logout = useCallback(async () => {
    try {
      await adminLogout();
    } catch {
      // Bestes Bemühen (wie demo/session/api.ts endSession) - der Zustand wird lokal
      // ohnehin beendet, ein Netzwerkfehler beim Abmelden soll den Nutzer nicht blockieren.
    }
    dispatch({ type: "LOGGED_OUT" });
  }, []);

  const reportUnauthorized = useCallback(() => dispatch({ type: "SESSION_EXPIRED" }), []);

  const value = useMemo<AdminSessionContextValue>(
    () => ({ state, submitCredentials, submitTotp, backToCredentials, logout, reportUnauthorized }),
    [state, submitCredentials, submitTotp, backToCredentials, logout, reportUnauthorized],
  );

  return <AdminSessionCtx.Provider value={value}>{children}</AdminSessionCtx.Provider>;
}

export function useAdminSession(): AdminSessionContextValue {
  const ctx = useContext(AdminSessionCtx);
  if (!ctx) {
    throw new Error("useAdminSession muss innerhalb von AdminSessionProvider verwendet werden.");
  }
  return ctx;
}
