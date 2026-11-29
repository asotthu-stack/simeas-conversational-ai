import type { ScenarioId } from "@simeas/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from "react";
import type { PropsWithChildren } from "react";
import { t } from "../../i18n";
import { findProduct } from "../mock/catalog";
import type { DemoWorkflowEvent } from "../mock/types";
import { EXAMPLE_TRANSCRIPT, EXAMPLE_WORKFLOW_STEPS } from "../mock/workflowScript";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { createInitialSessionState, sessionReducer } from "./sessionReducer";
import type { DemoTabId, DevState, SessionState, TranscriptLine } from "./types";

const CONNECT_DELAY_MS = 1200;
const SCRIPT_STEP_GAP_MS = 900;
const SCRIPT_RUNNING_DELAY_MS = 450;
const PAYMENT_PROCESSING_DELAY_MS = 900;
const REDUCED_DELAY_MS = 20;

interface SessionActions {
  setDevState: (devState: DevState) => void;
  setTab: (tab: DemoTabId) => void;
  toggleMic: () => void;
  requestEndCall: () => void;
  cancelEndCall: () => void;
  confirmEndCall: () => void;
  reconnect: () => void;
  addToCart: (productId: string) => void;
  changeQuantity: (productId: string, delta: number) => void;
  removeFromCart: (productId: string) => void;
  acceptRecommendation: () => void;
  declineRecommendation: () => void;
  confirmOrder: () => void;
  requestChangeOrder: () => void;
  dismissChangeOrder: () => void;
  confirmChangeOrder: () => void;
  requestCancelOrder: () => void;
  dismissCancelOrder: () => void;
  confirmCancelOrder: () => void;
  retryPayment: () => void;
  reserveAgain: () => void;
  simulatePayment: () => void;
  selectCustomer: (customerId: string) => void;
  setDetailLevel: (level: "simple" | "detailed") => void;
  playExampleScript: () => void;
}

interface SessionContextValue {
  state: SessionState;
  actions: SessionActions;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({
  scenario,
  initialDevState = "none",
  children,
}: PropsWithChildren<{ scenario: ScenarioId; initialDevState?: DevState }>) {
  const [state, dispatch] = useReducer(sessionReducer, scenario, createInitialSessionState);
  const reducedMotion = useReducedMotion();
  const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Entwickler-Vorschau-Zustand aus ?state= über die reguläre Reducer-Aktion
  // anwenden (statt den Seed-Zustand zu überschreiben), damit dieselben
  // Seiteneffekte laufen wie bei einer späteren Auswahl im Umschalter.
  const appliedInitialDevStateRef = useRef(false);
  useEffect(() => {
    if (appliedInitialDevStateRef.current) return;
    appliedInitialDevStateRef.current = true;
    if (initialDevState !== "none") {
      dispatch({ type: "SET_DEV_STATE", devState: initialDevState });
    }
  }, [initialDevState]);

  const schedule = useCallback((fn: () => void, delayMs: number) => {
    const handle = setTimeout(fn, reducedMotion ? Math.min(delayMs, REDUCED_DELAY_MS) : delayMs);
    timeoutsRef.current.push(handle);
    return handle;
  }, [reducedMotion]);

  useEffect(() => {
    return () => {
      timeoutsRef.current.forEach(clearTimeout);
      timeoutsRef.current = [];
    };
  }, []);

  // Initiale Verbindungsanimation: connecting -> listening (rein optisch, kein echter Verbindungsaufbau).
  const hasConnectedRef = useRef(false);
  useEffect(() => {
    if (hasConnectedRef.current) return;
    hasConnectedRef.current = true;
    schedule(() => dispatch({ type: "VOICE_STATE_CHANGED", voiceState: "listening" }), CONNECT_DELAY_MS);
  }, [schedule]);

  // Restzeit-Countdown (Mock), läuft nur während eines aktiven Gesprächszustands.
  useEffect(() => {
    const interval = setInterval(() => dispatch({ type: "TICK" }), 1000);
    return () => clearInterval(interval);
  }, []);

  // Demo-Zahlung: nach kurzer simulierter Verarbeitung automatisch abschließen.
  useEffect(() => {
    if (state.orderStatus !== "paymentConfirmed") return;
    const handle = schedule(() => dispatch({ type: "COMPLETE_PAYMENT" }), PAYMENT_PROCESSING_DELAY_MS);
    return () => clearTimeout(handle);
  }, [state.orderStatus, schedule]);

  const playExampleScript = useCallback(() => {
    dispatch({ type: "RESET_FOR_SCRIPT" });

    const introLines: TranscriptLine[] = EXAMPLE_TRANSCRIPT.filter((line) => line.afterStepIndex === -1).map(
      (line, index) => ({ id: `script-intro-${index}`, speaker: line.speaker, textKey: line.textKey }),
    );
    schedule(() => dispatch({ type: "APPEND_TRANSCRIPT", lines: introLines }), REDUCED_DELAY_MS);

    EXAMPLE_WORKFLOW_STEPS.forEach((step, stepIndex) => {
      const startAt = stepIndex * SCRIPT_STEP_GAP_MS;
      const eventId = `evt-script-${step.stepId}`;

      schedule(() => {
        const runningEvent: DemoWorkflowEvent = {
          eventId,
          sessionId: "demo-session",
          toolCallId: `tool-${step.stepId}`,
          executionId: "demo-exec-script",
          workflowVersion: "v1-demo",
          stepId: step.stepId,
          attempt: 1,
          sequence: stepIndex,
          timestamp: new Date().toISOString(),
          status: "running",
          display: {},
          labelKey: step.labelKey,
        };
        dispatch({ type: "SCRIPT_STEP_STARTED", stepIndex, event: runningEvent });
      }, startAt);

      schedule(() => {
        const display: Record<string, string | number | boolean> = {};
        if (step.productId) {
          const product = findProduct(step.productId);
          if (product) display.artikel = t(product.nameKey);
        }
        if (step.quantity) display.menge = step.quantity;
        if (step.noteKey) display.hinweis = t(step.noteKey);

        const transcriptLines: TranscriptLine[] = EXAMPLE_TRANSCRIPT.filter(
          (line) => line.afterStepIndex === stepIndex,
        ).map((line, index) => ({ id: `script-${step.stepId}-${index}`, speaker: line.speaker, textKey: line.textKey }));

        dispatch({ type: "SCRIPT_STEP_SUCCEEDED", stepId: step.stepId, eventId, display, transcriptLines });

        if (stepIndex === EXAMPLE_WORKFLOW_STEPS.length - 1) {
          dispatch({ type: "SCRIPT_FINISHED" });
        }
      }, startAt + SCRIPT_RUNNING_DELAY_MS);
    });
  }, [schedule]);

  const actions = useMemo<SessionActions>(
    () => ({
      setDevState: (devState) => dispatch({ type: "SET_DEV_STATE", devState }),
      setTab: (tab) => dispatch({ type: "SET_TAB", tab }),
      toggleMic: () => dispatch({ type: "TOGGLE_MIC" }),
      requestEndCall: () => dispatch({ type: "REQUEST_END_CALL" }),
      cancelEndCall: () => dispatch({ type: "CANCEL_END_CALL" }),
      confirmEndCall: () => dispatch({ type: "CONFIRM_END_CALL" }),
      reconnect: () => dispatch({ type: "RECONNECT" }),
      addToCart: (productId) => dispatch({ type: "ADD_TO_CART", productId }),
      changeQuantity: (productId, delta) => dispatch({ type: "CHANGE_QUANTITY", productId, delta }),
      removeFromCart: (productId) => dispatch({ type: "REMOVE_FROM_CART", productId }),
      acceptRecommendation: () => dispatch({ type: "ACCEPT_RECOMMENDATION" }),
      declineRecommendation: () => dispatch({ type: "DECLINE_RECOMMENDATION" }),
      confirmOrder: () => dispatch({ type: "CONFIRM_ORDER" }),
      requestChangeOrder: () => dispatch({ type: "REQUEST_CHANGE_ORDER" }),
      dismissChangeOrder: () => dispatch({ type: "DISMISS_CHANGE_ORDER" }),
      confirmChangeOrder: () => dispatch({ type: "CONFIRM_CHANGE_ORDER" }),
      requestCancelOrder: () => dispatch({ type: "REQUEST_CANCEL_ORDER" }),
      dismissCancelOrder: () => dispatch({ type: "DISMISS_CANCEL_ORDER" }),
      confirmCancelOrder: () => dispatch({ type: "CONFIRM_CANCEL_ORDER" }),
      retryPayment: () => dispatch({ type: "RETRY_PAYMENT" }),
      reserveAgain: () => dispatch({ type: "RESERVE_AGAIN" }),
      simulatePayment: () => dispatch({ type: "SIMULATE_PAYMENT" }),
      selectCustomer: (customerId) => dispatch({ type: "SELECT_CUSTOMER", customerId }),
      setDetailLevel: (level) => dispatch({ type: "SET_DETAIL_LEVEL", level }),
      playExampleScript,
    }),
    [playExampleScript],
  );

  const value = useMemo<SessionContextValue>(() => ({ state, actions }), [state, actions]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession() muss innerhalb von SessionProvider verwendet werden.");
  }
  return value;
}
