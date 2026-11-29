import type { ShopStateResponse, WorkflowEvent } from "@simeas/shared";
import type { TranslationKey } from "../../i18n";
import type { SessionModeInfo, StartedSession } from "../session/types";
import type { StoredTicket } from "../session/ticketStorage";

/** Minimale Kennung für Sitzungsende/Ereignisstrom - genau das, was in sessionStorage liegt (Auftrag E4-02 §4). */
export interface SessionRef {
  sessionId: string;
  sessionToken: string;
}

/**
 * `session` trägt nach `START_SUCCEEDED` die vollen Felder (inkl.
 * `conversationToken` für den SDK-Aufruf). Nach Wiederherstellung aus
 * sessionStorage sind nur `sessionId`/`sessionToken` bekannt - für
 * `interrupted`/aus Wiederherstellung `ended` genügt das, da dort nie erneut
 * `startSession()` des SDK aufgerufen wird (§4: kein automatischer Neustart).
 */
export type RealSession = SessionRef & Partial<Omit<StartedSession, keyof SessionRef>>;

export type RealTabId = "shop" | "cart" | "flow" | "conversation";
export const REAL_TABS: RealTabId[] = ["shop", "cart", "flow", "conversation"];

/** Sprachvisualisierung, wiederverwendet dieselben fünf Zustände wie die Mock-Demo (VoiceStage-Props). */
export type VoiceVisualState = "idle" | "connecting" | "listening" | "speaking" | "ended";

export type MicCheckError = "denied" | "no-device" | "other";

export type StartFlowStep =
  | "loading"
  | "unavailable"
  | "testCode"
  | "micCheck"
  | "privacy"
  | "customer"
  | "ready"
  | "connecting";

/**
 * `"agent"`: der Agent hat aufgelegt (SDK-`onDisconnect` mit `reason:"agent"`), Auftrag E5-02 §1.
 * `"operatorStopped"`: Notstopp durch den Betreiber (SSE `session.terminated`), Auftrag E7-01 §3.
 * `"startFailed"` (Auftrag E12-01 §3): die Verbindung brach ab (SDK-`onDisconnect`/-`onError`
 * oder ein abgelehntes `startSession()`), bevor je eine Agentenausgabe eintraf - zeigt die
 * Besuchermeldung "vorübergehend nicht verfügbar" statt der normalen Ergebnisübersicht und bucht
 * 0 Ticketminuten (`sessionApi.endSession(..., { startFailed: true })`).
 */
export type CallEndReason = "manual" | "timeUp" | "connectionLost" | "agent" | "operatorStopped" | "startFailed";

export interface RealTranscriptLine {
  id: string;
  speaker: "agent" | "visitor";
  text: string;
}

/** Produktempfehlung aus der `shop_cart`-Toolantwort (Konzept §15.3, Auftrag E5-03 §1). */
export interface RealRecommendation {
  sku: string;
  reason: string;
}

/** Letztes Ergebnis von `shop_open_complaint` (Auftrag E8-12 §2/§4, B-01). */
export interface RealComplaintResult {
  complaintRef: string;
  category: string;
  customerWish: string;
  priority: "normal" | "high";
  status: "open" | "escalated";
  callbackPromise: string | null;
}

/** Letztes Ergebnis von `shop_notify_restock` (Auftrag E8-12 §3/§4, B-02). */
export interface RealRestockNotification {
  notificationRef: string;
  sku: string;
  quantity: number;
  expectedAt: string | null;
  channel: "rueckruf" | "email";
}

export type CartActionKind = "pay" | "modify" | "cancel";

/** Ergebnis der zuletzt versuchten Warenkorb-/Auftragsaktion (Auftrag E5-02 §4). */
export interface CartActionState {
  kind: CartActionKind;
  status: "pending" | "error";
  errorCode?: string;
}

export interface RealSessionState {
  /** `null` bis `GET /api/session/mode` beantwortet ist. */
  modeInfo: SessionModeInfo | null;
  modeLoadFailed: boolean;

  /**
   * Aus `sessionStorage` übernommenes, noch gültiges Ticket (Auftrag E6-02 §1/§3): auf `/demo`
   * eingelöst, hier nur gelesen/mitgeführt. `null` = Testcode-Weg (`state.testCode`). Bleibt auch
   * nach Sitzungsende gesetzt, damit `RealResultSummary` das Restbudget abfragen kann.
   */
  ticket: StoredTicket | null;

  /** Vorgeschaltete Schritte vor dem eigentlichen Gespräch (Auftrag E4-02 §2, E5-02 §2). Nur relevant, solange `phase === "start"`. */
  startStep: StartFlowStep;
  testCode: string;
  micError: MicCheckError | null;
  privacyAccepted: boolean;
  /**
   * Freiwillige Einwilligung zur Qualitätsanalyse (Auftrag E7-03 §1, Konzept §5 Punkt 5/§8):
   * standardmäßig NICHT gesetzt, ausdrücklich getrennt von der Mikrofonfreigabe/`privacyAccepted`
   * (die ist keine Einwilligung). Geht mit `POST /api/session/start` mit.
   */
  analysisConsent: boolean;
  /** Kundenwahl vor Gesprächsstart (Auftrag E5-02 §2): `null` = „Ohne Kundenkonto“ bewusst gewählt oder noch offen. */
  selectedCustomerId: string | null;
  /** Nur sichtbar, aber nicht blockierend (404/409 bei `POST .../shop/customer` während des Starts, Auftrag E5-02 §2). */
  customerSelectFailed: boolean;
  startErrorCode: string | null;
  /** Nur bei `startErrorCode === "session_active"` (Auftrag E4-03 §3): Ablaufzeitpunkt der blockierenden Sitzung. */
  startErrorExpiresAt: string | null;

  /**
   * Haupt-Sitzungsphase. `afterCall` (Auftrag E5-02b §1): Sprachverbindung ist beendet, die
   * Backend-Sitzung bleibt aber aktiv, weil laut letztem `shopState` ein Auftrag `payment_pending`
   * oder ein nicht leerer Warenkorb existiert - Demo-Zahlung/Stornierung bleiben über die
   * Oberfläche möglich, bevor `END_AFTERCALL_SESSION` endgültig nach `ended` wechselt.
   */
  phase: "start" | "interrupted" | "active" | "afterCall" | "ended";

  session: RealSession | null;
  remainingSeconds: number;

  connectionStatus: "disconnected" | "connecting" | "connected";
  voiceState: VoiceVisualState;
  micMuted: boolean;
  sseReconnecting: boolean;
  sseFatalError: boolean;

  /**
   * Auftrag E8-14 §2: Watchdog-/Neuaufbau-Zustand der Sprachverbindung. `"reconnecting"` zeigt
   * den ruhigen Hinweis „Die Verbindung wird neu aufgebaut …“ (automatisch, einmal je hängender
   * Verbindung); `"failed"` zeigt zusätzlich den Knopf „Erneut verbinden“ neben dem bestehenden
   * Beenden-Weg.
   */
  reconnectState: "none" | "reconnecting" | "failed";

  events: WorkflowEvent[];
  transcript: RealTranscriptLine[];
  highlightedSkus: string[];
  /** SKUs, die aktuell im Warenkorb liegen (Auftrag E5-02 §3), aus `shopState` abgeleitet für schnellen Zugriff in der Shop-Ansicht. */
  lastToolErrorMessage: string | null;
  /**
   * Statuszeilentext aus der letzten erfolgreichen Toolantwort von `shop_customer_context`/
   * `shop_cart`/`shop_cart_get`/`shop_order` (Auftrag E5-02b §4), z. B. "Position hinzugefügt: 3×
   * Luna Stuhl". Wird bei jedem neuen `WORKFLOW_EVENT` wieder gelöscht, sodass die generische
   * SSE-Statuszeile (`realShop.status.lastEvent`) für den jeweils nächsten Schritt wieder greift.
   */
  toolStatusMessage: string | null;

  /** Maßgeblicher Server-Snapshot (Auftrag E5-02: Quelle der Wahrheit für Kunde/Warenkorb/Auftrag/Katalog). */
  shopState: ShopStateResponse | null;
  /** Slot für Zusatzangebote aus einer Toolantwort (`recommendations`, kommt erst mit E5-03); leer = ausgeblendet. */
  recommendations: RealRecommendation[];
  /** Letztes Ergebnis von `shop_open_complaint` (Auftrag E8-12 §2/§4); `null` = noch keine Reklamation in dieser Sitzung. */
  lastComplaint: RealComplaintResult | null;
  /** Letztes Ergebnis von `shop_notify_restock` (Auftrag E8-12 §3/§4); `null` = noch keine Benachrichtigung in dieser Sitzung. */
  lastRestockNotification: RealRestockNotification | null;
  cartAction: CartActionState | null;
  cancelConfirmPending: boolean;

  endConfirmPending: boolean;
  endReason: CallEndReason | null;

  activeTab: RealTabId;
}

export type RealSessionAction =
  | { type: "MODE_LOADED"; modeInfo: SessionModeInfo; ticket: StoredTicket | null }
  | { type: "MODE_LOAD_FAILED" }
  | { type: "TICKET_INVALIDATED" }
  | { type: "RESTORE_NONE" }
  | { type: "RESTORE_ACTIVE"; session: SessionRef; remainingSeconds: number }
  | { type: "RESTORE_ENDED"; session: SessionRef; events: WorkflowEvent[] }
  | { type: "SET_TEST_CODE"; value: string }
  | { type: "SUBMIT_TEST_CODE" }
  | { type: "MIC_CHECK_OK" }
  | { type: "MIC_CHECK_FAILED"; reason: MicCheckError }
  | { type: "RETRY_MIC_CHECK" }
  | { type: "ACCEPT_PRIVACY" }
  | { type: "SET_ANALYSIS_CONSENT"; value: boolean }
  | { type: "SELECT_CUSTOMER_OPTION"; customerId: string | null }
  | { type: "CONFIRM_CUSTOMER_SELECTION" }
  | { type: "START_REQUESTED" }
  | { type: "START_SUCCEEDED"; session: StartedSession; shopState: ShopStateResponse | null; customerSelectFailed: boolean }
  | { type: "START_FAILED"; code: string; expiresAt?: string }
  | { type: "DISMISS_START_ERROR" }
  | { type: "SDK_CONNECTED" }
  | { type: "SDK_ERROR"; message: string }
  | { type: "SDK_MODE_CHANGED"; mode: "speaking" | "listening" }
  | { type: "SDK_MESSAGE"; speaker: "agent" | "visitor"; text: string }
  | { type: "RECONNECT_STARTED" }
  | { type: "RECONNECT_SUCCEEDED" }
  | { type: "RECONNECT_FAILED" }
  | { type: "TOOL_RESULT_HIGHLIGHT"; skus: string[] }
  | { type: "TOOL_RECOMMENDATIONS"; recommendations: RealRecommendation[] }
  | { type: "TOOL_STATUS_MESSAGE"; message: string }
  | { type: "TOOL_COMPLAINT_RESULT"; result: RealComplaintResult }
  | { type: "TOOL_RESTOCK_RESULT"; result: RealRestockNotification }
  | { type: "WORKFLOW_EVENT"; event: WorkflowEvent }
  | { type: "TOOL_FAILED"; message: string }
  | { type: "SHOP_STATE_LOADED"; shopState: ShopStateResponse }
  | { type: "CART_ACTION_STARTED"; kind: CartActionKind }
  | { type: "CART_ACTION_SETTLED" }
  | { type: "CART_ACTION_FAILED"; kind: CartActionKind; code: string }
  | { type: "REQUEST_CANCEL_ORDER" }
  | { type: "DISMISS_CANCEL_ORDER" }
  | { type: "TIME_TICK" }
  | { type: "TIME_RESYNC"; remainingSeconds: number }
  | { type: "SSE_OPEN" }
  | { type: "SSE_RECONNECTING" }
  | { type: "SSE_FATAL_ERROR" }
  | { type: "REQUEST_END_CALL" }
  | { type: "CANCEL_END_CALL" }
  | { type: "CONFIRM_END_CALL"; reason: CallEndReason }
  | { type: "END_INTERRUPTED_SESSION"; reason: CallEndReason }
  | { type: "END_AFTERCALL_SESSION" }
  | { type: "SET_TAB"; tab: RealTabId }
  | { type: "TOGGLE_MIC" };

export const START_ERROR_MESSAGE_KEYS: Record<string, TranslationKey> = {
  invalid_test_code: "realShop.startError.invalidTestCode",
  session_active: "realShop.startError.sessionActive",
  ticket_pending: "realShop.startError.ticketPending",
  elevenlabs_error: "realShop.startError.elevenlabsError",
  elevenlabs_unreachable: "realShop.startError.elevenlabsError",
  bad_request: "realShop.startError.badRequest",
  network_error: "realShop.startError.networkError",
  // Auftrag E6-02 §3: 401/410 des Ticketwegs sind Endzustände (kein erneuter Start mit diesem
  // Ticket möglich) - eigener Text samt "Zurück zum Zugang"-Aktion statt erneutem "Gespräch starten".
  ticket_invalid: "realShop.startError.ticketInvalid",
  ticket_expired: "realShop.startError.ticketExpired",
  ticket_exhausted: "realShop.startError.ticketExhausted",
  // 503 des globalen Betriebsschutzes (Auftrag E6-01 §6) - vorübergehend, "Gespräch starten" bleibt nutzbar.
  maintenance: "realShop.startError.maintenance",
  capacity: "realShop.startError.capacity",
  quota: "realShop.startError.quota",
  // Auftrag E12-01 §2: ElevenLabs-Guthaben unter der Sperrschwelle - dieselbe Besuchermeldung wie
  // bei einem Fehlstart nach Gesprächsbeginn (siehe realShop.startFailed.body).
  service_unavailable_credits: "realShop.startError.credits",
  scenario_disabled: "realShop.startError.scenarioDisabled",
  unknown: "realShop.startError.unknown",
};

/** Auftrag E6-02 §3: nach diesen Codes ist das Ticket endgültig ungültig - Storage leeren, zurück zu Schritt 1. */
export const TICKET_TERMINAL_ERROR_CODES = new Set(["ticket_invalid", "ticket_expired", "ticket_exhausted"]);

/** Auftrag E5-02 §4: Fehlercodes der Zahlungs-/Auftragsrouten, textlich nach Konzept §15.4. */
export const CART_ACTION_ERROR_MESSAGE_KEYS: Record<string, TranslationKey> = {
  no_pending_order: "realShop.cart.pay.alreadySettled",
  order_not_found: "realShop.cart.pay.alreadySettled",
  not_pending: "realShop.cart.pay.alreadySettled",
  order_mismatch: "realShop.cart.pay.outdated",
  version_mismatch: "realShop.cart.pay.outdated",
  amount_mismatch: "realShop.cart.pay.unavailable",
  payment_rejected: "realShop.cart.pay.unavailable",
  payment_unavailable: "realShop.cart.pay.unavailable",
  not_modifiable: "realShop.cart.orderAction.notPossible",
  not_cancellable: "realShop.cart.orderAction.notPossible",
  network_error: "realShop.cart.orderAction.networkError",
  unknown: "realShop.cart.orderAction.networkError",
};
