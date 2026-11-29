import { describe, expect, it } from "vitest";
import { createInitialRealSessionState, realSessionReducer } from "../../../src/demo/real/realSessionReducer";
import type { RealSessionAction, RealSessionState } from "../../../src/demo/real/types";

/** `SessionModeInfo` ist seit Auftrag E6-02 §1 um `maintenance`/`capacityAvailable` erweitert. */
function modeLoaded(mode: "test" | "prod", ticket: RealSessionState["ticket"] = null): RealSessionAction {
  return {
    type: "MODE_LOADED",
    modeInfo: {
      mode,
      ticketing: true,
      maintenance: false,
      maintenanceMessage: "",
      capacityAvailable: true,
      capacityUnavailableReason: null,
      scenarios: {
        shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
        support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      },
      qualityAnalysis: "off",
    },
    ticket,
  };
}

const session = {
  sessionId: "sess-1",
  sessionToken: "tok-1",
  conversationToken: "conv-1",
  agentId: "agent_shop_test",
  budgetSeconds: 900,
  expiresAt: "2026-09-20T12:00:00.000Z",
};

const shopState = {
  catalog: [{ sku: "luna-stuhl", name: "Luna Stuhl", category: "seating", price_eur: 229, physical: 24, reserved: 0, available: 24, restock_expected_at: null, restock_qty: null }],
  customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" },
  cart: { items: [], total_eur: 0, status: "open" as const, version: 1 },
  order: null,
};

function reduce(state: RealSessionState, ...actions: Parameters<typeof realSessionReducer>[1][]): RealSessionState {
  return actions.reduce(realSessionReducer, state);
}

function startSucceeded(overrides: Partial<{ shopState: typeof shopState | null; customerSelectFailed: boolean }> = {}) {
  return {
    type: "START_SUCCEEDED" as const,
    session,
    shopState: overrides.shopState ?? shopState,
    customerSelectFailed: overrides.customerSelectFailed ?? false,
  };
}

describe("realSessionReducer: start flow", () => {
  it("routes to testCode in test mode and unavailable in prod", () => {
    const testState = reduce(createInitialRealSessionState(), modeLoaded("test"));
    expect(testState.startStep).toBe("testCode");

    const prodState = reduce(createInitialRealSessionState(), modeLoaded("prod"));
    expect(prodState.startStep).toBe("unavailable");
  });

  it("skips testCode/unavailable and goes straight to micCheck when a valid ticket is already stored (Auftrag E6-02 §2/§3)", () => {
    const ticket = { ticketToken: "tt-1", expiresAt: "2026-09-22T10:00:00.000Z", budgetRemainingSeconds: 780 };
    const testState = reduce(createInitialRealSessionState(), modeLoaded("test", ticket));
    expect(testState.startStep).toBe("micCheck");
    expect(testState.ticket).toEqual(ticket);

    const prodState = reduce(createInitialRealSessionState(), modeLoaded("prod", ticket));
    expect(prodState.startStep).toBe("micCheck");
  });

  it("clears the ticket on TICKET_INVALIDATED (Auftrag E6-02 §3: terminal 401/410 on start)", () => {
    const ticket = { ticketToken: "tt-1", expiresAt: "2026-09-22T10:00:00.000Z", budgetRemainingSeconds: 780 };
    const state = reduce(createInitialRealSessionState(), modeLoaded("test", ticket), { type: "TICKET_INVALIDATED" });
    expect(state.ticket).toBeNull();
  });

  it("ignores an empty test code submission", () => {
    const state = reduce(
      createInitialRealSessionState(),
      modeLoaded("test"),
      { type: "SET_TEST_CODE", value: "   " },
      { type: "SUBMIT_TEST_CODE" },
    );
    expect(state.startStep).toBe("testCode");
  });

  it("walks testCode -> micCheck -> privacy -> customer -> ready (Auftrag E5-02 §2)", () => {
    const state = reduce(
      createInitialRealSessionState(),
      modeLoaded("test"),
      { type: "SET_TEST_CODE", value: "abc123" },
      { type: "SUBMIT_TEST_CODE" },
      { type: "MIC_CHECK_OK" },
      { type: "ACCEPT_PRIVACY" },
    );
    expect(state.startStep).toBe("customer");
    expect(state.privacyAccepted).toBe(true);

    const confirmed = reduce(state, { type: "CONFIRM_CUSTOMER_SELECTION" });
    expect(confirmed.startStep).toBe("ready");
  });

  it("records a mic check failure without advancing", () => {
    const state = reduce(
      createInitialRealSessionState(),
      { type: "SET_TEST_CODE", value: "abc123" },
      { type: "SUBMIT_TEST_CODE" },
      { type: "MIC_CHECK_FAILED", reason: "denied" },
    );
    expect(state.startStep).toBe("micCheck");
    expect(state.micError).toBe("denied");
  });

  it("goes ready -> connecting -> active on a successful start, carrying the shop snapshot", () => {
    const state = reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded());
    expect(state.phase).toBe("active");
    expect(state.session).toEqual(session);
    expect(state.remainingSeconds).toBe(900);
    expect(state.shopState).toEqual(shopState);
    expect(state.customerSelectFailed).toBe(false);
  });

  it("carries a customer selection failure without blocking the start", () => {
    const state = reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded({ customerSelectFailed: true }));
    expect(state.phase).toBe("active");
    expect(state.customerSelectFailed).toBe(true);
  });

  it("returns to ready with an error code on a failed start", () => {
    const state = reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, { type: "START_FAILED", code: "invalid_test_code" });
    expect(state.startStep).toBe("ready");
    expect(state.startErrorCode).toBe("invalid_test_code");
    expect(state.phase).toBe("start");
  });

  it("carries expiresAt for a session_active failure and clears it on dismiss (Auftrag E4-03 §3)", () => {
    const failed = reduce(
      createInitialRealSessionState(),
      { type: "START_REQUESTED" },
      { type: "START_FAILED", code: "session_active", expiresAt: "2026-09-20T10:11:00.000Z" },
    );
    expect(failed.startErrorCode).toBe("session_active");
    expect(failed.startErrorExpiresAt).toBe("2026-09-20T10:11:00.000Z");

    const dismissed = reduce(failed, { type: "DISMISS_START_ERROR" });
    expect(dismissed.startErrorExpiresAt).toBeNull();
  });
});

describe("realSessionReducer: customer selection (Auftrag E5-02 §2)", () => {
  function atCustomerStep(): RealSessionState {
    return reduce(
      createInitialRealSessionState(),
      modeLoaded("test"),
      { type: "SET_TEST_CODE", value: "abc123" },
      { type: "SUBMIT_TEST_CODE" },
      { type: "MIC_CHECK_OK" },
      { type: "ACCEPT_PRIVACY" },
    );
  }

  it("selects a customer id without leaving the customer step", () => {
    const state = reduce(atCustomerStep(), { type: "SELECT_CUSTOMER_OPTION", customerId: "max-mustermann" });
    expect(state.selectedCustomerId).toBe("max-mustermann");
    expect(state.startStep).toBe("customer");
  });

  it("selecting 'ohne Kundenkonto' clears the selection (null)", () => {
    const state = reduce(
      atCustomerStep(),
      { type: "SELECT_CUSTOMER_OPTION", customerId: "erika-beispiel" },
      { type: "SELECT_CUSTOMER_OPTION", customerId: null },
    );
    expect(state.selectedCustomerId).toBeNull();
  });

  it("ignores selection/confirmation outside the customer step", () => {
    const state = reduce(createInitialRealSessionState(), { type: "SELECT_CUSTOMER_OPTION", customerId: "max-mustermann" });
    expect(state.selectedCustomerId).toBeNull();
  });
});

describe("realSessionReducer: active call", () => {
  function activeState(): RealSessionState {
    return reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded());
  }

  it("tracks SDK connection and mode changes", () => {
    const state = reduce(activeState(), { type: "SDK_CONNECTED" }, { type: "SDK_MODE_CHANGED", mode: "speaking" });
    expect(state.connectionStatus).toBe("connected");
    expect(state.voiceState).toBe("speaking");
  });

  it("ignores a mode change before the SDK reports connected", () => {
    const state = reduce(activeState(), { type: "SDK_MODE_CHANGED", mode: "speaking" });
    expect(state.voiceState).toBe("connecting");
  });

  it("appends transcript lines in order", () => {
    const state = reduce(
      activeState(),
      { type: "SDK_MESSAGE", speaker: "agent", text: "Guten Tag" },
      { type: "SDK_MESSAGE", speaker: "visitor", text: "Haben Sie den Luna Stuhl vorrätig?" },
    );
    expect(state.transcript.map((line) => line.text)).toEqual(["Guten Tag", "Haben Sie den Luna Stuhl vorrätig?"]);
  });

  it("orders workflow events by sequence and de-duplicates by eventId, regardless of arrival order", () => {
    const state = reduce(
      activeState(),
      { type: "WORKFLOW_EVENT", event: { eventId: "e2", sessionId: "s", toolCallId: "t", executionId: "x", workflowVersion: "1", stepId: "stock_read", attempt: 1, sequence: 2, timestamp: "t", status: "requested", display: {} } },
      { type: "WORKFLOW_EVENT", event: { eventId: "e1", sessionId: "s", toolCallId: "t", executionId: "x", workflowVersion: "1", stepId: "request_check", attempt: 1, sequence: 1, timestamp: "t", status: "requested", display: {} } },
      { type: "WORKFLOW_EVENT", event: { eventId: "e1", sessionId: "s", toolCallId: "t", executionId: "x", workflowVersion: "1", stepId: "request_check", attempt: 1, sequence: 1, timestamp: "t", status: "requested", display: {} } },
    );
    expect(state.events.map((event) => event.eventId)).toEqual(["e1", "e2"]);
  });

  it("replaces the shop snapshot on SHOP_STATE_LOADED (Auftrag E5-02: Server-Snapshot ist maßgeblich)", () => {
    const nextSnapshot = { ...shopState, cart: { ...shopState.cart, status: "reserved" as const, version: 2 } };
    const state = reduce(activeState(), { type: "SHOP_STATE_LOADED", shopState: nextSnapshot });
    expect(state.shopState).toEqual(nextSnapshot);
  });

  it("replaces recommendations wholesale (empty list hides the slot again)", () => {
    const withRecs = reduce(activeState(), { type: "TOOL_RECOMMENDATIONS", recommendations: [{ sku: "bodengleiter-set", reason: "Passt zum Stuhl." }] });
    expect(withRecs.recommendations).toHaveLength(1);
    const cleared = reduce(withRecs, { type: "TOOL_RECOMMENDATIONS", recommendations: [] });
    expect(cleared.recommendations).toHaveLength(0);
  });

  it("counts down remaining seconds on TIME_TICK and stops at 0", () => {
    const ticking = reduce({ ...activeState(), remainingSeconds: 1 }, { type: "TIME_TICK" });
    expect(ticking.remainingSeconds).toBe(0);
    const stopped = reduce(ticking, { type: "TIME_TICK" });
    expect(stopped.remainingSeconds).toBe(0);
  });

  it("resyncs remaining seconds from the server", () => {
    const state = reduce(activeState(), { type: "TIME_RESYNC", remainingSeconds: 42 });
    expect(state.remainingSeconds).toBe(42);
  });

  it("ends the call with reason timeUp (Auftrag E5-02 §1: derselbe Beende-Pfad wie 'manual')", () => {
    const state = reduce(activeState(), { type: "CONFIRM_END_CALL", reason: "timeUp" });
    expect(state.phase).toBe("ended");
    expect(state.endReason).toBe("timeUp");
    expect(state.voiceState).toBe("ended");
  });

  it("ends the call with reason agent when the SDK reports the agent hung up", () => {
    const state = reduce(activeState(), { type: "CONFIRM_END_CALL", reason: "agent" });
    expect(state.endReason).toBe("agent");
  });

  it("requires confirmation before ending manually", () => {
    const requested = reduce(activeState(), { type: "REQUEST_END_CALL" });
    expect(requested.endConfirmPending).toBe(true);
    expect(requested.phase).toBe("active");

    const confirmed = reduce(requested, { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(confirmed.phase).toBe("ended");
    expect(confirmed.endReason).toBe("manual");
  });

  it("cancel keeps the call active", () => {
    const state = reduce(activeState(), { type: "REQUEST_END_CALL" }, { type: "CANCEL_END_CALL" });
    expect(state.endConfirmPending).toBe(false);
    expect(state.phase).toBe("active");
  });

  it("tracks SSE reconnect state and clears it on reopen", () => {
    const reconnecting = reduce(activeState(), { type: "SSE_RECONNECTING" });
    expect(reconnecting.sseReconnecting).toBe(true);
    const reopened = reduce(reconnecting, { type: "SSE_OPEN" });
    expect(reopened.sseReconnecting).toBe(false);
  });
});

describe("realSessionReducer: Warenkorb-/Auftragsaktionen (Auftrag E5-02 §4)", () => {
  function activeState(): RealSessionState {
    return reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded());
  }

  it("tracks a pending pay action and clears it on success", () => {
    const pending = reduce(activeState(), { type: "CART_ACTION_STARTED", kind: "pay" });
    expect(pending.cartAction).toEqual({ kind: "pay", status: "pending" });

    const settled = reduce(pending, { type: "CART_ACTION_SETTLED" });
    expect(settled.cartAction).toBeNull();
  });

  it("surfaces a 409 no_pending_order as an error state (Konzept §15.4: 'bereits bezahlt')", () => {
    const state = reduce(activeState(), { type: "CART_ACTION_STARTED", kind: "pay" }, { type: "CART_ACTION_FAILED", kind: "pay", code: "no_pending_order" });
    expect(state.cartAction).toEqual({ kind: "pay", status: "error", errorCode: "no_pending_order" });
  });

  it("requires confirmation before cancelling, and starting a new action clears a pending confirm", () => {
    const requested = reduce(activeState(), { type: "REQUEST_CANCEL_ORDER" });
    expect(requested.cancelConfirmPending).toBe(true);

    const dismissed = reduce(requested, { type: "DISMISS_CANCEL_ORDER" });
    expect(dismissed.cancelConfirmPending).toBe(false);

    const startedElsewhere = reduce(requested, { type: "CART_ACTION_STARTED", kind: "cancel" });
    expect(startedElsewhere.cancelConfirmPending).toBe(false);
  });
});

describe("realSessionReducer: afterCall (Auftrag E5-02b §1/§2)", () => {
  function activeState(): RealSessionState {
    return reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded());
  }

  const cartWithItems = { ...shopState.cart, items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 3, unit_price_eur: 229, line_total_eur: 687 }], total_eur: 687 };
  const paymentPendingOrder = { id: "DEMO-1", version: 1, status: "payment_pending" as const, items: [], total_eur: 687, paid_at: null };

  it("ends into afterCall when the cart is non-empty, instead of ended (Auftrag E5-02b §1)", () => {
    const withCart = { ...activeState(), shopState: { ...shopState, cart: cartWithItems } };
    const state = reduce(withCart, { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(state.phase).toBe("afterCall");
    expect(state.endReason).toBe("manual");
    expect(state.voiceState).toBe("ended");
  });

  it("ends into afterCall when the order is payment_pending, even with an empty cart", () => {
    const withOrder = { ...activeState(), shopState: { ...shopState, order: paymentPendingOrder } };
    const state = reduce(withOrder, { type: "CONFIRM_END_CALL", reason: "agent" });
    expect(state.phase).toBe("afterCall");
    expect(state.endReason).toBe("agent");
  });

  it("ends straight to ended without an open order/cart (Auftrag E5-02b §3: Verhalten wie bisher)", () => {
    const state = reduce(activeState(), { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(state.phase).toBe("ended");
  });

  it("timeUp forces ended even with an open order (Auftrag E5-02b §2: umgeht afterCall bewusst)", () => {
    const withCart = { ...activeState(), shopState: { ...shopState, cart: cartWithItems } };
    const state = reduce(withCart, { type: "CONFIRM_END_CALL", reason: "timeUp" });
    expect(state.phase).toBe("ended");
    expect(state.endReason).toBe("timeUp");
  });

  it("operatorStopped (Notstopp, Auftrag E7-01 §3) forces ended even with an open order", () => {
    const withCart = { ...activeState(), shopState: { ...shopState, cart: cartWithItems } };
    const state = reduce(withCart, { type: "CONFIRM_END_CALL", reason: "operatorStopped" });
    expect(state.phase).toBe("ended");
    expect(state.endReason).toBe("operatorStopped");
    expect(state.voiceState).toBe("ended");
  });

  it("END_INTERRUPTED_SESSION respects the same open-order rule", () => {
    const restored = reduce(createInitialRealSessionState(), { type: "RESTORE_ACTIVE", session, remainingSeconds: 500 });
    const withCart = { ...restored, shopState: { ...shopState, cart: cartWithItems } };
    const state = reduce(withCart, { type: "END_INTERRUPTED_SESSION", reason: "manual" });
    expect(state.phase).toBe("afterCall");
  });

  it("ends into afterCall on an escalated complaint, even with an empty cart and no order (Auftrag E8-12 §4, Muster K-05 Hotel)", () => {
    const withEscalatedComplaint = {
      ...activeState(),
      lastComplaint: { complaintRef: "RK-A1B2C", category: "defekt", customerWish: "ersatz", priority: "high" as const, status: "escalated" as const, callbackPromise: "Rückruf durch die Teamleitung bis Montag, 12:00 Uhr" },
    };
    const state = reduce(withEscalatedComplaint, { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(state.phase).toBe("afterCall");
  });

  it("a non-escalated (open) complaint does not by itself keep the session alive", () => {
    const withOpenComplaint = {
      ...activeState(),
      lastComplaint: { complaintRef: "RK-A1B2C", category: "sonstiges", customerWish: "offen", priority: "normal" as const, status: "open" as const, callbackPromise: null },
    };
    const state = reduce(withOpenComplaint, { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(state.phase).toBe("ended");
  });

  it("timeUp forces ended even with an escalated complaint", () => {
    const withEscalatedComplaint = {
      ...activeState(),
      lastComplaint: { complaintRef: "RK-A1B2C", category: "defekt", customerWish: "ersatz", priority: "high" as const, status: "escalated" as const, callbackPromise: "Rückruf durch die Teamleitung bis Montag, 12:00 Uhr" },
    };
    const state = reduce(withEscalatedComplaint, { type: "CONFIRM_END_CALL", reason: "timeUp" });
    expect(state.phase).toBe("ended");
  });

  it("restzeit läuft in afterCall sichtbar weiter (TIME_TICK zählt auch dort herunter)", () => {
    const withCart = { ...activeState(), shopState: { ...shopState, cart: cartWithItems }, remainingSeconds: 5 };
    const afterCall = reduce(withCart, { type: "CONFIRM_END_CALL", reason: "manual" });
    expect(afterCall.phase).toBe("afterCall");
    const ticked = reduce(afterCall, { type: "TIME_TICK" });
    expect(ticked.remainingSeconds).toBe(4);
  });

  it("END_AFTERCALL_SESSION (Demo-Zahlung bestätigt / Sitzung beenden) wechselt nach ended", () => {
    const withCart = { ...activeState(), shopState: { ...shopState, cart: cartWithItems } };
    const afterCall = reduce(withCart, { type: "CONFIRM_END_CALL", reason: "manual" });
    const ended = reduce(afterCall, { type: "END_AFTERCALL_SESSION" });
    expect(ended.phase).toBe("ended");
    // Ursprüngliche Endursache der Sprachverbindung bleibt für die Ergebnisübersicht erhalten.
    expect(ended.endReason).toBe("manual");
  });

  it("ignoriert END_AFTERCALL_SESSION außerhalb von afterCall", () => {
    const state = reduce(activeState(), { type: "END_AFTERCALL_SESSION" });
    expect(state.phase).toBe("active");
  });
});

describe("realSessionReducer: Toolantwort-Statuszeile (Auftrag E5-02b §4)", () => {
  function activeState(): RealSessionState {
    return reduce(createInitialRealSessionState(), { type: "START_REQUESTED" }, startSucceeded());
  }

  it("setzt die Statuszeile aus einer Toolantwort", () => {
    const state = reduce(activeState(), { type: "TOOL_STATUS_MESSAGE", message: "Position hinzugefügt: 3× Luna Stuhl" });
    expect(state.toolStatusMessage).toBe("Position hinzugefügt: 3× Luna Stuhl");
  });

  it("löscht die Toolantwort-Statuszeile beim nächsten Ereignis wieder", () => {
    const withMessage = reduce(activeState(), { type: "TOOL_STATUS_MESSAGE", message: "Auftrag DEMO-1 angelegt" });
    const state = reduce(withMessage, {
      type: "WORKFLOW_EVENT",
      event: { eventId: "e1", sessionId: "s", toolCallId: "t", executionId: "x", workflowVersion: "1", stepId: "request_check", attempt: 1, sequence: 1, timestamp: "t", status: "requested", display: {} },
    });
    expect(state.toolStatusMessage).toBeNull();
  });
});

describe("realSessionReducer: interrupted / restored session", () => {
  it("restores an active session into the interrupted phase", () => {
    const state = reduce(createInitialRealSessionState(), { type: "RESTORE_ACTIVE", session, remainingSeconds: 500 });
    expect(state.phase).toBe("interrupted");
    expect(state.remainingSeconds).toBe(500);
  });

  it("ends an interrupted session on request, without requiring confirmation", () => {
    const state = reduce(
      createInitialRealSessionState(),
      { type: "RESTORE_ACTIVE", session, remainingSeconds: 500 },
      { type: "END_INTERRUPTED_SESSION", reason: "manual" },
    );
    expect(state.phase).toBe("ended");
    expect(state.endReason).toBe("manual");
  });

  it("ends an interrupted session with reason timeUp if the server budget runs out while reconnecting", () => {
    const state = reduce(
      createInitialRealSessionState(),
      { type: "RESTORE_ACTIVE", session, remainingSeconds: 500 },
      { type: "END_INTERRUPTED_SESSION", reason: "timeUp" },
    );
    expect(state.endReason).toBe("timeUp");
  });

  it("restores an ended session directly with its replayed events", () => {
    const events = [
      { eventId: "e1", sessionId: "s", toolCallId: "t", executionId: "x", workflowVersion: "1", stepId: "request_check", attempt: 1, sequence: 1, timestamp: "t", status: "succeeded" as const, display: {} },
    ];
    const state = reduce(createInitialRealSessionState(), { type: "RESTORE_ENDED", session, events });
    expect(state.phase).toBe("ended");
    expect(state.events).toHaveLength(1);
    // Auftrag E5-02 §7: GET .../shop/state verlangt eine aktive Sitzung (Konzept §15.4) und wird
    // für diesen Pfad bewusst nicht abgerufen - die Ergebnisübersicht zeigt dafür einen ehrlichen
    // "nicht mehr abrufbar"-Hinweis statt eines erfundenen oder fälschlich leeren Auftrags.
    expect(state.shopState).toBeNull();
  });
});
