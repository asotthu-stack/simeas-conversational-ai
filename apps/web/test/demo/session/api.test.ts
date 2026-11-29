import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelOrder,
  endSession,
  fetchSessionMode,
  fetchTicketStatus,
  getSession,
  getShopState,
  modifyOrder,
  payOrder,
  redeemTicket,
  requestTicket,
  selectCustomer,
  startSession,
} from "../../../src/demo/session/api";
import { SessionAdapterError } from "../../../src/demo/session/types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("session adapter: api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetchSessionMode returns the parsed mode incl. maintenance/capacityAvailable (Auftrag E6-02 §1)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ mode: "test", ticketing: true, maintenance: false, capacityAvailable: true })));

    await expect(fetchSessionMode()).resolves.toEqual({ mode: "test", ticketing: true, maintenance: false, capacityAvailable: true });
  });

  it("startSession posts scenario and testCode and returns the started session", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        sessionId: "sess-1",
        sessionToken: "a".repeat(64),
        conversationToken: "conv-1",
        agentId: "agent_shop_test",
        budgetSeconds: 900,
        expiresAt: "2026-09-20T12:00:00.000Z",
      }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await startSession("shop", { testCode: "the-code" });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/start",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ scenario: "shop", testCode: "the-code", language: "de" }),
      }),
    );
    expect(result.sessionId).toBe("sess-1");
  });

  it("startSession posts scenario and ticketToken (Auftrag E6-01 §5, E6-02 §3)", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        sessionId: "sess-1",
        sessionToken: "a".repeat(64),
        conversationToken: "conv-1",
        agentId: "agent_shop_test",
        budgetSeconds: 780,
        expiresAt: "2026-09-20T12:00:00.000Z",
      }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);

    await startSession("shop", { ticketToken: "tt-1" });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/start",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ scenario: "shop", ticketToken: "tt-1", language: "de" }) }),
    );
  });

  it("startSession sends consentTextVersion for the given locale only when analysisConsent is true (Auftrag E10-01c Teil C2)", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        { sessionId: "sess-1", sessionToken: "a".repeat(64), conversationToken: "conv-1", agentId: "agent_shop_test", budgetSeconds: 900, expiresAt: "2026-09-20T12:00:00.000Z" },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await startSession("shop", { testCode: "the-code" }, true, "en");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/start",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ scenario: "shop", testCode: "the-code", analysisConsent: true, consentTextVersion: "v2-en", language: "en" }),
      }),
    );
  });

  it("startSession omits consentTextVersion when analysisConsent is false, even with locale en", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        { sessionId: "sess-1", sessionToken: "a".repeat(64), conversationToken: "conv-1", agentId: "agent_shop_test", budgetSeconds: 900, expiresAt: "2026-09-20T12:00:00.000Z" },
        201,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await startSession("shop", { testCode: "the-code" }, false, "en");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/start",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ scenario: "shop", testCode: "the-code", analysisConsent: false, language: "en" }) }),
    );
  });

  it("startSession rejects with the backend error code for an invalid test code (401)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "invalid_test_code", message: "Testcode ungültig." } }, 401)),
    );

    await expect(startSession("shop", { testCode: "wrong" })).rejects.toMatchObject({
      code: "invalid_test_code",
      status: 401,
    });
  });

  it("startSession rejects with session_active for a concurrent session (409)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "session_active", message: "Es läuft bereits eine Sitzung." } }, 409)),
    );

    const error = await startSession("shop", { testCode: "code" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SessionAdapterError);
    expect((error as SessionAdapterError).code).toBe("session_active");
  });

  it("startSession carries expiresAt from a session_active 409 (Auftrag E4-03 §3)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: "session_active", message: "Es läuft bereits eine Sitzung.", expiresAt: "2026-09-20T10:11:00.000Z" } },
          409,
        ),
      ),
    );

    const error = await startSession("shop", { testCode: "code" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SessionAdapterError);
    expect((error as SessionAdapterError).expiresAt).toBe("2026-09-20T10:11:00.000Z");
  });

  it("startSession rejects with ticket_pending in prod (503)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "ticket_pending", message: "Ticketvergabe folgt." } }, 503)),
    );

    await expect(startSession("shop", { testCode: "code" })).rejects.toMatchObject({ code: "ticket_pending", status: 503 });
  });

  it.each(["ticket_invalid", "ticket_expired", "ticket_exhausted", "maintenance", "capacity", "quota"] as const)(
    "startSession with ticketToken rejects with %s",
    async (code) => {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code, message: "Fehler." } }, code === "ticket_invalid" ? 401 : 410)));
      await expect(startSession("shop", { ticketToken: "tt-1" })).rejects.toMatchObject({ code });
    },
  );

  it("startSession maps a network failure to network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(startSession("shop", { testCode: "code" })).rejects.toMatchObject({ code: "network_error" });
  });

  it("startSession falls back to unknown when the error body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Bad Gateway", { status: 502 })));

    await expect(startSession("shop", { testCode: "code" })).rejects.toMatchObject({ code: "unknown", status: 502 });
  });

  it("requestTicket posts email+scenario+termsVersion and resolves the generic 202 notice regardless of internal state (Auftrag E6-01 §2, E10-01c Teil C2)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, message: "Falls die Adresse gültig ist ..." }, 202));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestTicket("visitor@example.org", true);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ticket/request",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ email: "visitor@example.org", scenario: "shop", acceptTerms: true, termsVersion: "v1", language: "de" }),
      }),
    );
    expect(result).toEqual({ ok: true, message: "Falls die Adresse gültig ist ..." });
  });

  it("requestTicket sends the English terms version for locale \"en\" (Auftrag E10-01c Teil C2)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, message: "..." }, 202));
    vi.stubGlobal("fetch", fetchMock);

    await requestTicket("visitor@example.org", true, "en");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ticket/request",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ email: "visitor@example.org", scenario: "shop", acceptTerms: true, termsVersion: "v1-en", language: "en" }),
      }),
    );
  });

  it.each(["bad_request", "maintenance", "capacity", "not_configured"] as const)("requestTicket rejects with %s", async (code) => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code, message: "Fehler." } }, code === "bad_request" ? 400 : 503)));
    await expect(requestTicket("visitor@example.org", true)).rejects.toMatchObject({ code });
  });

  it("redeemTicket posts email+code and returns ticketToken/budget/expiresAt (Auftrag E6-01 §4)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ticketToken: "tt-1", budgetRemainingSeconds: 900, expiresAt: "2026-09-21T10:00:00.000Z" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await redeemTicket("visitor@example.org", "ABCD2345");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ticket/redeem",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "visitor@example.org", code: "ABCD2345" }) }),
    );
    expect(result).toEqual({ ticketToken: "tt-1", budgetRemainingSeconds: 900, expiresAt: "2026-09-21T10:00:00.000Z" });
  });

  it.each([
    ["invalid_code", 401],
    ["ticket_expired", 410],
    ["too_many_attempts", 429],
  ] as const)("redeemTicket rejects with %s", async (code, status) => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code, message: "Fehler." } }, status)));
    await expect(redeemTicket("visitor@example.org", "WRONGCOD")).rejects.toMatchObject({ code, status });
  });

  it("fetchTicketStatus sends the bearer token and returns state/budget/expiresAt (Auftrag E6-02 §3)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ state: "issued", budgetRemainingSeconds: 780, expiresAt: "2026-09-21T10:00:00.000Z" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchTicketStatus("tt-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/ticket/status", expect.objectContaining({ headers: { authorization: "Bearer tt-1" } }));
    expect(result).toEqual({ state: "issued", budgetRemainingSeconds: 780, expiresAt: "2026-09-21T10:00:00.000Z" });
  });

  it("fetchTicketStatus rejects with ticket_invalid for an unknown token (401)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "ticket_invalid", message: "Ticket-Token ungültig." } }, 401)));
    await expect(fetchTicketStatus("not-a-real-token")).rejects.toMatchObject({ code: "ticket_invalid", status: 401 });
  });

  it("getSession returns the snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ id: "sess-1", scenario: "shop", state: "active", remainingSeconds: 800 })),
    );

    await expect(getSession("sess-1")).resolves.toMatchObject({ state: "active", remainingSeconds: 800 });
  });

  it("endSession sends the bearer token and does not throw on network failure", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(endSession("sess-1", "tok-abc")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/sess-1/end",
      expect.objectContaining({ method: "POST", headers: { authorization: "Bearer tok-abc" } }),
    );
  });

  it("selectCustomer posts customerId with the bearer token (Auftrag E5-02 §2)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await selectCustomer("sess-1", "tok-abc", "max-mustermann");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/session/sess-1/shop/customer",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: "Bearer tok-abc" }),
        body: JSON.stringify({ customerId: "max-mustermann" }),
      }),
    );
    expect(result.customer.name).toBe("Max Mustermann");
  });

  it("selectCustomer rejects with unknown_customer on 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "unknown_customer", message: "Unbekannter Kunde." } }, 404)));

    await expect(selectCustomer("sess-1", "tok-abc", "no-such-id")).rejects.toMatchObject({ code: "unknown_customer", status: 404 });
  });

  it("getShopState sends the bearer token and returns the snapshot (Auftrag E5-02: maßgebliche Quelle)", async () => {
    const snapshot = { catalog: [], customer: null, cart: { items: [], total_eur: 0, status: "open", version: 1 }, order: null };
    const fetchMock = vi.fn(async () => jsonResponse(snapshot));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getShopState("sess-1", "tok-abc")).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/shop/state", expect.objectContaining({ headers: { authorization: "Bearer tok-abc" } }));
  });

  it("payOrder posts orderId/version and rejects with no_pending_order on a repeated payment (409)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "no_pending_order", message: "Kein zahlungsbereiter Auftrag vorhanden." } }, 409)));

    await expect(payOrder("sess-1", "tok-abc", { orderId: "DEMO-1", version: 1 })).rejects.toMatchObject({ code: "no_pending_order", status: 409 });
  });

  it("payOrder rejects with payment_unavailable on a workflow outage (502)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "payment_unavailable", message: "Zahlungsworkflow derzeit nicht erreichbar." } }, 502)));

    await expect(payOrder("sess-1", "tok-abc", {})).rejects.toMatchObject({ code: "payment_unavailable", status: 502 });
  });

  it("modifyOrder posts without a body and returns the reopened cart", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, cart: { items: [], total_eur: 0, status: "reserved", version: 2 } }));
    vi.stubGlobal("fetch", fetchMock);

    await modifyOrder("sess-1", "tok-abc");

    expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/shop/order/modify", expect.objectContaining({ method: "POST" }));
  });

  it("cancelOrder rejects with not_cancellable once the order is no longer payment_pending (409)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { code: "not_cancellable", message: "Auftrag ist nicht mehr stornierbar." } }, 409)));

    await expect(cancelOrder("sess-1", "tok-abc")).rejects.toMatchObject({ code: "not_cancellable", status: 409 });
  });
});
