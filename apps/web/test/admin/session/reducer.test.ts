import { describe, expect, it } from "vitest";
import { adminSessionReducer, createInitialAdminSessionState } from "../../../src/admin/session/reducer";

describe("adminSessionReducer", () => {
  it("starts in checking", () => {
    expect(createInitialAdminSessionState().status).toBe("checking");
  });

  it("INIT_AUTHENTICATED moves straight to authenticated with username/role", () => {
    const state = adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_AUTHENTICATED", username: "inhaber", role: "owner" });
    expect(state.status).toBe("authenticated");
    expect(state.username).toBe("inhaber");
    expect(state.role).toBe("owner");
  });

  it("INIT_UNAUTHENTICATED moves to loggedOut, INIT_NOT_CONFIGURED to notConfigured", () => {
    expect(adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_UNAUTHENTICATED" }).status).toBe("loggedOut");
    expect(adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_NOT_CONFIGURED" }).status).toBe("notConfigured");
  });

  describe("credentials step", () => {
    const loggedOut = adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_UNAUTHENTICATED" });

    it("CREDENTIALS_SUBMIT_STARTED sets loginPending and clears a previous error", () => {
      const withError = adminSessionReducer(loggedOut, { type: "CREDENTIALS_SUBMIT_FAILED", code: "invalid_credentials" });
      const started = adminSessionReducer(withError, { type: "CREDENTIALS_SUBMIT_STARTED" });
      expect(started.loginPending).toBe(true);
      expect(started.loginErrorCode).toBeNull();
    });

    it("CREDENTIALS_SUBMIT_SUCCEEDED advances to the totp step with the pending token", () => {
      const state = adminSessionReducer(loggedOut, { type: "CREDENTIALS_SUBMIT_SUCCEEDED", pendingToken: "p-1" });
      expect(state.status).toBe("loggedOut");
      expect(state.loginStep).toBe("totp");
      expect(state.pendingToken).toBe("p-1");
    });

    it("CREDENTIALS_SUBMIT_FAILED with invalid_credentials keeps the credentials step and records the code", () => {
      const state = adminSessionReducer(loggedOut, { type: "CREDENTIALS_SUBMIT_FAILED", code: "invalid_credentials" });
      expect(state.status).toBe("loggedOut");
      expect(state.loginStep).toBe("credentials");
      expect(state.loginErrorCode).toBe("invalid_credentials");
    });

    it("CREDENTIALS_SUBMIT_FAILED with not_configured switches the whole app to notConfigured", () => {
      const state = adminSessionReducer(loggedOut, { type: "CREDENTIALS_SUBMIT_FAILED", code: "not_configured" });
      expect(state.status).toBe("notConfigured");
    });
  });

  describe("totp step", () => {
    const atTotpStep = adminSessionReducer(adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_UNAUTHENTICATED" }), {
      type: "CREDENTIALS_SUBMIT_SUCCEEDED",
      pendingToken: "p-1",
    });

    it("TOTP_SUBMIT_STARTED sets totpPending and clears a previous error", () => {
      const withError = adminSessionReducer(atTotpStep, { type: "TOTP_SUBMIT_FAILED", code: "invalid_credentials" });
      const started = adminSessionReducer(withError, { type: "TOTP_SUBMIT_STARTED" });
      expect(started.totpPending).toBe(true);
      expect(started.totpErrorCode).toBeNull();
    });

    it("TOTP_SUBMIT_SUCCEEDED authenticates and clears the pending token", () => {
      const state = adminSessionReducer(atTotpStep, { type: "TOTP_SUBMIT_SUCCEEDED", username: "inhaber", role: "owner" });
      expect(state.status).toBe("authenticated");
      expect(state.pendingToken).toBeNull();
      expect(state.loginStep).toBe("credentials");
      expect(state.username).toBe("inhaber");
    });

    it("TOTP_SUBMIT_FAILED records the code and stays on the totp step", () => {
      const state = adminSessionReducer(atTotpStep, { type: "TOTP_SUBMIT_FAILED", code: "invalid_credentials" });
      expect(state.loginStep).toBe("totp");
      expect(state.totpErrorCode).toBe("invalid_credentials");
    });

    it("TOTP_SUBMIT_FAILED with not_configured switches the whole app to notConfigured", () => {
      const state = adminSessionReducer(atTotpStep, { type: "TOTP_SUBMIT_FAILED", code: "not_configured" });
      expect(state.status).toBe("notConfigured");
    });

    it("BACK_TO_CREDENTIALS discards the pending token and returns to the first step", () => {
      const state = adminSessionReducer(atTotpStep, { type: "BACK_TO_CREDENTIALS" });
      expect(state.loginStep).toBe("credentials");
      expect(state.pendingToken).toBeNull();
    });
  });

  describe("session expiry and logout", () => {
    const authenticated = adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_AUTHENTICATED", username: "inhaber", role: "owner" });

    it("SESSION_EXPIRED moves an authenticated session to sessionExpired without touching username/role", () => {
      const state = adminSessionReducer(authenticated, { type: "SESSION_EXPIRED" });
      expect(state.status).toBe("sessionExpired");
      expect(state.username).toBe("inhaber");
      expect(state.role).toBe("owner");
    });

    it("SESSION_EXPIRED is a no-op when not authenticated (idempotent against duplicate 401s)", () => {
      const loggedOut = adminSessionReducer(createInitialAdminSessionState(), { type: "INIT_UNAUTHENTICATED" });
      expect(adminSessionReducer(loggedOut, { type: "SESSION_EXPIRED" })).toBe(loggedOut);

      const alreadyExpired = adminSessionReducer(authenticated, { type: "SESSION_EXPIRED" });
      expect(adminSessionReducer(alreadyExpired, { type: "SESSION_EXPIRED" })).toBe(alreadyExpired);
    });

    it("a fresh login from sessionExpired returns to authenticated (the overlay flow)", () => {
      const expired = adminSessionReducer(authenticated, { type: "SESSION_EXPIRED" });
      const credentialsOk = adminSessionReducer(expired, { type: "CREDENTIALS_SUBMIT_SUCCEEDED", pendingToken: "p-2" });
      const reAuthenticated = adminSessionReducer(credentialsOk, { type: "TOTP_SUBMIT_SUCCEEDED", username: "inhaber", role: "owner" });
      expect(reAuthenticated.status).toBe("authenticated");
    });

    it("LOGGED_OUT resets fully to the initial loggedOut state", () => {
      const state = adminSessionReducer(authenticated, { type: "LOGGED_OUT" });
      expect(state).toEqual({ ...createInitialAdminSessionState(), status: "loggedOut" });
    });
  });
});
