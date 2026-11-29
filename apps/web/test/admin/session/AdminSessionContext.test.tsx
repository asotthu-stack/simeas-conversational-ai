import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider, useAdminSession } from "../../../src/admin/session/AdminSessionContext";
import { AdminApiError } from "../../../src/admin/types";

const apiMocks = vi.hoisted(() => ({
  adminLogin: vi.fn(),
  adminLoginTotp: vi.fn(),
  adminLogout: vi.fn(),
  fetchAdminMe: vi.fn(),
}));

vi.mock("../../../src/admin/api", () => apiMocks);

function renderSession() {
  return renderHook(() => useAdminSession(), { wrapper: AdminSessionProvider });
}

describe("AdminSessionProvider", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("checks the session on mount and lands on loggedOut for an unauthenticated visitor", async () => {
    apiMocks.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    const { result } = renderSession();

    expect(result.current.state.status).toBe("checking");
    await waitFor(() => expect(result.current.state.status).toBe("loggedOut"));
  });

  it("lands on authenticated when /me already returns a valid session (e.g. page reload)", async () => {
    apiMocks.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    const { result } = renderSession();

    await waitFor(() => expect(result.current.state.status).toBe("authenticated"));
    expect(result.current.state.username).toBe("inhaber");
    expect(result.current.state.role).toBe("owner");
  });

  it("lands on notConfigured when /me reports 503 not_configured", async () => {
    apiMocks.fetchAdminMe.mockRejectedValue(new AdminApiError("not_configured", 503));
    const { result } = renderSession();

    await waitFor(() => expect(result.current.state.status).toBe("notConfigured"));
  });

  it("runs the full login flow: credentials -> totp -> authenticated", async () => {
    apiMocks.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    apiMocks.adminLogin.mockResolvedValue({ ok: true, pendingToken: "p-1", expiresAt: "2026-09-23T10:05:00.000Z" });
    apiMocks.adminLoginTotp.mockResolvedValue({ ok: true, username: "inhaber" });
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("loggedOut"));

    await act(() => result.current.submitCredentials("inhaber", "secret-pass"));
    expect(apiMocks.adminLogin).toHaveBeenCalledWith("inhaber", "secret-pass");
    expect(result.current.state.loginStep).toBe("totp");
    expect(result.current.state.pendingToken).toBe("p-1");

    await act(() => result.current.submitTotp({ code: "123456" }));
    expect(apiMocks.adminLoginTotp).toHaveBeenCalledWith("p-1", { code: "123456" });
    expect(result.current.state.status).toBe("authenticated");
    expect(result.current.state.username).toBe("inhaber");
    expect(result.current.state.role).toBe("owner");
  });

  it("records the generic invalid_credentials error without leaking which step failed", async () => {
    apiMocks.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    apiMocks.adminLogin.mockRejectedValue(new AdminApiError("invalid_credentials", 401));
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("loggedOut"));

    await act(() => result.current.submitCredentials("inhaber", "wrong"));
    expect(result.current.state.loginErrorCode).toBe("invalid_credentials");
    expect(result.current.state.loginStep).toBe("credentials");
  });

  it("submitTotp does nothing without a pending token (defensive, e.g. a stale overlay)", async () => {
    apiMocks.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("loggedOut"));

    await act(() => result.current.submitTotp({ code: "123456" }));
    expect(apiMocks.adminLoginTotp).not.toHaveBeenCalled();
  });

  it("reportUnauthorized moves an authenticated session to sessionExpired", async () => {
    apiMocks.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("authenticated"));

    act(() => result.current.reportUnauthorized());
    expect(result.current.state.status).toBe("sessionExpired");
  });

  it("re-authenticating from sessionExpired returns to authenticated (overlay flow)", async () => {
    apiMocks.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    apiMocks.adminLogin.mockResolvedValue({ ok: true, pendingToken: "p-2", expiresAt: "2026-09-23T10:05:00.000Z" });
    apiMocks.adminLoginTotp.mockResolvedValue({ ok: true, username: "inhaber" });
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("authenticated"));

    act(() => result.current.reportUnauthorized());
    expect(result.current.state.status).toBe("sessionExpired");

    await act(() => result.current.submitCredentials("inhaber", "secret-pass"));
    await act(() => result.current.submitTotp({ code: "654321" }));
    expect(result.current.state.status).toBe("authenticated");
  });

  it("logout calls the API best-effort and resets to loggedOut even on a network error", async () => {
    apiMocks.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    apiMocks.adminLogout.mockRejectedValue(new AdminApiError("network_error"));
    const { result } = renderSession();
    await waitFor(() => expect(result.current.state.status).toBe("authenticated"));

    await act(() => result.current.logout());
    expect(result.current.state.status).toBe("loggedOut");
  });
});
