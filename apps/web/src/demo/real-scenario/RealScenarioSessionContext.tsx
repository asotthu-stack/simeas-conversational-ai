import type { WorkflowEvent } from "@simeas/shared";
import { useConversation } from "@elevenlabs/react";
import { createContext, useContext, useEffect, useMemo, useReducer, useRef } from "react";
import type { PropsWithChildren } from "react";
import { useLocale } from "../../i18n/LocaleContext";
import * as sessionApi from "../session/api";
import { createPauseObserver } from "./emotive/observations";
import { createClientEventReporter, type ClientEventReporter } from "../session/clientEvents";
import { subscribeToSessionEvents, type SessionEventSubscription } from "../session/events";
import { isTicketUsable, readStoredTicket, writeStoredTicket } from "../session/ticketStorage";
import { SessionAdapterError } from "../session/types";
import { createInitialRealScenarioSessionState, EMOTIVE_NEUTRAL_ROLE_ID, realScenarioSessionReducer } from "./realScenarioSessionReducer";
import type { ScenarioDevRole } from "./devStates";
import { DEV_SCENARIO_STATES } from "./types";
import type { CallEndReason, DevScenarioState, GenericScenarioId, MicCheckError, RealScenarioSessionState, ScenarioDefinition, SessionRef } from "./types";
import { TICKET_TERMINAL_ERROR_CODES } from "./types";

const RESYNC_INTERVAL_MS = 15_000;
/** Wie `scheduleShopStateRefresh` beim Shop (Auftrag E5-02): höchstens 1 Abruf/s, mehrere Auslöser innerhalb derselben Sekunde werden gebündelt. */
const SCENARIO_DATA_MIN_INTERVAL_MS = 1_000;
/** Wie `demo/real/RealSessionContext.tsx` (Auftrag E8-14 §2). */
const CONNECT_WATCHDOG_MS = 10_000;
const AGENT_WATCHDOG_MS = 8_000;

interface StoredSessionRef {
  sessionId: string;
  sessionToken: string;
}

function storageKey(scenario: GenericScenarioId): string {
  return `simeas.demo.scenario.session.${scenario}`;
}

function readStoredSession(scenario: GenericScenarioId): StoredSessionRef | null {
  try {
    const raw = sessionStorage.getItem(storageKey(scenario));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const candidate = parsed as Partial<StoredSessionRef> | null;
    if (typeof candidate?.sessionId === "string" && typeof candidate?.sessionToken === "string") {
      return { sessionId: candidate.sessionId, sessionToken: candidate.sessionToken };
    }
  } catch {
    // Ungültiger/gelöschter Inhalt - wie "kein gespeicherter Bezug" behandeln.
  }
  return null;
}

function writeStoredSession(scenario: GenericScenarioId, ref: StoredSessionRef | null): void {
  if (ref) {
    sessionStorage.setItem(storageKey(scenario), JSON.stringify(ref));
  } else {
    sessionStorage.removeItem(storageKey(scenario));
  }
}

function classifyMicError(error: unknown): MicCheckError {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") return "denied";
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") return "no-device";
  }
  return "other";
}

function readDevStateFromLocation(): DevScenarioState {
  if (typeof window === "undefined") return "none";
  const raw = new URLSearchParams(window.location.search).get("state");
  return raw && (DEV_SCENARIO_STATES as string[]).includes(raw) ? (raw as DevScenarioState) : "none";
}

const SUPPORT_DEV_ROLES = ["lea", "jonas", "nina"] as const;
const TECH_DEV_ROLES = ["mira", "deniz", "eva"] as const;
const HOTEL_DEV_ROLES = ["anna", "kovacs", "michael"] as const;
const EMOTIVE_DEV_ROLES = ["offer", "booked", "empty"] as const;
// `emotive` (Auftrag E15-04a) hat noch keine Dev-Fixturen (E15-04b): kein erlaubter `?role=`-Wert.
const DEV_ROLES_BY_SCENARIO: Record<GenericScenarioId, readonly string[]> = { support: SUPPORT_DEV_ROLES, techsupport: TECH_DEV_ROLES, hotel: HOTEL_DEV_ROLES, emotive: EMOTIVE_DEV_ROLES };
const DEFAULT_DEV_ROLE: Record<GenericScenarioId, ScenarioDevRole> = { support: "lea", techsupport: "mira", hotel: "anna", emotive: "offer" };

/**
 * Auftrag E8-04 §5/E8-06 §5/E8-08 §5: `?role=…` wählt, welche Seed-Fixtur ein Dev-Zustand zeigt - je
 * Szenario ein eigener, kleiner Wertebereich (`support`: lea/jonas/nina, `techsupport`:
 * mira/deniz/eva, `hotel`: anna/kovacs/michael), Standard ist die jeweils erste Demo-Rolle.
 */
function readDevRoleFromLocation(scenario: GenericScenarioId): ScenarioDevRole {
  if (typeof window === "undefined") return DEFAULT_DEV_ROLE[scenario];
  const raw = new URLSearchParams(window.location.search).get("role");
  const allowed = DEV_ROLES_BY_SCENARIO[scenario];
  return raw && allowed.includes(raw) ? (raw as ScenarioDevRole) : DEFAULT_DEV_ROLE[scenario];
}

export interface RealScenarioSessionActions {
  setTestCode: (value: string) => void;
  submitTestCode: () => void;
  runMicCheck: () => void;
  retryMicCheck: () => void;
  acceptPrivacy: () => void;
  setAnalysisConsent: (value: boolean) => void;
  selectRoleOption: (roleId: string | null) => void;
  setHideHintFromAgent: (value: boolean) => void;
  confirmRoleSelection: () => void;
  dismissStartError: () => void;
  startCall: () => void;
  retryConnection: () => void;
  requestEndCall: () => void;
  cancelEndCall: () => void;
  confirmEndCall: () => void;
  endInterruptedSession: () => void;
  endAfterCallSession: () => void;
  switchScenario: () => void;
  setTab: (tab: string) => void;
  toggleMic: () => void;
}

export interface RealScenarioSessionContextValue {
  state: RealScenarioSessionState;
  actions: RealScenarioSessionActions;
}

/** Exportiert (statt modulintern), damit Komponententests einen synthetischen Zustand injizieren können (siehe `test/demo/real-scenario/components/testHarness.tsx`), ohne den vollen Provider (SDK/Fetch/SSE) mitzustarten. */
export const RealScenarioSessionContext = createContext<RealScenarioSessionContextValue | null>(null);

interface RealScenarioSessionProviderProps {
  scenario: GenericScenarioId;
  definition: ScenarioDefinition;
}

/**
 * Generischer Gegenpart zu `demo/real/RealSessionContext.tsx` (Auftrag E8-02 §3): dieselbe
 * Architektur (SDK-Wiring, SSE, Restzeit, Beenden-Pfad, sessionStorage-Wiederherstellung,
 * pagehide-Keepalive), aber szenario-neutral und um die generische Rollenwahl (Auftrag E8-01 §2)
 * ergänzt statt der Shop-Kundenwahl. Die Bestell-Hotline (`RealSessionContext`) bleibt unangetastet
 * - siehe Bericht für die Begründung, warum hier ein eigener, kleinerer Kontext entsteht statt
 * beide Flows auf einen gemeinsamen Kontext zu zwingen.
 */
export function RealScenarioSessionProvider({ scenario, definition, children }: PropsWithChildren<RealScenarioSessionProviderProps>) {
  const [state, dispatch] = useReducer(realScenarioSessionReducer, undefined, () => createInitialRealScenarioSessionState(scenario, definition.tabs[0].id));
  const locale = useLocale();
  const stateRef = useRef(state);
  stateRef.current = state;
  const devStateRef = useRef(readDevStateFromLocation());
  const devRoleRef = useRef(readDevRoleFromLocation(scenario));
  const eventsSubscriptionRef = useRef<SessionEventSubscription | null>(null);
  const endingRef = useRef(false);
  const afterCallEndingRef = useRef(false);
  const scenarioDataThrottleRef = useRef<{ lastFetchAt: number; timer: ReturnType<typeof setTimeout> | null }>({ lastFetchAt: 0, timer: null });
  /** Auftrag E8-14 §1: Verbindungs-Telemetrie dieser Sitzung, neu erzeugt bei jedem `startCall()`. */
  const eventReporterRef = useRef<ClientEventReporter | null>(null);
  const firstAgentMessageReportedRef = useRef(false);
  const firstAgentAudioReportedRef = useRef(false);
  /** Auftrag E12-01 §3: wie `demo/real/RealSessionContext.tsx` - nie zurückgesetzt. */
  const anyAgentOutputEverRef = useRef(false);
  const lastErrorDetailRef = useRef<string | null>(null);
  /** Auftrag E8-14 §2: wie `demo/real/RealSessionContext.tsx`. */
  const connectWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const agentWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogHandledRef = useRef(false);
  const autoReconnectUsedRef = useRef(false);
  /** Auftrag E15-04b §2: nur für `emotive` ausgewertet (Zähler, keine Ableitung). */
  const pauseObserverRef = useRef(createPauseObserver());

  const conversation = useConversation({
    onConnect: () => {
      clearConnectWatchdog();
      startAgentWatchdog();
      eventReporterRef.current?.report("sdk_connected");
      dispatch({ type: "SDK_CONNECTED" });
    },
    // Auftrag E12-01 §3: wie `demo/real/RealSessionContext.tsx` - Fehlstart statt normalem Ende,
    // wenn die Verbindung abbricht, bevor je eine Agentenausgabe eintraf.
    onDisconnect: (details) => {
      eventReporterRef.current?.report("sdk_disconnected", details.reason);
      if (details.reason !== "user" && !anyAgentOutputEverRef.current) {
        const detail = lastErrorDetailRef.current ?? (details.reason === "error" ? details.message : "no_agent_response");
        eventReporterRef.current?.report("start_failed", detail);
        endSessionEverywhere("startFailed");
        return;
      }
      endSessionEverywhere(details.reason === "agent" ? "agent" : "connectionLost");
    },
    onError: (message, context) => {
      const code = context && typeof context === "object" && "code" in (context as Record<string, unknown>) ? (context as Record<string, unknown>).code : undefined;
      const detail = code !== undefined ? `${message} (code ${String(code)})` : message;
      lastErrorDetailRef.current = detail;
      eventReporterRef.current?.report("sdk_error", detail);
      dispatch({ type: "SDK_ERROR", message });
    },
    onModeChange: ({ mode }) => {
      if (mode === "speaking" && definition.scenario === "emotive" && pauseObserverRef.current.agentOutputStarted(Date.now())) {
        dispatch({ type: "OBSERVE_PAUSE_WAITED" });
      }
      if (mode === "speaking" && !firstAgentAudioReportedRef.current) {
        firstAgentAudioReportedRef.current = true;
        anyAgentOutputEverRef.current = true;
        clearAgentWatchdog();
        eventReporterRef.current?.report("first_agent_audio");
      }
      dispatch({ type: "SDK_MODE_CHANGED", mode });
    },
    onMessage: ({ message, role }) => {
      if (definition.scenario === "emotive") {
        if (role === "user") pauseObserverRef.current.userUtteranceEnded(Date.now());
        else if (pauseObserverRef.current.agentOutputStarted(Date.now())) dispatch({ type: "OBSERVE_PAUSE_WAITED" });
      }
      if (role === "agent" && !firstAgentMessageReportedRef.current) {
        firstAgentMessageReportedRef.current = true;
        anyAgentOutputEverRef.current = true;
        clearAgentWatchdog();
        eventReporterRef.current?.report("first_agent_message");
      }
      dispatch({ type: "SDK_MESSAGE", speaker: role === "user" ? "visitor" : "agent", text: message });
    },
    // Auftrag E8-04 §4 (E8-02-Bericht Restpunkt 2): reiner Durchreicher zur Szenario-Definition -
    // der generische Rahmen kennt keine Werkzeugnamen einer einzelnen Fachdomäne. Ohne eigenen
    // `onToolResponse` (techsupport/hotel, bis E8-06/08) bleibt das weiterhin ein no-op.
    // Auftrag E15-04b §2: eine vom SDK gemeldete Unterbrechung (Nutzer spricht in die Agentenausgabe).
    onInterruption: () => {
      if (definition.scenario === "emotive") dispatch({ type: "OBSERVE_INTERRUPTION" });
    },
    onAgentToolResponse: (props) => {
      if (!definition.onToolResponse) return;
      const fullResult = "full_tool_result" in props ? props.full_tool_result : undefined;
      const next = definition.onToolResponse(stateRef.current.scenarioData, { toolName: props.tool_name, isError: props.is_error, fullResult });
      if (next !== undefined) dispatch({ type: "SCENARIO_DATA", data: next });
    },
  });
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  function clearConnectWatchdog(): void {
    if (connectWatchdogRef.current) {
      clearTimeout(connectWatchdogRef.current);
      connectWatchdogRef.current = null;
    }
  }
  function clearAgentWatchdog(): void {
    if (agentWatchdogRef.current) {
      clearTimeout(agentWatchdogRef.current);
      agentWatchdogRef.current = null;
    }
  }
  function clearAllWatchdogs(): void {
    clearConnectWatchdog();
    clearAgentWatchdog();
  }
  function startConnectWatchdog(): void {
    clearConnectWatchdog();
    connectWatchdogRef.current = setTimeout(() => handleWatchdog("connect_timeout"), CONNECT_WATCHDOG_MS);
  }
  function startAgentWatchdog(): void {
    clearAgentWatchdog();
    agentWatchdogRef.current = setTimeout(() => handleWatchdog("agent_timeout"), AGENT_WATCHDOG_MS);
  }

  /** Auftrag E8-14 §2: wie `demo/real/RealSessionContext.tsx` `handleWatchdog`. */
  function handleWatchdog(stage: "connect_timeout" | "agent_timeout"): void {
    if (watchdogHandledRef.current || endingRef.current || stateRef.current.phase !== "active") return;
    watchdogHandledRef.current = true;
    clearAllWatchdogs();
    eventReporterRef.current?.report("watchdog_fired", stage);
    if (!autoReconnectUsedRef.current) {
      autoReconnectUsedRef.current = true;
      void attemptReconnect();
    } else {
      dispatch({ type: "RECONNECT_FAILED" });
    }
  }

  /** Auftrag E8-14 §2: wie `demo/real/RealSessionContext.tsx` `attemptReconnect` - hier ohne Kundenname (nur `session_token` als dynamische Variable). */
  async function attemptReconnect(): Promise<void> {
    const session = stateRef.current.session;
    if (!session) {
      dispatch({ type: "RECONNECT_FAILED" });
      return;
    }
    dispatch({ type: "RECONNECT_STARTED" });
    eventReporterRef.current?.report("reconnect_started");
    try {
      await conversationRef.current.endSession();
    } catch {
      // Sprachverbindung war ohnehin schon weg/nie zustande gekommen.
    }
    clearAllWatchdogs();

    let reconnectResult;
    try {
      reconnectResult = await sessionApi.reconnectSession(session.sessionId, session.sessionToken);
    } catch (error) {
      const code = error instanceof SessionAdapterError ? error.code : "unknown";
      eventReporterRef.current?.report("reconnect_failed", code);
      dispatch({ type: "RECONNECT_FAILED" });
      return;
    }

    firstAgentMessageReportedRef.current = false;
    firstAgentAudioReportedRef.current = false;
    watchdogHandledRef.current = false;
    const reporter = createClientEventReporter({ sessionId: session.sessionId, sessionToken: session.sessionToken }, performance.now());
    eventReporterRef.current = reporter;
    reporter.report("token_received");
    try {
      reporter.report("sdk_start_called");
      startConnectWatchdog();
      await conversationRef.current.startSession({
        conversationToken: reconnectResult.conversationToken,
        connectionType: "webrtc",
        dynamicVariables: { session_token: session.sessionToken },
      });
      clearConnectWatchdog();
      reporter.report("sdk_start_resolved");
      dispatch({ type: "RECONNECT_SUCCEEDED" });
      reporter.report("reconnect_succeeded");
    } catch (error) {
      clearConnectWatchdog();
      const message = error instanceof Error ? error.message : String(error);
      reporter.report("sdk_error", message);
      reporter.report("reconnect_failed", message);
      dispatch({ type: "RECONNECT_FAILED" });
    }
  }

  /**
   * Entprellter Fachdaten-Abruf (Auftrag E8-04 §2/§3, E8-02-Bericht Restpunkt 2): maßgebliche
   * Quelle bleibt `ScenarioDefinition.loadScenarioData` (z. B. `GET .../support/state`), nie eine
   * Toolantwort allein - dieselbe Architektur wie `scheduleShopStateRefresh` beim Shop.
   */
  function scheduleScenarioDataRefresh(): void {
    if (!definition.loadScenarioData) return;
    const session = stateRef.current.session;
    if (!session) return;
    const ref: SessionRef = { sessionId: session.sessionId, sessionToken: session.sessionToken };
    const run = () => {
      scenarioDataThrottleRef.current.timer = null;
      scenarioDataThrottleRef.current.lastFetchAt = Date.now();
      definition
        .loadScenarioData!(ref, stateRef.current.scenarioData)
        .then((data) => dispatch({ type: "SCENARIO_DATA", data }))
        .catch(() => {
          // Nächster Auslöser (Ereignis/Reconnect) versucht es erneut.
        });
    };
    const elapsed = Date.now() - scenarioDataThrottleRef.current.lastFetchAt;
    if (elapsed >= SCENARIO_DATA_MIN_INTERVAL_MS) {
      run();
    } else if (!scenarioDataThrottleRef.current.timer) {
      scenarioDataThrottleRef.current.timer = setTimeout(run, SCENARIO_DATA_MIN_INTERVAL_MS - elapsed);
    }
  }

  /** Wie `demo/real/RealSessionContext.tsx` `endSessionEverywhere` - `keepAlive` kommt hier aber aus der Szenario-Definition statt einer festen Shop-Regel. */
  function endSessionEverywhere(reason: CallEndReason): void {
    if (endingRef.current) return;
    const phase = stateRef.current.phase;
    if (phase !== "active" && phase !== "interrupted") return;
    // Auftrag E8-14 §2d: der Anruf endet gerade regulär/wird beendet - kein Neuaufbau mehr.
    clearAllWatchdogs();
    endingRef.current = true;
    const keepAlive = reason !== "timeUp" && reason !== "operatorStopped" && reason !== "startFailed" && Boolean(definition.hasOpenBusiness?.(stateRef.current));
    if (phase === "active") {
      dispatch({ type: "CONFIRM_END_CALL", reason, keepAlive });
    } else {
      dispatch({ type: "END_INTERRUPTED_SESSION", reason, keepAlive });
    }

    if (keepAlive) {
      void (async () => {
        try {
          await conversationRef.current.endSession();
        } catch {
          // Sprachverbindung war ohnehin schon weg.
        }
      })();
      return;
    }

    const session = stateRef.current.session;
    void (async () => {
      try {
        await conversationRef.current.endSession();
      } catch {
        // Backend-Ende darf davon nicht abhängen, siehe finally.
      } finally {
        if (session) {
          // Auftrag E12-01 §3: wie `demo/real/RealSessionContext.tsx`.
          await sessionApi.endSession(session.sessionId, session.sessionToken, { startFailed: reason === "startFailed" });
        }
      }
    })();
  }

  function endAfterCallSession(): void {
    if (afterCallEndingRef.current) return;
    if (stateRef.current.phase !== "afterCall") return;
    afterCallEndingRef.current = true;
    dispatch({ type: "END_AFTERCALL_SESSION" });
    const session = stateRef.current.session;
    if (session) {
      void sessionApi.endSession(session.sessionId, session.sessionToken);
    }
  }

  // Auftrag E8-02 §6: ein aktiver Dev-Zustand (`?state=…`) seedet den Zustand einmalig lokal und
  // überspringt jeden Netzwerkzugriff dieses Kontexts (siehe Wächter unten in jedem Effekt).
  useEffect(() => {
    if (devStateRef.current !== "none") {
      dispatch({ type: "APPLY_DEV_STATE", state: devStateRef.current, devRole: devRoleRef.current });
    }
  }, []);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    sessionApi
      .fetchSessionMode()
      .then((modeInfo) => {
        const stored = readStoredTicket();
        const ticket = stored && isTicketUsable(stored) ? stored : null;
        dispatch({ type: "MODE_LOADED", modeInfo, ticket, locale });
      })
      .catch(() => dispatch({ type: "MODE_LOAD_FAILED" }));
  }, []);

  // Öffentliche Rollenliste (Auftrag E8-02 §2): unabhängig vom Start-Schritt-Fortschritt geladen,
  // sobald das Szenario bekannt ist - braucht keine Sitzung.
  useEffect(() => {
    if (devStateRef.current !== "none") return;
    let cancelled = false;
    sessionApi
      .fetchScenarioRoles(scenario, locale)
      .then((result) => {
        if (!cancelled) dispatch({ type: "ROLES_LOADED", roles: result.roles, demoIdentity: result.demoIdentity });
      })
      .catch(() => {
        if (!cancelled) dispatch({ type: "ROLES_LOAD_FAILED" });
      });
    return () => {
      cancelled = true;
    };
  }, [scenario]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    const stored = readStoredSession(scenario);
    if (!stored) return;
    let cancelled = false;

    sessionApi
      .getSession(stored.sessionId)
      .then(async (snapshot) => {
        if (cancelled) return;
        if (snapshot.state === "active") {
          let role = null;
          let roleLocked = false;
          try {
            const roleResult = await sessionApi.getRole(stored.sessionId, stored.sessionToken);
            role = roleResult.role;
            roleLocked = roleResult.locked;
          } catch {
            // Rollenkarte bleibt leer - kein Blocker für die Wiederherstellung der Sitzung selbst.
          }
          if (cancelled) return;
          dispatch({ type: "RESTORE_ACTIVE", session: stored, remainingSeconds: snapshot.remainingSeconds, role, roleLocked });
          return;
        }
        const collected: WorkflowEvent[] = [];
        const subscription = subscribeToSessionEvents(stored.sessionId, stored.sessionToken, { onEvent: (event) => collected.push(event), onTimeUp: () => {} }, { lastEventId: 0 });
        setTimeout(() => {
          subscription.close();
          if (!cancelled) dispatch({ type: "RESTORE_ENDED", session: stored, events: collected });
        }, 400);
      })
      .catch(() => {
        if (!cancelled) writeStoredSession(scenario, null);
      });

    return () => {
      cancelled = true;
    };
  }, [scenario]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if ((state.phase === "active" || state.phase === "interrupted" || state.phase === "afterCall") && state.session) {
      writeStoredSession(scenario, { sessionId: state.session.sessionId, sessionToken: state.session.sessionToken });
    } else if (state.phase === "ended" || state.phase === "start") {
      writeStoredSession(scenario, null);
    }
  }, [scenario, state.phase, state.session]);

  // Auftrag E8-04 §2: erster Fachdaten-Abruf, sobald eine Sitzung aktiv/wiederhergestellt/im
  // Nachgespräch ist - danach hält allein die SSE-Ereignisauswertung oben `scenarioData` aktuell.
  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if (!state.session || (state.phase !== "active" && state.phase !== "interrupted" && state.phase !== "afterCall")) return;
    scheduleScenarioDataRefresh();
  }, [state.session?.sessionId, state.phase]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if (!state.session || (state.phase !== "active" && state.phase !== "interrupted" && state.phase !== "afterCall")) {
      eventsSubscriptionRef.current?.close();
      eventsSubscriptionRef.current = null;
      return;
    }
    const { sessionId, sessionToken } = state.session;
    const subscription = subscribeToSessionEvents(
      sessionId,
      sessionToken,
      {
        onEvent: (event) => {
          dispatch({ type: "WORKFLOW_EVENT", event });
          if ((event.status === "succeeded" || event.status === "failed") && definition.dataRefreshStepIds?.has(event.stepId)) {
            scheduleScenarioDataRefresh();
          }
        },
        onTimeUp: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("timeUp")),
        onTerminated: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("operatorStopped")),
        onOpen: () => dispatch({ type: "SSE_OPEN" }),
        onReconnecting: () => dispatch({ type: "SSE_RECONNECTING" }),
        onFatalError: () => dispatch({ type: "SSE_FATAL_ERROR" }),
      },
      { lastEventId: 0 },
    );
    eventsSubscriptionRef.current = subscription;
    return () => {
      subscription.close();
      eventsSubscriptionRef.current = null;
    };
  }, [state.session?.sessionId, state.phase]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if (state.phase !== "active" && state.phase !== "afterCall") return;
    const tick = setInterval(() => dispatch({ type: "TIME_TICK" }), 1000);
    return () => clearInterval(tick);
  }, [state.phase]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if (state.phase !== "active" && state.phase !== "interrupted" && state.phase !== "afterCall") return;
    const sessionId = state.session?.sessionId;
    if (!sessionId) return;
    const resync = setInterval(() => {
      sessionApi
        .getSession(sessionId)
        .then((snapshot) => dispatch({ type: "TIME_RESYNC", remainingSeconds: snapshot.remainingSeconds }))
        .catch(() => {
          /* nächster Versuch in 15s */
        });
    }, RESYNC_INTERVAL_MS);
    return () => clearInterval(resync);
  }, [state.phase, state.session?.sessionId]);

  useEffect(() => {
    if (devStateRef.current !== "none") return;
    if (state.remainingSeconds > 0) return;
    if (state.phase === "active") {
      endSessionEverywhere("timeUp");
    } else if (state.phase === "afterCall") {
      endAfterCallSession();
    }
  }, [state.phase, state.remainingSeconds]);

  useEffect(() => {
    function endViaKeepalive() {
      if (devStateRef.current !== "none") return;
      if (endingRef.current) return;
      const phase = stateRef.current.phase;
      if (phase !== "active" && phase !== "interrupted") return;
      const session = stateRef.current.session;
      if (!session) return;
      // Auftrag E8-14 §1: letzte Verbindungs-Telemetrie-Marke per sendBeacon (fetch() kann beim
      // Seitenverlassen abgebrochen werden, bevor er ankommt).
      eventReporterRef.current?.reportViaBeacon("sdk_disconnected", "page_hidden");
      endingRef.current = true;
      fetch(`/api/session/${session.sessionId}/end`, {
        method: "POST",
        headers: { authorization: `Bearer ${session.sessionToken}` },
        keepalive: true,
      }).catch(() => {
        /* Best effort - der Reaper räumt spätestens nach Budgetablauf auf. */
      });
    }
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") endViaKeepalive();
    }
    window.addEventListener("pagehide", endViaKeepalive);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", endViaKeepalive);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // Auftrag E8-14 §2: Watchdog-Timer nie über das Aushängen der Komponente hinaus laufen lassen.
  useEffect(() => clearAllWatchdogs, []);

  const actions = useMemo<RealScenarioSessionActions>(
    () => ({
      setTestCode: (value) => dispatch({ type: "SET_TEST_CODE", value }),
      submitTestCode: () => dispatch({ type: "SUBMIT_TEST_CODE" }),
      runMicCheck: () => {
        navigator.mediaDevices
          ?.getUserMedia({ audio: true })
          .then((stream) => {
            stream.getTracks().forEach((track) => track.stop());
            dispatch({ type: "MIC_CHECK_OK" });
          })
          .catch((error: unknown) => dispatch({ type: "MIC_CHECK_FAILED", reason: classifyMicError(error) }));
        if (!navigator.mediaDevices) {
          dispatch({ type: "MIC_CHECK_FAILED", reason: "other" });
        }
      },
      retryMicCheck: () => dispatch({ type: "RETRY_MIC_CHECK" }),
      acceptPrivacy: () => dispatch({ type: "ACCEPT_PRIVACY" }),
      setAnalysisConsent: (value) => dispatch({ type: "SET_ANALYSIS_CONSENT", value }),
      selectRoleOption: (roleId) => dispatch({ type: "SELECT_ROLE_OPTION", roleId }),
      setHideHintFromAgent: (value) => dispatch({ type: "SET_HIDE_HINT_FROM_AGENT", value }),
      confirmRoleSelection: () => dispatch({ type: "CONFIRM_ROLE_SELECTION" }),
      dismissStartError: () => dispatch({ type: "DISMISS_START_ERROR" }),
      startCall: () => {
        dispatch({ type: "START_REQUESTED" });
        // Reducer-Guard in CONFIRM_ROLE_SELECTION lässt den Schritt "ready" nur mit gesetzter Rolle zu
        // - außer beim Patientenservice (Auftrag E15-04a): dort ist die Karte freiwillig, ohne Wahl
        // gilt die neutrale Durchführung.
        const roleId = stateRef.current.selectedRoleId ?? EMOTIVE_NEUTRAL_ROLE_ID;
        const roleOptions = scenario === "emotive" ? { hideHintFromAgent: stateRef.current.hideHintFromAgent } : undefined;
        const ticket = stateRef.current.ticket;
        const auth = ticket ? { ticketToken: ticket.ticketToken } : { testCode: stateRef.current.testCode };
        sessionApi
          .startSession(scenario, auth, stateRef.current.analysisConsent, locale)
          .then(async (session) => {
            // Auftrag E8-02 §2: erst die Rolle setzen, danach die WebRTC-Verbindung starten.
            // Schlägt die Rollenwahl fehl, wird die gerade erst erzeugte Sitzung sauber beendet -
            // kein hängender Zustand, keine still verbrauchte Restzeit.
            try {
              const result = await sessionApi.selectRole(session.sessionId, session.sessionToken, roleId, roleOptions);
              dispatch({ type: "START_SUCCEEDED", session, role: result.role });
            } catch (error) {
              await sessionApi.endSession(session.sessionId, session.sessionToken);
              const code = error instanceof SessionAdapterError ? error.code : "unknown";
              dispatch({ type: "START_FAILED", code: code === "unknown" ? "role_select_failed" : code });
              return;
            }
            // Auftrag E8-14 §1/§2: Verbindungs-Telemetrie ab dem Empfang des Gesprächstokens, plus
            // frischer Watchdog-Zustand.
            firstAgentMessageReportedRef.current = false;
            firstAgentAudioReportedRef.current = false;
            anyAgentOutputEverRef.current = false;
            lastErrorDetailRef.current = null;
            watchdogHandledRef.current = false;
            autoReconnectUsedRef.current = false;
            const reporter = createClientEventReporter({ sessionId: session.sessionId, sessionToken: session.sessionToken }, performance.now());
            eventReporterRef.current = reporter;
            reporter.report("token_received");
            try {
              reporter.report("sdk_start_called");
              startConnectWatchdog();
              await conversationRef.current.startSession({
                conversationToken: session.conversationToken,
                connectionType: "webrtc",
                dynamicVariables: { session_token: session.sessionToken },
              });
              clearConnectWatchdog();
              reporter.report("sdk_start_resolved");
            } catch (error) {
              clearConnectWatchdog();
              const message = error instanceof Error ? error.message : String(error);
              reporter.report("sdk_error", message);
              // Auftrag E12-01 §3: wie `demo/real/RealSessionContext.tsx` - bewusst NICHT über
              // `endSessionEverywhere()` (stale `stateRef.current.phase`-Risiko direkt nach dem
              // gerade erst dispatchten `START_SUCCEEDED`), sondern direkt beenden.
              reporter.report("start_failed", message);
              endingRef.current = true;
              dispatch({ type: "CONFIRM_END_CALL", reason: "startFailed", keepAlive: false });
              void sessionApi.endSession(session.sessionId, session.sessionToken, { startFailed: true });
            }
          })
          .catch((error: unknown) => {
            const code = error instanceof SessionAdapterError ? error.code : "unknown";
            const expiresAt = error instanceof SessionAdapterError ? error.expiresAt : undefined;
            if (TICKET_TERMINAL_ERROR_CODES.has(code)) {
              writeStoredTicket(null);
              dispatch({ type: "TICKET_INVALIDATED" });
            }
            dispatch({ type: "START_FAILED", code, expiresAt });
          });
      },
      // Auftrag E8-14 §2b: manueller "Erneut verbinden"-Knopf, wie `demo/real/RealSessionContext.tsx`.
      retryConnection: () => {
        if (stateRef.current.phase === "active" && stateRef.current.reconnectState === "failed") void attemptReconnect();
      },
      requestEndCall: () => dispatch({ type: "REQUEST_END_CALL" }),
      cancelEndCall: () => dispatch({ type: "CANCEL_END_CALL" }),
      confirmEndCall: () => endSessionEverywhere("manual"),
      endInterruptedSession: () => endSessionEverywhere("manual"),
      endAfterCallSession: () => endAfterCallSession(),
      switchScenario: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("manual")),
      setTab: (tab) => dispatch({ type: "SET_TAB", tab }),
      toggleMic: () => dispatch({ type: "TOGGLE_MIC" }),
    }),
    [scenario],
  );

  const value = useMemo<RealScenarioSessionContextValue>(() => ({ state, actions }), [state, actions]);

  return <RealScenarioSessionContext.Provider value={value}>{children}</RealScenarioSessionContext.Provider>;
}

export function useRealScenarioSession(): RealScenarioSessionContextValue {
  const value = useContext(RealScenarioSessionContext);
  if (!value) {
    throw new Error("useRealScenarioSession() muss innerhalb von RealScenarioSessionProvider verwendet werden.");
  }
  return value;
}
