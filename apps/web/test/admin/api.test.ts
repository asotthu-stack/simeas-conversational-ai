import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adminLogin,
  adminLoginTotp,
  adminLogout,
  blockTicket,
  createTicketException,
  extendTicket,
  fetchAdminAudit,
  fetchAdminMe,
  fetchAdminOverview,
  fetchAdminSessionDetail,
  fetchAdminSessions,
  fetchAdminSettings,
  fetchAdminTicketDetail,
  fetchAdminTickets,
  patchAdminSetting,
  postEmergencyStop,
  postEmergencyStopRelease,
  resendTicket,
  setDisposableOverride,
  unblockTicket,
} from "../../src/admin/api";
import { AdminApiError } from "../../src/admin/types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  }
}

describe("admin adapter: api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearCookies();
  });

  it("adminLogin posts credentials without a CSRF header (no cookie exists yet)", async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => jsonResponse({ ok: true, pendingToken: "p-1", expiresAt: "2026-09-23T10:05:00.000Z" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await adminLogin("inhaber", "secret-pass");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/login",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ username: "inhaber", password: "secret-pass" }) }),
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["x-simeas-csrf"]).toBeUndefined();
    expect(result.pendingToken).toBe("p-1");
  });

  it("adminLogin rejects with invalid_credentials on 401 (no user-existence hint)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "invalid_credentials", message: "..." } }, 401)));
    await expect(adminLogin("inhaber", "wrong")).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  });

  it("adminLogin rejects with not_configured on 503", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "not_configured", message: "..." } }, 503)));
    await expect(adminLogin("inhaber", "secret")).rejects.toMatchObject({ code: "not_configured", status: 503 });
  });

  it("adminLogin rejects with forbidden on a foreign origin (403)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "forbidden", message: "..." } }, 403)));
    await expect(adminLogin("inhaber", "secret")).rejects.toMatchObject({ code: "forbidden", status: 403 });
  });

  it("adminLoginTotp posts a code and returns the username", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, username: "inhaber" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await adminLoginTotp("p-1", { code: "123456" });

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/login/totp", expect.objectContaining({ body: JSON.stringify({ pendingToken: "p-1", code: "123456" }) }));
    expect(result.username).toBe("inhaber");
  });

  it("adminLoginTotp posts a recovery code", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, username: "inhaber" }));
    vi.stubGlobal("fetch", fetchMock);

    await adminLoginTotp("p-1", { recoveryCode: "abcd-efgh" });

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/login/totp", expect.objectContaining({ body: JSON.stringify({ pendingToken: "p-1", recoveryCode: "abcd-efgh" }) }));
  });

  it("adminLogout and fetchAdminMe attach the CSRF header only for the mutating call", async () => {
    document.cookie = "simeas_admin_csrf=csrf-value; path=/";
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
      if (input === "/api/admin/me") return jsonResponse({ username: "inhaber", role: "owner" });
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchAdminMe();
    const [, meInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((meInit.headers as Record<string, string> | undefined)?.["x-simeas-csrf"]).toBeUndefined();

    await adminLogout();
    const [, logoutInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect((logoutInit.headers as Record<string, string>)["x-simeas-csrf"]).toBe("csrf-value");
  });

  it("fetchAdminMe rejects with unauthorized when no session exists (session-expired signal)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "unauthorized", message: "..." } }, 401)));
    const error = await fetchAdminMe().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AdminApiError);
    expect((error as AdminApiError).code).toBe("unauthorized");
  });

  it("fetchAdminOverview returns the parsed overview", async () => {
    const overview = {
      demoState: "normal",
      emergency: null,
      scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false },
      activeSessions: 0,
      ticketsToday: { requested: 0, issued: 0, redeemed: 0, mailFailed: 0, dayRange: { start: "a", end: "b" } },
      minutes: { today: 0, month: 0, limitPerDay: 1000, limitPerMonth: 20000 },
      errorsLast24h: { toolCallsFailed: 0, mailFailed: 0, total: 0, source: "x" },
      costEstimate: { note: "n", creditsToday: 0, creditsMonth: 0, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
      credits: { status: "ok", usedCredits: 0, totalCredits: 0, remainingCredits: 0, percentRemaining: null, tier: null, nextResetAt: null, fetchedAt: "a", warnPercent: 20, blockRemaining: 6500 },
    };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(overview)));
    await expect(fetchAdminOverview()).resolves.toEqual(overview);
  });

  it("postEmergencyStop/postEmergencyStopRelease send the reason with the CSRF header", async () => {
    document.cookie = "simeas_admin_csrf=csrf-value; path=/";
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, terminatedSessions: 2, alreadyActive: false }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await postEmergencyStop("Sicherheitsvorfall gemeldet");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/emergency-stop",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "Sicherheitsvorfall gemeldet" }), headers: expect.objectContaining({ "x-simeas-csrf": "csrf-value" }) }),
    );
    expect(result).toEqual({ ok: true, terminatedSessions: 2, alreadyActive: false });
  });

  it("postEmergencyStopRelease returns wasActive", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true, wasActive: true })));
    await expect(postEmergencyStopRelease("Ende der Störung")).resolves.toEqual({ ok: true, wasActive: true });
  });

  it("fetchAdminSettings returns the settings list", async () => {
    const settings = [{ key: "MAINTENANCE_MODE", value: false, default: false, source: "env", bounds: "true/false" }];
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ settings })));
    await expect(fetchAdminSettings()).resolves.toEqual({ settings });
  });

  it("patchAdminSetting rejects with unknown_key for an undocumented key (400)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "unknown_key", message: "..." } }, 400)));
    await expect(patchAdminSetting("NOT_A_KEY", 1, "gültige Begründung")).rejects.toMatchObject({ code: "unknown_key", status: 400 });
  });

  it("patchAdminSetting rejects with invalid_value when a bound is violated (400)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "invalid_value", message: "..." } }, 400)));
    await expect(patchAdminSetting("TICKET_BUDGET_SECONDS", 5, "gültige Begründung")).rejects.toMatchObject({ code: "invalid_value", status: 400 });
  });

  it("patchAdminSetting posts key/value/reason and returns old/new value", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, key: "MAINTENANCE_MESSAGE", oldValue: "", newValue: "Wartung" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await patchAdminSetting("MAINTENANCE_MESSAGE", "Wartung", "geplante Wartung heute Nacht");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/settings",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ key: "MAINTENANCE_MESSAGE", value: "Wartung", reason: "geplante Wartung heute Nacht" }) }),
    );
    expect(result.newValue).toBe("Wartung");
  });

  it("fetchAdminAudit builds the query string from limit/cursor", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ entries: [], nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAdminAudit({ limit: 20, cursor: "2026-09-23T09:00:00.000Z" });

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/audit?limit=20&cursor=2026-09-23T09%3A00%3A00.000Z", expect.anything());
  });

  it("fetchAdminAudit omits the query string entirely when no params are given", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ entries: [], nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAdminAudit();

    expect(fetchMock).toHaveBeenCalledWith("/api/admin/audit", expect.anything());
  });

  it("fetchAdminSessions/fetchAdminSessionDetail return list and detail shapes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ items: [], nextCursor: null })));
    await expect(fetchAdminSessions({ state: "active" })).resolves.toEqual({ items: [], nextCursor: null });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "not_found", message: "..." } }, 404)));
    await expect(fetchAdminSessionDetail("missing")).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("fetchAdminTickets/fetchAdminTicketDetail return list and detail shapes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ items: [], nextCursor: null })));
    await expect(fetchAdminTickets({ q: "visitor@example.org" })).resolves.toEqual({ items: [], nextCursor: null });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "not_found", message: "..." } }, 404)));
    await expect(fetchAdminTicketDetail("missing")).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it.each([
    ["block" as const, blockTicket, "already_blocked", 409],
    ["unblock" as const, unblockTicket, "not_blocked", 409],
    ["resend" as const, resendTicket, "ticket_exhausted", 409],
  ])("%s posts the reason and maps the documented conflict code", async (action, fn, code, status) => {
    const fetchMock = vi.fn(async (input: string) => {
      expect(input).toBe(`/api/admin/tickets/ticket-1/${action}`);
      return jsonResponse({ error: { code, message: "..." } }, status);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fn("ticket-1", "Kunde per E-Mail bestätigt")).rejects.toMatchObject({ code, status });
    expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: JSON.stringify({ reason: "Kunde per E-Mail bestätigt" }) }));
  });

  it("extendTicket rejects with already_extended (409) and resolves with the new expiresAt on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "already_extended", message: "..." } }, 409)));
    await expect(extendTicket("ticket-1", "Kulanz")).rejects.toMatchObject({ code: "already_extended", status: 409 });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true, expiresAt: "2026-09-25T08:00:00.000Z" })));
    await expect(extendTicket("ticket-1", "Kulanz")).resolves.toEqual({ ok: true, expiresAt: "2026-09-25T08:00:00.000Z" });
  });

  it("createTicketException/setDisposableOverride post the body and reject bad_request (400)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true }, 201)));
    await expect(createTicketException({ email: "visitor@example.org", date: "2026-09-23", extraTickets: 1, reason: "Kulanz nach Rücksprache" })).resolves.toEqual({ ok: true });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "bad_request", message: "..." } }, 400)));
    await expect(setDisposableOverride({ domain: "mailinator.com", allow: true, reason: "Fehlklassifikation korrigiert" })).rejects.toMatchObject({ code: "bad_request", status: 400 });
  });

  it("maps a network failure to network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(fetchAdminOverview()).rejects.toMatchObject({ code: "network_error" });
  });

  it("falls back to unknown when the error body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Bad Gateway", { status: 502 })));
    await expect(fetchAdminOverview()).rejects.toMatchObject({ code: "unknown", status: 502 });
  });
});
