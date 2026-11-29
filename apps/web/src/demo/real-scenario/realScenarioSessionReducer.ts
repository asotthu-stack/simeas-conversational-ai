import { buildDevScenarioStatePatch, type ScenarioDevRole } from "./devStates";
import type { GenericScenarioId, RealScenarioSessionAction, RealScenarioSessionState } from "./types";

export function createInitialRealScenarioSessionState(scenario: GenericScenarioId, initialTab: string): RealScenarioSessionState {
  return {
    scenario,
    modeInfo: null,
    modeLoadFailed: false,
    ticket: null,
    startStep: "loading",
    testCode: "",
    micError: null,
    privacyAccepted: false,
    analysisConsent: false,
    roles: null,
    rolesLoadFailed: false,
    selectedRoleId: null,
    demoIdentity: null,
    hideHintFromAgent: false,
    startErrorCode: null,
    startErrorExpiresAt: null,
    phase: "start",
    session: null,
    role: null,
    roleLocked: false,
    remainingSeconds: 0,
    connectionStatus: "disconnected",
    voiceState: "idle",
    micMuted: false,
    sseReconnecting: false,
    sseFatalError: false,
    reconnectState: "none",
    events: [],
    transcript: [],
    lastToolErrorMessage: null,
    toolStatusMessage: null,
    endConfirmPending: false,
    endReason: null,
    activeTab: initialTab,
    observations: { interruptions: 0, pausesWaited: 0 },
    scenarioData: null,
  };
}

function endedState(state: RealScenarioSessionState, reason: RealScenarioSessionState["endReason"], phase: "ended" | "afterCall" = "ended"): RealScenarioSessionState {
  return {
    ...state,
    phase,
    voiceState: "ended",
    connectionStatus: "disconnected",
    endConfirmPending: false,
    endReason: reason,
    reconnectState: "none",
  };
}

/** Fügt ein WorkflowEvent sequenznummer-sortiert ein und verwirft doppelte `eventId`s (Reconnect-Nachlader), wie `demo/real/realSessionReducer.ts`. */
function withEvent(events: RealScenarioSessionState["events"], event: RealScenarioSessionState["events"][number]): RealScenarioSessionState["events"] {
  if (events.some((existing) => existing.eventId === event.eventId)) {
    return events;
  }
  return [...events, event].sort((a, b) => a.sequence - b.sequence);
}

/** Szenarien, deren Startkarte freiwillig ist (Auftrag E15-04a). */
export const ROLE_OPTIONAL_SCENARIOS: ReadonlySet<string> = new Set(["emotive"]);

/** Neutrale Durchführung des Patientenservice (Auftrag E15-04a): wird gesendet, wenn keine Startkarte gewählt wurde. */
export const EMOTIVE_NEUTRAL_ROLE_ID = "EM-R04";

export function realScenarioSessionReducer(state: RealScenarioSessionState, action: RealScenarioSessionAction): RealScenarioSessionState {
  switch (action.type) {
    case "MODE_LOADED": {
      // Auftrag E8-01 §1/E8-02 §1/E10-02a: ein für dieses Szenario/diese Sprache nicht
      // freigeschaltetes oder ohne passenden Agent konfiguriertes Szenario zeigt "nicht
      // verfügbar", unabhängig vom Ticket/Testcode-Weg - dieselbe Prüfung, die auch die
      // Startkarten auf `/demo`/`/en/demo` treffen (defensiv, falls direkt verlinkt).
      const status = action.modeInfo.scenarios[state.scenario];
      const scenarioOk = Boolean(status?.languages[action.locale]);
      const startStep = !scenarioOk ? "unavailable" : action.ticket ? "micCheck" : action.modeInfo.mode === "prod" ? "unavailable" : "testCode";
      return { ...state, modeInfo: action.modeInfo, ticket: action.ticket, startStep };
    }

    case "MODE_LOAD_FAILED":
      return { ...state, modeLoadFailed: true, startStep: "unavailable" };

    case "TICKET_INVALIDATED":
      return { ...state, ticket: null };

    case "RESTORE_NONE":
      return state;

    case "RESTORE_ACTIVE":
      return { ...state, phase: "interrupted", session: action.session, remainingSeconds: action.remainingSeconds, role: action.role, roleLocked: action.roleLocked };

    case "RESTORE_ENDED":
      return { ...state, phase: "ended", session: action.session, events: [...action.events].sort((a, b) => a.sequence - b.sequence), endReason: null };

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
      return { ...state, privacyAccepted: true, startStep: "role" };

    case "SET_ANALYSIS_CONSENT":
      return { ...state, analysisConsent: action.value };

    case "ROLES_LOADED":
      return { ...state, roles: action.roles, demoIdentity: action.demoIdentity ?? null, rolesLoadFailed: false };

    case "ROLES_LOAD_FAILED":
      return { ...state, rolesLoadFailed: true };

    case "SELECT_ROLE_OPTION":
      if (state.startStep !== "role") return state;
      return { ...state, selectedRoleId: action.roleId };

    case "SET_HIDE_HINT_FROM_AGENT":
      return { ...state, hideHintFromAgent: action.value };

    case "CONFIRM_ROLE_SELECTION":
      // Auftrag E15-04a: beim Patientenservice ist die Startkarte freiwillig (ohne Wahl = neutrale Durchführung).
      if (state.startStep !== "role" || (!state.selectedRoleId && !ROLE_OPTIONAL_SCENARIOS.has(state.scenario))) return state;
      return { ...state, startStep: "ready" };

    case "START_REQUESTED":
      return { ...state, startStep: "connecting", startErrorCode: null, startErrorExpiresAt: null, voiceState: "connecting", connectionStatus: "connecting" };

    case "START_SUCCEEDED":
      return { ...state, phase: "active", session: action.session, remainingSeconds: action.session.budgetSeconds, role: action.role, roleLocked: false };

    case "START_FAILED":
      return { ...state, startStep: "ready", startErrorCode: action.code, startErrorExpiresAt: action.expiresAt ?? null, voiceState: "idle", connectionStatus: "disconnected" };

    case "DISMISS_START_ERROR":
      return { ...state, startErrorCode: null, startErrorExpiresAt: null };

    case "SDK_CONNECTED":
      return { ...state, connectionStatus: "connected", voiceState: "listening" };

    case "SDK_ERROR":
      return { ...state, lastToolErrorMessage: action.message };

    // Auftrag E8-14 §2: wie `demo/real/realSessionReducer.ts`.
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
      return { ...state, transcript: [...state.transcript, { id: `msg-${state.transcript.length}`, speaker: action.speaker, text: action.text }] };

    case "TOOL_STATUS_MESSAGE":
      return { ...state, toolStatusMessage: action.message };

    case "WORKFLOW_EVENT":
      return { ...state, events: withEvent(state.events, action.event), toolStatusMessage: null };

    case "TOOL_FAILED":
      return { ...state, lastToolErrorMessage: action.message };

    case "TIME_TICK":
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
      return endedState(state, action.reason, action.keepAlive ? "afterCall" : "ended");
    }

    case "END_INTERRUPTED_SESSION": {
      if (state.phase !== "interrupted") return state;
      return endedState(state, action.reason, action.keepAlive ? "afterCall" : "ended");
    }

    case "END_AFTERCALL_SESSION":
      if (state.phase !== "afterCall") return state;
      return { ...state, phase: "ended" };

    case "OBSERVE_INTERRUPTION":
      return { ...state, observations: { ...state.observations, interruptions: state.observations.interruptions + 1 } };

    case "OBSERVE_PAUSE_WAITED":
      return { ...state, observations: { ...state.observations, pausesWaited: state.observations.pausesWaited + 1 } };

    case "SET_TAB":
      return { ...state, activeTab: action.tab };

    case "TOGGLE_MIC":
      return { ...state, micMuted: !state.micMuted };

    case "APPLY_DEV_STATE":
      return { ...state, ...buildDevScenarioStatePatch(state.scenario, action.state, action.devRole as ScenarioDevRole | undefined) };

    case "SCENARIO_DATA":
      return { ...state, scenarioData: action.data };

    default:
      return state;
  }
}
