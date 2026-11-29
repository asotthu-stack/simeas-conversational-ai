import type { RealSessionAction, RealSessionState } from "./types";

export function createInitialRealSessionState(): RealSessionState {
  return {
    modeInfo: null,
    modeLoadFailed: false,
    ticket: null,
    startStep: "loading",
    testCode: "",
    micError: null,
    privacyAccepted: false,
    analysisConsent: false,
    selectedCustomerId: null,
    customerSelectFailed: false,
    startErrorCode: null,
    startErrorExpiresAt: null,
    phase: "start",
    session: null,
    remainingSeconds: 0,
    connectionStatus: "disconnected",
    voiceState: "idle",
    micMuted: false,
    sseReconnecting: false,
    sseFatalError: false,
    reconnectState: "none",
    events: [],
    transcript: [],
    highlightedSkus: [],
    lastToolErrorMessage: null,
    toolStatusMessage: null,
    shopState: null,
    recommendations: [],
    lastComplaint: null,
    lastRestockNotification: null,
    cartAction: null,
    cancelConfirmPending: false,
    endConfirmPending: false,
    endReason: null,
    activeTab: "shop",
  };
}

function endedState(
  state: RealSessionState,
  reason: RealSessionState["endReason"],
  phase: "ended" | "afterCall" = "ended",
): RealSessionState {
  return {
    ...state,
    phase,
    voiceState: "ended",
    connectionStatus: "disconnected",
    endConfirmPending: false,
    cancelConfirmPending: false,
    endReason: reason,
    reconnectState: "none",
  };
}

/**
 * Auftrag E5-02b §1: Sprachverbindung endet, aber die Backend-Sitzung bleibt aktiv, solange laut
 * letztem `shopState` ein Auftrag `payment_pending` oder ein nicht leerer Warenkorb existiert.
 * `session.time_up`/Restzeit 0 umgeht das bewusst (§2: „wie bisher“ direkt nach `ended`).
 */
export function hasOpenOrderOrCart(shopState: RealSessionState["shopState"]): boolean {
  if (!shopState) return false;
  if (shopState.order?.status === "payment_pending") return true;
  return shopState.cart.items.length > 0;
}

/**
 * Auftrag E8-12 §4 (Muster K-05 Hotel, Auftrag E8-10 §8): eine eskalierte Reklamation hält die
 * Sitzung ebenso in `afterCall` wie ein offener Auftrag/Warenkorb - der Rückruf der Teamleitung
 * bleibt über die Warenkorb-Ansicht sichtbar, bis die Sitzung endgültig beendet wird.
 */
export function hasEscalatedComplaint(lastComplaint: RealSessionState["lastComplaint"]): boolean {
  return lastComplaint?.status === "escalated";
}

/** Fügt ein WorkflowEvent sequenznummer-sortiert ein und verwirft doppelte `eventId`s (Reconnect-Nachlader). */
function withEvent(events: RealSessionState["events"], event: RealSessionState["events"][number]): RealSessionState["events"] {
  if (events.some((existing) => existing.eventId === event.eventId)) {
    return events;
  }
  return [...events, event].sort((a, b) => a.sequence - b.sequence);
}

export function realSessionReducer(state: RealSessionState, action: RealSessionAction): RealSessionState {
  switch (action.type) {
    case "MODE_LOADED":
      // Auftrag E6-02 §2/§3: ein bereits auf /demo eingelöstes, noch gültiges Ticket überspringt
      // Testcode-/"nicht verfügbar"-Einstieg direkt zur Mikrofonprüfung ("wie bisher" ab dort).
      return {
        ...state,
        modeInfo: action.modeInfo,
        ticket: action.ticket,
        startStep: action.ticket ? "micCheck" : action.modeInfo.mode === "prod" ? "unavailable" : "testCode",
      };

    case "MODE_LOAD_FAILED":
      return { ...state, modeLoadFailed: true, startStep: "unavailable" };

    case "TICKET_INVALIDATED":
      return { ...state, ticket: null };

    case "RESTORE_NONE":
      return state;

    case "RESTORE_ACTIVE":
      return { ...state, phase: "interrupted", session: action.session, remainingSeconds: action.remainingSeconds };

    case "RESTORE_ENDED":
      return {
        ...state,
        phase: "ended",
        session: action.session,
        events: [...action.events].sort((a, b) => a.sequence - b.sequence),
        endReason: null,
      };

    case "SET_TEST_CODE":
      return { ...state, testCode: action.value };

    case "SUBMIT_TEST_CODE":
      if (state.testCode.trim().length === 0) return state;
      return { ...state, startStep: "micCheck" };

    case "MIC_CHECK_OK":
      return { ...state, micError: null, startStep: "privacy" };

    case "MIC_CHECK_FAILED":
      return { ...state, micError: action.reason };

    case "RETRY_MIC_CHECK":
      return { ...state, micError: null };

    case "ACCEPT_PRIVACY":
      return { ...state, privacyAccepted: true, startStep: "customer" };

    case "SET_ANALYSIS_CONSENT":
      return { ...state, analysisConsent: action.value };

    case "SELECT_CUSTOMER_OPTION":
      if (state.startStep !== "customer") return state;
      return { ...state, selectedCustomerId: action.customerId };

    case "CONFIRM_CUSTOMER_SELECTION":
      if (state.startStep !== "customer") return state;
      return { ...state, startStep: "ready" };

    case "START_REQUESTED":
      return {
        ...state,
        startStep: "connecting",
        startErrorCode: null,
        startErrorExpiresAt: null,
        voiceState: "connecting",
        connectionStatus: "connecting",
      };

    case "START_SUCCEEDED":
      return {
        ...state,
        phase: "active",
        session: action.session,
        remainingSeconds: action.session.budgetSeconds,
        shopState: action.shopState,
        customerSelectFailed: action.customerSelectFailed,
      };

    case "START_FAILED":
      return {
        ...state,
        startStep: "ready",
        startErrorCode: action.code,
        startErrorExpiresAt: action.expiresAt ?? null,
        voiceState: "idle",
        connectionStatus: "disconnected",
      };

    case "DISMISS_START_ERROR":
      return { ...state, startErrorCode: null, startErrorExpiresAt: null };

    case "SDK_CONNECTED":
      return { ...state, connectionStatus: "connected", voiceState: "listening" };

    case "SDK_ERROR":
      return { ...state, lastToolErrorMessage: action.message };

    // Auftrag E8-14 §2: Watchdog erkennt eine hängende Verbindung (Start-Zeitüberschreitung
    // ODER keine erste Agentenausgabe binnen 8s nach onConnect) und stößt den Neuaufbau an.
    case "RECONNECT_STARTED":
      if (state.phase !== "active") return state;
      return { ...state, reconnectState: "reconnecting", connectionStatus: "connecting", voiceState: "connecting" };

    case "RECONNECT_SUCCEEDED":
      if (state.phase !== "active") return state;
      return { ...state, reconnectState: "none" };

    case "RECONNECT_FAILED":
      if (state.phase !== "active") return state;
      return { ...state, reconnectState: "failed", connectionStatus: "disconnected", voiceState: "idle" };

    case "SDK_MODE_CHANGED":
      if (state.connectionStatus !== "connected") return state;
      return { ...state, voiceState: action.mode };

    case "SDK_MESSAGE":
      return {
        ...state,
        transcript: [...state.transcript, { id: `msg-${state.transcript.length}`, speaker: action.speaker, text: action.text }],
      };

    case "TOOL_RESULT_HIGHLIGHT":
      return { ...state, highlightedSkus: action.skus };

    case "TOOL_RECOMMENDATIONS":
      return { ...state, recommendations: action.recommendations };

    case "TOOL_STATUS_MESSAGE":
      return { ...state, toolStatusMessage: action.message };

    case "TOOL_COMPLAINT_RESULT":
      return { ...state, lastComplaint: action.result };

    case "TOOL_RESTOCK_RESULT":
      return { ...state, lastRestockNotification: action.result };

    case "WORKFLOW_EVENT":
      // Auftrag E5-02b §4: ein neuer Schritt macht die vorige Toolantwort-Statuszeile veraltet -
      // die generische SSE-Zeile (`realShop.status.lastEvent`) übernimmt wieder, bis die nächste
      // Toolantwort eintrifft.
      return { ...state, events: withEvent(state.events, action.event), toolStatusMessage: null };

    case "TOOL_FAILED":
      return { ...state, lastToolErrorMessage: action.message };

    case "SHOP_STATE_LOADED":
      return { ...state, shopState: action.shopState };

    case "CART_ACTION_STARTED":
      return { ...state, cartAction: { kind: action.kind, status: "pending" }, cancelConfirmPending: false };

    case "CART_ACTION_SETTLED":
      return { ...state, cartAction: null };

    case "CART_ACTION_FAILED":
      return { ...state, cartAction: { kind: action.kind, status: "error", errorCode: action.code } };

    case "REQUEST_CANCEL_ORDER":
      return { ...state, cancelConfirmPending: true };

    case "DISMISS_CANCEL_ORDER":
      return { ...state, cancelConfirmPending: false };

    case "TIME_TICK":
      // Auftrag E5-02b §1: Restzeit läuft in afterCall sichtbar weiter (Sitzung bleibt aktiv).
      if ((state.phase !== "active" && state.phase !== "afterCall") || state.remainingSeconds <= 0) return state;
      return { ...state, remainingSeconds: state.remainingSeconds - 1 };

    case "TIME_RESYNC":
      return { ...state, remainingSeconds: action.remainingSeconds };

    case "SSE_OPEN":
      return { ...state, sseReconnecting: false, sseFatalError: false };

    case "SSE_RECONNECTING":
      return { ...state, sseReconnecting: true };

    case "SSE_FATAL_ERROR":
      return { ...state, sseFatalError: true };

    case "REQUEST_END_CALL":
      return { ...state, endConfirmPending: true };

    case "CANCEL_END_CALL":
      return { ...state, endConfirmPending: false };

    case "CONFIRM_END_CALL": {
      if (state.phase !== "active") return state;
      // Auftrag E7-01 §3: ein Notstopp beendet immer vollständig, wie "timeUp". Auftrag E12-01 §3:
      // ein Fehlstart ebenso - eine Sitzung ohne jede Agentenausgabe hat ohnehin nie einen
      // Warenkorb/Auftrag erzeugt, aber das bleibt hier wie bei den anderen Zwangsenden explizit.
      const keepAlive =
        action.reason !== "timeUp" &&
        action.reason !== "operatorStopped" &&
        action.reason !== "startFailed" &&
        (hasOpenOrderOrCart(state.shopState) || hasEscalatedComplaint(state.lastComplaint));
      return endedState(state, action.reason, keepAlive ? "afterCall" : "ended");
    }

    case "END_INTERRUPTED_SESSION": {
      if (state.phase !== "interrupted") return state;
      const keepAlive =
        action.reason !== "timeUp" &&
        action.reason !== "operatorStopped" &&
        (hasOpenOrderOrCart(state.shopState) || hasEscalatedComplaint(state.lastComplaint));
      return endedState(state, action.reason, keepAlive ? "afterCall" : "ended");
    }

    case "END_AFTERCALL_SESSION":
      if (state.phase !== "afterCall") return state;
      return { ...state, phase: "ended" };

    case "SET_TAB":
      return { ...state, activeTab: action.tab };

    case "TOGGLE_MIC":
      return { ...state, micMuted: !state.micMuted };

    default:
      return state;
  }
}
