import {
  ShopCartResponseSchema,
  ShopCheckStockResponseSchema,
  ShopCustomerContextResponseSchema,
  ShopNotifyRestockResultSchema,
  ShopOpenComplaintResultSchema,
  ShopOrderResponseSchema,
  type ShopStateResponse,
  type WorkflowEvent,
} from "@simeas/shared";
import { useConversation } from "@elevenlabs/react";
import { createContext, useContext, useEffect, useMemo, useReducer, useRef } from "react";
import type { PropsWithChildren } from "react";
import { useLocale } from "../../i18n/LocaleContext";
import * as sessionApi from "../session/api";
import { createClientEventReporter, type ClientEventReporter } from "../session/clientEvents";
import { subscribeToSessionEvents, type SessionEventSubscription } from "../session/events";
import { isTicketUsable, readStoredTicket, writeStoredTicket } from "../session/ticketStorage";
import { SessionAdapterError } from "../session/types";
import { createInitialRealSessionState, hasOpenOrderOrCart, realSessionReducer } from "./realSessionReducer";
import type { CallEndReason, CartActionKind, MicCheckError, RealSessionState, RealTabId } from "./types";
import { TICKET_TERMINAL_ERROR_CODES } from "./types";

const STORAGE_KEY = "simeas.demo.shop.session";
const RESYNC_INTERVAL_MS = 15_000;
/** Auftrag E5-02: Server-Snapshot nach Ereignissen/eigenen Aktionen neu laden, aber entprellt auf max. 1 Abruf/s. */
const SHOP_STATE_MIN_INTERVAL_MS = 1_000;
/** Schritt-IDs, nach deren `succeeded`/`failed`-Ereignis der Snapshot veraltet sein kann (Auftrag E5-02, Rahmen). */
const SHOP_STATE_REFRESH_STEPS = new Set(["cart_update", "order_create", "order_complete", "payment_received", "reserve_release"]);
/** Auftrag E8-14 §2(a): `startSession()` löst nicht innerhalb dieser Zeit auf -> Verbindung gilt als hängend. */
const CONNECT_WATCHDOG_MS = 10_000;
/** Auftrag E8-14 §2(a): nach `onConnect` weder erste Agentennachricht noch Moduswechsel `speaking` innerhalb dieser Zeit -> hängend. */
const AGENT_WATCHDOG_MS = 8_000;

interface StoredSessionRef {
  sessionId: string;
  sessionToken: string;
}

function readStoredSession(): StoredSessionRef | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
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

function writeStoredSession(ref: StoredSessionRef | null): void {
  if (ref) {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ref));
  } else {
    sessionStorage.removeItem(STORAGE_KEY);
  }
}

function classifyMicError(error: unknown): MicCheckError {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") return "denied";
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") return "no-device";
  }
  return "other";
}

/**
 * Auftrag E5-02b §4: menschenlesbare Statuszeile aus einer `shop_cart`/`shop_cart_get`-Toolantwort.
 * Die Backend-`message` (E5-01 §3, `workflows/shop-cart-update.json`) benennt nur die Aktion
 * ("Position hinzugefügt"), nicht Produkt/Menge - die Ergänzung um den vollen Warenkorbinhalt
 * kommt deshalb clientseitig aus dem Snapshot in derselben Antwort dazu.
 */
function formatCartStatusMessage(message: string, items: Array<{ name: string; quantity: number }>): string {
  if (items.length === 0) return message;
  return `${message}: ${items.map((item) => `${item.quantity}× ${item.name}`).join(", ")}`;
}

interface RealSessionActions {
  setTestCode: (value: string) => void;
  submitTestCode: () => void;
  runMicCheck: () => void;
  retryMicCheck: () => void;
  acceptPrivacy: () => void;
  setAnalysisConsent: (value: boolean) => void;
  selectCustomerOption: (customerId: string | null) => void;
  confirmCustomerSelection: () => void;
  dismissStartError: () => void;
  startCall: () => void;
  retryConnection: () => void;
  requestEndCall: () => void;
  cancelEndCall: () => void;
  confirmEndCall: () => void;
  endInterruptedSession: () => void;
  endAfterCallSession: () => void;
  switchScenario: () => void;
  setTab: (tab: RealTabId) => void;
  toggleMic: () => void;
  payOrder: () => void;
  modifyOrder: () => void;
  requestCancelOrder: () => void;
  dismissCancelOrder: () => void;
  confirmCancelOrder: () => void;
}

interface RealSessionContextValue {
  state: RealSessionState;
  actions: RealSessionActions;
}

const RealSessionContext = createContext<RealSessionContextValue | null>(null);

export function RealSessionProvider({ children }: PropsWithChildren) {
  const [state, dispatch] = useReducer(realSessionReducer, undefined, createInitialRealSessionState);
  const locale = useLocale();
  const stateRef = useRef(state);
  stateRef.current = state;
  const eventsSubscriptionRef = useRef<SessionEventSubscription | null>(null);
  /** Verhindert doppelte Backend-`/end`-Aufrufe, wenn mehrere Auslöser fast gleichzeitig feuern (Auftrag E5-02 §1). */
  const endingRef = useRef(false);
  /**
   * Eigener Sperr-Schutz für `endAfterCallSession()` (Auftrag E5-02b §2), unabhängig von `endingRef`:
   * `endingRef` bleibt nach dem Übergang in `afterCall` bewusst dauerhaft `true` (kein Reset), damit
   * ein durch unser eigenes `conversation.endSession()` ausgelöster, asynchron nachfolgender SDK-
   * `onDisconnect` `endSessionEverywhere()` nicht erneut anstößt, bevor React den neuen `state.phase`
   * in `stateRef` gespiegelt hat.
   */
  const afterCallEndingRef = useRef(false);
  const shopStateThrottleRef = useRef<{ lastFetchAt: number; timer: ReturnType<typeof setTimeout> | null }>({ lastFetchAt: 0, timer: null });
  /** Auftrag E8-14 §1: Verbindungs-Telemetrie dieser Sitzung, neu erzeugt bei jedem `startCall()`. */
  const eventReporterRef = useRef<ClientEventReporter | null>(null);
  const firstAgentMessageReportedRef = useRef(false);
  const firstAgentAudioReportedRef = useRef(false);
  /**
   * Auftrag E12-01 §3: anders als die beiden Refs oben (je Verbindungsversuch zurückgesetzt, siehe
   * `startCall()`/`attemptReconnect()`) NIE zurückgesetzt - "hat diese Sitzung JEMALS eine
   * Agentenausgabe erhalten". Entscheidet, ob ein Verbindungsabbruch als "Fehlstart" (Besuchermeldung,
   * 0 Ticketminuten) oder als normales Gesprächsende behandelt wird - ein Abbruch NACH einem bereits
   * erfolgreich wiederaufgebauten Gespräch (`attemptReconnect`) darf die davor schon echt genutzte
   * Zeit nie auf 0 setzen.
   */
  const anyAgentOutputEverRef = useRef(false);
  /** Letzte Fehlermeldung aus `onError` (inkl. Kontext-Code), für die `start_failed`-Ereignismeldung. */
  const lastErrorDetailRef = useRef<string | null>(null);
  /** Auftrag E8-14 §2: Watchdog-Timer und Zustand des laufenden Verbindungsversuchs. */
  const connectWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const agentWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogHandledRef = useRef(false);
  /** Nur EIN automatischer Neuaufbau je Sitzung (Auftrag E8-14 §2b); jeder weitere Hänger zeigt direkt den manuellen Knopf. */
  const autoReconnectUsedRef = useRef(false);
  const customerNameRef = useRef<string>("unbekannt");

  const conversation = useConversation({
    onConnect: () => {
      // Auftrag E8-14 §2(a): "startSession() löst auf" ist hier vorbei - ab jetzt zählt die 8s-Frist
      // bis zur ersten Agentenausgabe (Nachricht ODER Moduswechsel `speaking`).
      clearConnectWatchdog();
      startAgentWatchdog();
      eventReporterRef.current?.report("sdk_connected");
      dispatch({ type: "SDK_CONNECTED" });
    },
    // Auftrag E5-02 §1: "Agent legt auf" bekommt eine eigene, sichtbare Endursache statt der
    // generischen Verbindungsende-Meldung; beide Fälle laufen über denselben Beende-Pfad.
    // Auftrag E12-01 §3: bricht die Verbindung ab, bevor je eine Agentenausgabe eintraf (z. B.
    // ElevenLabs-Guthaben erschöpft - `reason:"agent"` ohne jede vorherige Ausgabe, 03.10.2026
    // ~200ms nach `onConnect`), gilt das als Fehlstart statt als normales Gesprächsende:
    // Besuchermeldung statt stillem Abbruch, 0 Ticketminuten (siehe `endSessionEverywhere`).
    // `reason:"user"` ist ausgenommen - das ist eine selbst ausgelöste Trennung (eigener
    // `endSession()`-Aufruf, z. B. in `attemptReconnect()`), nie ein Fehlstart.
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
      // Auftrag E8-14 §1/§2: "erste hörbare Agentenantwort" - nur die erste `speaking`-Marke je
      // Sitzung zählt, und beendet den Agenten-Watchdog (Verbindung hängt nicht).
      if (mode === "speaking" && !firstAgentAudioReportedRef.current) {
        firstAgentAudioReportedRef.current = true;
        anyAgentOutputEverRef.current = true;
        clearAgentWatchdog();
        eventReporterRef.current?.report("first_agent_audio");
      }
      dispatch({ type: "SDK_MODE_CHANGED", mode });
    },
    onMessage: ({ message, role }) => {
      if (role === "agent" && !firstAgentMessageReportedRef.current) {
        firstAgentMessageReportedRef.current = true;
        anyAgentOutputEverRef.current = true;
        clearAgentWatchdog();
        eventReporterRef.current?.report("first_agent_message");
      }
      dispatch({ type: "SDK_MESSAGE", speaker: role === "user" ? "visitor" : "agent", text: message });
    },
    // Auftrag E5-02b §4: alle vier Warenkorb-/Auftrags-Werkzeuge (bisher nur shop_check_stock)
    // laden nach einer erfolgreichen Antwort den Snapshot entprellt nach und setzen eine
    // menschenlesbare Statuszeile; Geschäftsfehler laufen über den bestehenden `TOOL_FAILED`-Pfad.
    onAgentToolResponse: (props) => {
      const fullResult = "full_tool_result" in props ? props.full_tool_result : undefined;
      if (!fullResult) return;
      let raw: unknown;
      try {
        raw = JSON.parse(fullResult);
      } catch {
        return;
      }

      switch (props.tool_name) {
        case "shop_check_stock": {
          const parsed = ShopCheckStockResponseSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          const skus = "products" in result && result.found ? result.products.map((product) => product.sku) : [];
          dispatch({ type: "TOOL_RESULT_HIGHLIGHT", skus });
          if ("error" in result) {
            dispatch({ type: "TOOL_FAILED", message: result.message });
          }
          return;
        }
        case "shop_customer_context": {
          const parsed = ShopCustomerContextResponseSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          const message = result.customer ? `Kundenkontext geladen: ${result.customer.name} (${result.customer.segment})` : result.message;
          dispatch({ type: "TOOL_STATUS_MESSAGE", message });
          scheduleShopStateRefresh();
          return;
        }
        case "shop_cart":
        case "shop_cart_get": {
          const parsed = ShopCartResponseSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          const message = formatCartStatusMessage(result.message, result.cart.items);
          if (props.tool_name === "shop_cart") {
            // Auftrag E5-03 §1: Empfehlungen kommen nur aus der warenkorbändernden Route, nicht aus cart-get.
            dispatch({ type: "TOOL_RECOMMENDATIONS", recommendations: result.recommendations.map((r) => ({ sku: r.sku, reason: r.reason })) });
            if (!result.ok) {
              dispatch({ type: "TOOL_FAILED", message });
              scheduleShopStateRefresh();
              return;
            }
          }
          dispatch({ type: "TOOL_STATUS_MESSAGE", message });
          scheduleShopStateRefresh();
          return;
        }
        case "shop_order": {
          const parsed = ShopOrderResponseSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          if ("error" in result) {
            dispatch({ type: "TOOL_FAILED", message: result.message });
          } else {
            dispatch({ type: "TOOL_STATUS_MESSAGE", message: result.message });
          }
          scheduleShopStateRefresh();
          return;
        }
        // Auftrag E8-12 §2/§4 (B-01): Reklamationsergebnis in einer eigenen Karte (`RealComplaintCard`)
        // - keine Snapshot-Aktualisierung nötig, eine Reklamation ändert weder Bestand noch Warenkorb.
        case "shop_open_complaint": {
          const parsed = ShopOpenComplaintResultSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          if (!result.ok || !result.complaintRef || !result.category || !result.customerWish || !result.priority || !result.status) {
            dispatch({ type: "TOOL_FAILED", message: result.message });
            return;
          }
          dispatch({
            type: "TOOL_COMPLAINT_RESULT",
            result: { complaintRef: result.complaintRef, category: result.category, customerWish: result.customerWish, priority: result.priority, status: result.status, callbackPromise: result.callbackPromise ?? null },
          });
          dispatch({ type: "TOOL_STATUS_MESSAGE", message: result.message });
          return;
        }
        // Auftrag E8-12 §3/§4 (B-02): Benachrichtigungsergebnis in einer eigenen Karte (`RealRestockNotificationCard`).
        case "shop_notify_restock": {
          const parsed = ShopNotifyRestockResultSchema.safeParse(raw);
          if (!parsed.success) return;
          const result = parsed.data;
          if (!result.ok || !result.notificationRef || !result.sku || result.quantity === undefined || !result.channel) {
            dispatch({ type: "TOOL_FAILED", message: result.message });
            return;
          }
          dispatch({
            type: "TOOL_RESTOCK_RESULT",
            result: { notificationRef: result.notificationRef, sku: result.sku, quantity: result.quantity, expectedAt: result.expectedAt ?? null, channel: result.channel },
          });
          dispatch({ type: "TOOL_STATUS_MESSAGE", message: result.message });
          return;
        }
        default:
          return;
      }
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

  /**
   * Auftrag E8-14 §2: eine hängende Verbindung erkannt (Watchdog a oder b). Höchstens einmal
   * automatisch neu aufbauen (§2b: "einmal automatisch") - jeder weitere Hänger derselben Sitzung
   * zeigt sofort den manuellen "Erneut verbinden"-Knopf statt eines zweiten automatischen Versuchs.
   * Auftrag E8-14 §2d: kein Neuaufbau, wenn der Anruf bereits regulär endet/beendet wurde
   * (`phase !== "active"` bzw. `endingRef` bereits gesetzt).
   */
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

  /**
   * Auftrag E8-14 §2b: SDK-Sitzung sauber beenden, neues Gesprächstoken für DIESELBE Sitzung holen
   * (`POST /api/session/:id/reconnect`, Backend deckelt auf höchstens 2 Neuaufbauten) und erneut
   * verbinden. Wird sowohl automatisch (`handleWatchdog`) als auch über den manuellen
   * "Erneut verbinden"-Knopf (`actions.retryConnection`) aufgerufen.
   */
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

    // Neuer Verbindungsversuch: dieselben "erste Ausgabe"-Marken wie bei startCall() erneut scharf
    // schalten, damit der Agenten-Watchdog (nach dem nächsten onConnect) korrekt neu anläuft.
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
        dynamicVariables: { session_token: session.sessionToken, customer_name: customerNameRef.current },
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
   * Entprellter Server-Snapshot-Abruf (Auftrag E5-02, Rahmen): maßgebliche Quelle für
   * Katalog/Kunde/Warenkorb/Auftrag ist immer `GET .../shop/state`, nie eine Toolantwort allein.
   * Max. 1 Abruf/s; mehrere Auslöser innerhalb derselben Sekunde werden zu einem Abruf gebündelt.
   */
  function scheduleShopStateRefresh(): void {
    const session = stateRef.current.session;
    if (!session) return;
    const { sessionId, sessionToken } = session;
    const run = () => {
      shopStateThrottleRef.current.timer = null;
      shopStateThrottleRef.current.lastFetchAt = Date.now();
      sessionApi
        .getShopState(sessionId, sessionToken)
        .then((shopState) => dispatch({ type: "SHOP_STATE_LOADED", shopState }))
        .catch(() => {
          // Nächster Auslöser (Ereignis/eigene Aktion/Reconnect) versucht es erneut.
        });
    };
    const elapsed = Date.now() - shopStateThrottleRef.current.lastFetchAt;
    if (elapsed >= SHOP_STATE_MIN_INTERVAL_MS) {
      run();
    } else if (!shopStateThrottleRef.current.timer) {
      shopStateThrottleRef.current.timer = setTimeout(run, SHOP_STATE_MIN_INTERVAL_MS - elapsed);
    }
  }

  /**
   * Auftrag E5-02 §1 (Pflicht-Fix): einziger Weg, eine Sprachverbindung zu beenden. Wird direkt
   * aus Aktionen/Callbacks aufgerufen (nicht aus einem `useEffect`), damit ein sofort folgender
   * Navigationswechsel (z. B. "Szenario wechseln") den bereits gestarteten `fetch()` nicht verhindert.
   *
   * Auftrag E5-02b §1: existiert laut letztem `shopState` ein Auftrag `payment_pending` oder ein
   * nicht leerer Warenkorb (und ist die Ursache nicht `timeUp`, §2), bleibt die Backend-Sitzung
   * aktiv (`afterCall`) - nur die Sprachverbindung endet, `POST .../end` unterbleibt. Denselben
   * Entscheid trifft unabhängig davon auch der Reducer (`hasOpenOrderOrCart`, dieselbe Funktion),
   * damit UI-Zustand und tatsächlich ausgelöste Netzwerkaufrufe nie auseinanderlaufen.
   */
  function endSessionEverywhere(reason: CallEndReason): void {
    if (endingRef.current) return;
    const phase = stateRef.current.phase;
    if (phase !== "active" && phase !== "interrupted") return;
    // Auftrag E8-14 §2d: der Anruf endet gerade regulär/wird beendet - kein Neuaufbau mehr.
    clearAllWatchdogs();
    endingRef.current = true;
    // Auftrag E7-01 §3: ein Notstopp beendet die Sitzung immer vollständig (wie "timeUp"), auch
    // bei offenem Auftrag/Warenkorb - der Betreiber hat die Demo bewusst angehalten.
    const keepAlive = reason !== "timeUp" && reason !== "operatorStopped" && reason !== "startFailed" && hasOpenOrderOrCart(stateRef.current.shopState);
    if (phase === "active") {
      dispatch({ type: "CONFIRM_END_CALL", reason });
    } else {
      dispatch({ type: "END_INTERRUPTED_SESSION", reason });
    }

    if (keepAlive) {
      // Sitzung bleibt aktiv - `endingRef` bleibt bewusst `true` (siehe Kommentar oben);
      // das spätere endgültige Beenden läuft über den unabhängigen `afterCallEndingRef`-Schutz
      // in endAfterCallSession().
      void (async () => {
        try {
          await conversationRef.current.endSession();
        } catch {
          // Sprachverbindung war ohnehin schon weg (z. B. Auslöser war bereits ein SDK-onDisconnect).
        }
        scheduleShopStateRefresh();
      })();
      return;
    }

    const session = stateRef.current.session;
    void (async () => {
      // Letzter, ungedrosselter Abgleich, BEVOR die Sitzung endet - `GET .../shop/state`
      // verlangt eine noch aktive Sitzung (Konzept §15.4: sichtbar "während der berechtigten
      // Sitzung"), daher muss dieser Aufruf vor `sessionApi.endSession()` passieren, sonst liefert
      // er nach dem Ende zuverlässig 401 und die Ergebnisübersicht (Auftrag E5-02 §6) bliebe leer.
      if (session) {
        try {
          const shopState = await sessionApi.getShopState(session.sessionId, session.sessionToken);
          dispatch({ type: "SHOP_STATE_LOADED", shopState });
        } catch {
          // Die Ergebnisübersicht zeigt dann den letzten bekannten Stand.
        }
      }
      try {
        await conversationRef.current.endSession();
      } catch {
        // Backend-Ende darf davon nicht abhängen, siehe finally.
      } finally {
        if (session) {
          // Auftrag E12-01 §3: bei einem Fehlstart meldet das Backend 0 Ticketminuten (serverseitig
          // gedeckelt auf frische Sitzungen, siehe `lib/tickets.ts` START_FAILED_ZERO_BILLING_WINDOW_MS).
          await sessionApi.endSession(session.sessionId, session.sessionToken, { startFailed: reason === "startFailed" });
        }
      }
    })();
  }

  /**
   * Auftrag E5-02b §2: einziger Weg, eine `afterCall`-Sitzung endgültig zu beenden (Button
   * "Sitzung beenden", automatisch nach Demo-Zahlung/Storno, oder Restzeit 0). `POST .../end` ist
   * Pflicht und läuft unabhängig vom Auslöser - `sessionApi.endSession()` verschluckt Netzwerkfehler
   * bereits selbst (siehe dort), ein weiteres `try/catch` ist hier deshalb nicht nötig.
   */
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

  // GET /api/session/mode (Auftrag E4-02 §1) und Sitzungswiederherstellung aus
  // sessionStorage (§4) laufen unabhängig voneinander direkt beim Einhängen.
  useEffect(() => {
    sessionApi
      .fetchSessionMode()
      .then((modeInfo) => {
        const stored = readStoredTicket();
        const ticket = stored && isTicketUsable(stored) ? stored : null;
        dispatch({ type: "MODE_LOADED", modeInfo, ticket });
      })
      .catch(() => dispatch({ type: "MODE_LOAD_FAILED" }));
  }, []);

  useEffect(() => {
    const stored = readStoredSession();
    if (!stored) return;
    let cancelled = false;

    sessionApi
      .getSession(stored.sessionId)
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot.state === "active") {
          dispatch({ type: "RESTORE_ACTIVE", session: stored, remainingSeconds: snapshot.remainingSeconds });
          // Auftrag E5-02 §7: Warenkorb/Auftrag bleiben auch nach Neuladen sichtbar und nutzbar.
          sessionApi
            .getShopState(stored.sessionId, stored.sessionToken)
            .then((shopState) => {
              if (!cancelled) dispatch({ type: "SHOP_STATE_LOADED", shopState });
            })
            .catch(() => {
              /* nächster entprellter Abruf versucht es erneut */
            });
          return;
        }
        // Sitzung ist bereits vorbei: Ereignisverlauf einmalig über denselben
        // SSE-Mechanismus laden (lastEventId=0) und direkt die Ergebnisübersicht
        // zeigen, statt "unterbrochen" zu behaupten (Auftrag E4-02 §4/§5).
        const collected: WorkflowEvent[] = [];
        const subscription = subscribeToSessionEvents(
          stored.sessionId,
          stored.sessionToken,
          { onEvent: (event) => collected.push(event), onTimeUp: () => {} },
          { lastEventId: 0 },
        );
        setTimeout(() => {
          subscription.close();
          if (!cancelled) {
            dispatch({ type: "RESTORE_ENDED", session: stored, events: collected });
          }
        }, 400);
      })
      .catch(() => {
        if (!cancelled) writeStoredSession(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Sitzungsstorage synchron zum Zustand halten (nur sessionId+token, Auftrag E4-02 §4).
  // `afterCall` (Auftrag E5-02b §1) zählt wie "aktiv" - die Backend-Sitzung läuft weiter.
  useEffect(() => {
    if ((state.phase === "active" || state.phase === "interrupted" || state.phase === "afterCall") && state.session) {
      writeStoredSession({ sessionId: state.session.sessionId, sessionToken: state.session.sessionToken });
    } else if (state.phase === "ended" || state.phase === "start") {
      writeStoredSession(null);
    }
  }, [state.phase, state.session]);

  // Ereignisstrom: verbindet sich, sobald eine Sitzung bekannt ist (aktiv, unterbrochen oder
  // afterCall - Auftrag E5-02b §1: "SSE bleibt offen", die Zahlungs-/Auftragsereignisse laufen
  // während der Demo-Zahlung/Stornierung weiter live ein).
  useEffect(() => {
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
          if ((event.status === "succeeded" || event.status === "failed") && SHOP_STATE_REFRESH_STEPS.has(event.stepId)) {
            scheduleShopStateRefresh();
          }
        },
        // Auftrag E5-02b §2: Restzeit 0 beendet immer direkt (auch aus afterCall heraus), unabhängig
        // von einem noch offenen Auftrag/Warenkorb - siehe endSessionEverywhere()/endAfterCallSession().
        onTimeUp: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("timeUp")),
        // Auftrag E7-01 §3: Notstopp - dieselbe "immer sofort beenden"-Logik wie onTimeUp.
        onTerminated: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("operatorStopped")),
        onOpen: () => {
          dispatch({ type: "SSE_OPEN" });
          // Auftrag E5-02, Rahmen: Snapshot beim (Wieder-)Verbinden neu laden.
          scheduleShopStateRefresh();
        },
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
    // sessionId/-Token ändern sich nicht innerhalb derselben Sitzung.
  }, [state.session?.sessionId, state.phase]);

  // Lokaler Countdown (1s) plus Server-Abgleich alle 15s (Auftrag E4-02 §1). Läuft auch in
  // afterCall weiter (Auftrag E5-02b §1: "Restzeit läuft sichtbar weiter").
  useEffect(() => {
    if (state.phase !== "active" && state.phase !== "afterCall") return;
    const tick = setInterval(() => dispatch({ type: "TIME_TICK" }), 1000);
    return () => clearInterval(tick);
  }, [state.phase]);

  useEffect(() => {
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

  // Lokal erreichte Restzeit 0 beendet Gespräch und Backend-Sitzung (Auftrag E4-02/E5-02 §1),
  // auch aus afterCall heraus (Auftrag E5-02b §2: "wie bisher", unabhängig vom offenen Auftrag).
  useEffect(() => {
    if (state.remainingSeconds > 0) return;
    if (state.phase === "active") {
      endSessionEverywhere("timeUp");
    } else if (state.phase === "afterCall") {
      endAfterCallSession();
    }
  }, [state.phase, state.remainingSeconds]);

  // Auftrag E5-02b §2: nach erfolgreicher Demo-Zahlung (Auftrag "completed") oder Stornierung
  // ("cancelled") während afterCall automatisch nach kurzer Bestätigungsanzeige beenden - die
  // Bestätigung selbst zeigt die Warenkorb-Ansicht bereits live (`realShop.cart.paid`/
  // `cart.completedNote`/`cart.cancelledNote`). Ein manuelles "Sitzung beenden" oder Restzeit 0
  // vorher bricht den Timer über die Abhängigkeit auf `state.phase` sauber ab.
  useEffect(() => {
    if (state.phase !== "afterCall") return;
    const orderStatus = state.shopState?.order?.status;
    if (orderStatus !== "completed" && orderStatus !== "cancelled") return;
    const timer = setTimeout(() => endAfterCallSession(), 2500);
    return () => clearTimeout(timer);
  }, [state.phase, state.shopState?.order?.status]);

  // Auftrag E5-02 §1: Seite verlassen/verstecken beendet die Backend-Sitzung per Best-Effort-
  // `keepalive`-Fetch (kein `sendBeacon`, da es keinen Authorization-Header setzen kann).
  useEffect(() => {
    function endViaKeepalive() {
      if (endingRef.current) return;
      const phase = stateRef.current.phase;
      if (phase !== "active" && phase !== "interrupted") return;
      const session = stateRef.current.session;
      if (!session) return;
      // Auftrag E8-14 §1: letzte Verbindungs-Telemetrie-Marke per sendBeacon - ein normaler
      // fetch()-Aufruf kann beim Seitenverlassen abgebrochen werden, bevor er ankommt.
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

  function dispatchCartActionFailure(kind: CartActionKind, error: unknown): void {
    const code = error instanceof SessionAdapterError ? error.code : "unknown";
    dispatch({ type: "CART_ACTION_FAILED", kind, code });
  }

  const actions = useMemo<RealSessionActions>(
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
      selectCustomerOption: (customerId) => dispatch({ type: "SELECT_CUSTOMER_OPTION", customerId }),
      confirmCustomerSelection: () => dispatch({ type: "CONFIRM_CUSTOMER_SELECTION" }),
      dismissStartError: () => dispatch({ type: "DISMISS_START_ERROR" }),
      startCall: () => {
        dispatch({ type: "START_REQUESTED" });
        const customerId = stateRef.current.selectedCustomerId;
        const ticket = stateRef.current.ticket;
        const auth = ticket ? { ticketToken: ticket.ticketToken } : { testCode: stateRef.current.testCode };
        sessionApi
          .startSession("shop", auth, stateRef.current.analysisConsent, locale)
          .then(async (session) => {
            // Auftrag E5-02 §2: Kunde vor dem eigentlichen Gesprächsstart wählen, dann den
            // Snapshot einmalig laden - erst danach beginnt die ElevenLabs-Verbindung.
            let customerName = "unbekannt";
            let customerSelectFailed = false;
            if (customerId) {
              try {
                const result = await sessionApi.selectCustomer(session.sessionId, session.sessionToken, customerId);
                customerName = result.customer.name;
              } catch {
                customerSelectFailed = true;
              }
            }
            let shopState: ShopStateResponse | null = null;
            try {
              shopState = await sessionApi.getShopState(session.sessionId, session.sessionToken);
            } catch {
              // Wird durch den nächsten entprellten Abruf nachgeladen.
            }
            dispatch({ type: "START_SUCCEEDED", session, shopState, customerSelectFailed });
            // Auftrag E8-14 §1/§2: Verbindungs-Telemetrie ab dem Empfang des Gesprächstokens - der
            // Bezugspunkt für alle "ms seit Token"-Marken dieser Sitzung, plus frischer Watchdog-Zustand.
            firstAgentMessageReportedRef.current = false;
            firstAgentAudioReportedRef.current = false;
            anyAgentOutputEverRef.current = false;
            lastErrorDetailRef.current = null;
            watchdogHandledRef.current = false;
            autoReconnectUsedRef.current = false;
            customerNameRef.current = customerName;
            const reporter = createClientEventReporter({ sessionId: session.sessionId, sessionToken: session.sessionToken }, performance.now());
            eventReporterRef.current = reporter;
            reporter.report("token_received");
            try {
              reporter.report("sdk_start_called");
              startConnectWatchdog();
              await conversationRef.current.startSession({
                conversationToken: session.conversationToken,
                connectionType: "webrtc",
                dynamicVariables: { session_token: session.sessionToken, customer_name: customerName },
              });
              clearConnectWatchdog();
              reporter.report("sdk_start_resolved");
            } catch (error) {
              clearConnectWatchdog();
              const message = error instanceof Error ? error.message : String(error);
              reporter.report("sdk_error", message);
              // Auftrag E12-01 §3: `startSession()` selbst abgelehnt (z. B. `call_initialization_error`)
              // - nie eine Agentenausgabe möglich, immer ein Fehlstart. Ohne dies bliebe `state.phase`
              // bei "active" mit `voiceState` dauerhaft "connecting" stehen (stiller Abbruch).
              // Bewusst NICHT über `endSessionEverywhere()` (das läse `stateRef.current.phase` - knapp
              // nach dem gerade erst dispatchten `START_SUCCEEDED` oben womöglich noch der alte Render-
              // Stand, siehe Test "ein abgelehntes startSession()"): diese Sitzung ist frisch, ohne
              // Warenkorb/Auftrag, also direkt und vollständig beenden.
              reporter.report("start_failed", message);
              endingRef.current = true;
              dispatch({ type: "CONFIRM_END_CALL", reason: "startFailed" });
              void sessionApi.endSession(session.sessionId, session.sessionToken, { startFailed: true });
            }
          })
          .catch((error: unknown) => {
            const code = error instanceof SessionAdapterError ? error.code : "unknown";
            const expiresAt = error instanceof SessionAdapterError ? error.expiresAt : undefined;
            // Auftrag E6-02 §3: 401/410 des Ticketwegs sind Endzustände - das Ticket ist verbraucht,
            // Storage leeren, damit /demo nicht wieder optimistisch Schritt 3 zeigt.
            if (TICKET_TERMINAL_ERROR_CODES.has(code)) {
              writeStoredTicket(null);
              dispatch({ type: "TICKET_INVALIDATED" });
            }
            dispatch({ type: "START_FAILED", code, expiresAt });
          });
      },
      // Auftrag E8-14 §2b: manueller "Erneut verbinden"-Knopf nach einem gescheiterten Neuaufbau -
      // derselbe Weg wie der automatische Versuch, ohne die "einmal automatisch"-Sperre erneut zu setzen.
      retryConnection: () => {
        if (stateRef.current.phase === "active" && stateRef.current.reconnectState === "failed") void attemptReconnect();
      },
      requestEndCall: () => dispatch({ type: "REQUEST_END_CALL" }),
      cancelEndCall: () => dispatch({ type: "CANCEL_END_CALL" }),
      confirmEndCall: () => endSessionEverywhere("manual"),
      endInterruptedSession: () => endSessionEverywhere("manual"),
      endAfterCallSession: () => endAfterCallSession(),
      // Auftrag E5-02b §1: aus afterCall heraus gibt es keine Sprachverbindung mehr, die
      // endSessionEverywhere() beenden könnte - dort läuft "Szenario wechseln" über denselben Pfad
      // wie der Button "Sitzung beenden".
      switchScenario: () => (stateRef.current.phase === "afterCall" ? endAfterCallSession() : endSessionEverywhere("manual")),
      setTab: (tab) => dispatch({ type: "SET_TAB", tab }),
      toggleMic: () => dispatch({ type: "TOGGLE_MIC" }),
      payOrder: () => {
        const session = stateRef.current.session;
        const order = stateRef.current.shopState?.order;
        if (!session || !order) return;
        dispatch({ type: "CART_ACTION_STARTED", kind: "pay" });
        sessionApi
          .payOrder(session.sessionId, session.sessionToken, { orderId: order.id, version: order.version })
          .then(() => {
            dispatch({ type: "CART_ACTION_SETTLED" });
            scheduleShopStateRefresh();
          })
          .catch((error: unknown) => {
            dispatchCartActionFailure("pay", error);
            scheduleShopStateRefresh();
          });
      },
      modifyOrder: () => {
        const session = stateRef.current.session;
        if (!session) return;
        dispatch({ type: "CART_ACTION_STARTED", kind: "modify" });
        sessionApi
          .modifyOrder(session.sessionId, session.sessionToken)
          .then(() => {
            dispatch({ type: "CART_ACTION_SETTLED" });
            scheduleShopStateRefresh();
          })
          .catch((error: unknown) => {
            dispatchCartActionFailure("modify", error);
            scheduleShopStateRefresh();
          });
      },
      requestCancelOrder: () => dispatch({ type: "REQUEST_CANCEL_ORDER" }),
      dismissCancelOrder: () => dispatch({ type: "DISMISS_CANCEL_ORDER" }),
      confirmCancelOrder: () => {
        const session = stateRef.current.session;
        if (!session) return;
        dispatch({ type: "CART_ACTION_STARTED", kind: "cancel" });
        sessionApi
          .cancelOrder(session.sessionId, session.sessionToken)
          .then(() => {
            dispatch({ type: "CART_ACTION_SETTLED" });
            scheduleShopStateRefresh();
          })
          .catch((error: unknown) => {
            dispatchCartActionFailure("cancel", error);
            scheduleShopStateRefresh();
          });
      },
    }),
    [],
  );

  const value = useMemo<RealSessionContextValue>(() => ({ state, actions }), [state, actions]);

  return <RealSessionContext.Provider value={value}>{children}</RealSessionContext.Provider>;
}

export function useRealSession(): RealSessionContextValue {
  const value = useContext(RealSessionContext);
  if (!value) {
    throw new Error("useRealSession() muss innerhalb von RealSessionProvider verwendet werden.");
  }
  return value;
}
