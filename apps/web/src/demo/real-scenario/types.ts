import type { ReleasedWebLanguage, RoleListDemoIdentity, ScenarioId, WorkflowEvent } from "@simeas/shared";
import type { ComponentType } from "react";
import type { TranslationKey } from "../../i18n";
import type { RoleListItem, SessionModeInfo, SessionRole, StartedSession } from "../session/types";
import type { StoredTicket } from "../session/ticketStorage";

/** Die Szenarien, die diesen generischen Rahmen nutzen (Auftrag E8-02 §3, `emotive` seit E15-04a) - der Shop behält `RealShopFlow`. */
export type GenericScenarioId = Exclude<ScenarioId, "shop">;

export interface SessionRef {
  sessionId: string;
  sessionToken: string;
}

export type RealScenarioSession = SessionRef & Partial<Omit<StartedSession, keyof SessionRef>>;

export type VoiceVisualState = "idle" | "connecting" | "listening" | "speaking" | "ended";
export type MicCheckError = "denied" | "no-device" | "other";

export type ScenarioStartFlowStep = "loading" | "unavailable" | "testCode" | "micCheck" | "privacy" | "role" | "ready" | "connecting";

/**
 * Wie `demo/real/types.ts` `CallEndReason` (Auftrag E4-02/E5-02 §1, E7-01 §3, E12-01 §3) -
 * derselbe Begriffsraum für beide Flows.
 */
export type CallEndReason = "manual" | "timeUp" | "connectionLost" | "agent" | "operatorStopped" | "startFailed";

export interface RealTranscriptLine {
  id: string;
  speaker: "agent" | "visitor";
  text: string;
}

/** Fest vorhandene Reiter jedes generischen Szenarios (Briefing §4.4: "plus 'Ablauf' und 'Gespräch'"). */
export type FixedScenarioTabId = "flow" | "conversation";

/** Beobachtete Gesprächsereignisse (Auftrag E15-04b §2) - siehe `RealScenarioSessionState.observations`. */
export interface ConversationObservations {
  interruptions: number;
  pausesWaited: number;
}

/** Sitzungszustand des generischen Rahmens - unabhängig von der Fachdomäne der Szenario-Definition. */
export interface RealScenarioSessionState {
  scenario: GenericScenarioId;

  modeInfo: SessionModeInfo | null;
  modeLoadFailed: boolean;
  ticket: StoredTicket | null;

  startStep: ScenarioStartFlowStep;
  testCode: string;
  micError: MicCheckError | null;
  privacyAccepted: boolean;
  analysisConsent: boolean;

  /** `null` = noch nicht geladen; `[]` = Szenario freigeschaltet, aber (noch) ohne geseedete Rollen. */
  roles: RoleListItem[] | null;
  rolesLoadFailed: boolean;
  selectedRoleId: string | null;
  /** Nur `emotive` (Auftrag E15-04a): Demo-Identität aus der Startkartenliste, `null` solange unbekannt/nicht vorhanden. */
  demoIdentity: RoleListDemoIdentity | null;
  /** Nur `emotive` (Auftrag E15-04a): Erkennungstest - Spielhinweis nicht an den Agenten geben. Vorgabe: aus. */
  hideHintFromAgent: boolean;

  startErrorCode: string | null;
  startErrorExpiresAt: string | null;

  /**
   * `afterCall` existiert architektonisch (Auftrag E8-02 §3, analog Auftrag E5-02b), wird aber von
   * keiner heutigen Szenario-Definition ausgelöst, solange E8-04/06/08 keine Fachdaten liefern -
   * `scenarioDefinitions.ts` `hasOpenBusiness` entscheidet, ob eine Sitzung nach Gesprächsende offen bleibt.
   */
  phase: "start" | "interrupted" | "active" | "afterCall" | "ended";

  session: RealScenarioSession | null;
  role: SessionRole | null;
  roleLocked: boolean;
  remainingSeconds: number;

  connectionStatus: "disconnected" | "connecting" | "connected";
  voiceState: VoiceVisualState;
  micMuted: boolean;
  sseReconnecting: boolean;
  sseFatalError: boolean;

  /** Wie `demo/real/types.ts` `reconnectState` (Auftrag E8-14 §2) - derselbe Watchdog-/Neuaufbau-Begriffsraum für beide Flows. */
  reconnectState: "none" | "reconnecting" | "failed";

  events: WorkflowEvent[];
  transcript: RealTranscriptLine[];
  lastToolErrorMessage: string | null;
  toolStatusMessage: string | null;

  endConfirmPending: boolean;
  endReason: CallEndReason | null;

  activeTab: string;

  /**
   * Nur `emotive` (Auftrag E15-04b §2): tatsächlich eingetretene, clientseitig beobachtete
   * Gesprächsereignisse - ausschließlich Zähler, keine Ableitung. `interruptions` = Zahl der vom
   * Sprach-SDK gemeldeten Unterbrechungen, `pausesWaited` = Zahl der Antworten, die mehr als vier
   * Sekunden nach Ende der Nutzeräußerung begannen. Beide starten bei 0.
   */
  observations: ConversationObservations;

  /**
   * Opake, szenario-eigene Fachdaten (Auftrag E8-04 §2/§3, E8-02-Bericht Restpunkt 2): der
   * generische Rahmen kennt ihre Form nicht - nur `ScenarioDefinition.loadScenarioData`/
   * `onToolResponse` füllen und lesen sie, die jeweilige View liest sie über einen eigenen,
   * szenariospezifischen Type-Cast (wie `state.role` für die generische Rollenkarte, aber ohne
   * dass techsupport/hotel-Ansichten die Form der Service-Daten kennen müssten).
   */
  scenarioData: unknown;
}

export type RealScenarioSessionAction =
  // Auftrag E10-02a: `locale` bestimmt, ob dieses Szenario in DIESER Sprache startbar ist
  // (`modeInfo.scenarios[scenario].languages[locale]`) - dieselbe Prüfung wie die Startkarten auf
  // `/demo`/`/en/demo` (defensiv, falls diese Seite direkt verlinkt wurde).
  | { type: "MODE_LOADED"; modeInfo: SessionModeInfo; ticket: StoredTicket | null; locale: ReleasedWebLanguage }
  | { type: "MODE_LOAD_FAILED" }
  | { type: "TICKET_INVALIDATED" }
  | { type: "RESTORE_NONE" }
  | { type: "RESTORE_ACTIVE"; session: SessionRef; remainingSeconds: number; role: SessionRole | null; roleLocked: boolean }
  | { type: "RESTORE_ENDED"; session: SessionRef; events: WorkflowEvent[] }
  | { type: "SET_TEST_CODE"; value: string }
  | { type: "SUBMIT_TEST_CODE" }
  | { type: "MIC_CHECK_OK" }
  | { type: "MIC_CHECK_FAILED"; reason: MicCheckError }
  | { type: "RETRY_MIC_CHECK" }
  | { type: "ACCEPT_PRIVACY" }
  | { type: "SET_ANALYSIS_CONSENT"; value: boolean }
  | { type: "ROLES_LOADED"; roles: RoleListItem[]; demoIdentity?: RoleListDemoIdentity }
  | { type: "ROLES_LOAD_FAILED" }
  | { type: "SELECT_ROLE_OPTION"; roleId: string | null }
  | { type: "SET_HIDE_HINT_FROM_AGENT"; value: boolean }
  | { type: "CONFIRM_ROLE_SELECTION" }
  | { type: "START_REQUESTED" }
  | { type: "START_SUCCEEDED"; session: StartedSession; role: SessionRole }
  | { type: "START_FAILED"; code: string; expiresAt?: string }
  | { type: "DISMISS_START_ERROR" }
  | { type: "SDK_CONNECTED" }
  | { type: "SDK_ERROR"; message: string }
  | { type: "SDK_MODE_CHANGED"; mode: "speaking" | "listening" }
  | { type: "SDK_MESSAGE"; speaker: "agent" | "visitor"; text: string }
  | { type: "RECONNECT_STARTED" }
  | { type: "RECONNECT_SUCCEEDED" }
  | { type: "RECONNECT_FAILED" }
  | { type: "TOOL_STATUS_MESSAGE"; message: string }
  | { type: "WORKFLOW_EVENT"; event: WorkflowEvent }
  | { type: "TOOL_FAILED"; message: string }
  | { type: "TIME_TICK" }
  | { type: "TIME_RESYNC"; remainingSeconds: number }
  | { type: "SSE_OPEN" }
  | { type: "SSE_RECONNECTING" }
  | { type: "SSE_FATAL_ERROR" }
  | { type: "REQUEST_END_CALL" }
  | { type: "CANCEL_END_CALL" }
  | { type: "CONFIRM_END_CALL"; reason: CallEndReason; keepAlive: boolean }
  | { type: "END_INTERRUPTED_SESSION"; reason: CallEndReason; keepAlive: boolean }
  | { type: "END_AFTERCALL_SESSION" }
  | { type: "OBSERVE_INTERRUPTION" }
  | { type: "OBSERVE_PAUSE_WAITED" }
  | { type: "SET_TAB"; tab: string }
  | { type: "TOGGLE_MIC" }
  | { type: "APPLY_DEV_STATE"; state: DevScenarioState; devRole?: string }
  | { type: "SCENARIO_DATA"; data: unknown };

/** Wie `demo/real/types.ts` `START_ERROR_MESSAGE_KEYS` - dieselben Codes, generische Texte statt Shop-Wortlaut. */
export const START_ERROR_MESSAGE_KEYS: Record<string, TranslationKey> = {
  invalid_test_code: "realScenario.startError.invalidTestCode",
  session_active: "realScenario.startError.sessionActive",
  ticket_pending: "realScenario.startError.ticketPending",
  elevenlabs_error: "realScenario.startError.elevenlabsError",
  elevenlabs_unreachable: "realScenario.startError.elevenlabsError",
  bad_request: "realScenario.startError.badRequest",
  network_error: "realScenario.startError.networkError",
  ticket_invalid: "realScenario.startError.ticketInvalid",
  ticket_expired: "realScenario.startError.ticketExpired",
  ticket_exhausted: "realScenario.startError.ticketExhausted",
  maintenance: "realScenario.startError.maintenance",
  capacity: "realScenario.startError.capacity",
  quota: "realScenario.startError.quota",
  // Auftrag E12-01 §2: siehe demo/real/types.ts START_ERROR_MESSAGE_KEYS.
  service_unavailable_credits: "realScenario.startError.credits",
  scenario_disabled: "realScenario.startError.scenarioDisabled",
  scenario_unavailable: "realScenario.startError.scenarioDisabled",
  role_select_failed: "realScenario.startError.roleSelectFailed",
  unknown: "realScenario.startError.unknown",
};

export const TICKET_TERMINAL_ERROR_CODES = new Set(["ticket_invalid", "ticket_expired", "ticket_exhausted"]);

/** Auftrag E8-02 §6: Mock-Zustände für den Entwicklungs-/Vorschau-Modus des generischen Rahmens. */
export type DevScenarioState = "none" | "roleSelected" | "active" | "afterCall" | "ended";
export const DEV_SCENARIO_STATES: DevScenarioState[] = ["none", "roleSelected", "active", "afterCall", "ended"];

/** Ergebniszeile in `ScenarioResultSummary` (Auftrag E8-02 §4). */
export interface ScenarioResultLine {
  id: string;
  label: string;
  detail?: string;
}

export interface ScenarioResultData {
  /** "bestätigt"/"erledigt" - gesicherte Ergebnisse. */
  confirmed: ScenarioResultLine[];
  /** "angefragt"/"weitergegeben" - offene Anfragen, noch keine Zusage. */
  pending: ScenarioResultLine[];
  /** Fehlgeschlagene Schritte (Auftrag §4.4: getrennt ausgewiesen, nie mit Erfolg vermischt). */
  failed: ScenarioResultLine[];
}

/** Inhalt der Postausgangskarte (Auftrag E8-02 §4, Briefing §0.3: "Demo-Bestätigung - nicht versendet"). */
export interface OutboxCardData {
  subject: string;
  recipient: string;
  body: string;
}

/** Props-Vertrag der beiden szenariospezifischen Hauptansichten - bewusst leer, wie die bestehenden Shop-Ansichten lesen sie ihren Zustand direkt über `useRealScenarioSession()`. */
export type ScenarioViewComponent = ComponentType;

export interface ScenarioTabDef {
  id: string;
  labelKey: TranslationKey;
  View: ScenarioViewComponent;
}

/**
 * Eine ausgewertete Werkzeugantwort des Agenten (Auftrag E8-02-Bericht Restpunkt 2, E8-04 §4):
 * `fullResult` ist der noch unverarbeitete `full_tool_result`-JSON-Text der ElevenLabs-SDK-
 * Nutzlast (`onAgentToolResponse`), fehlt bei der schlanken Nachricht ohne vollständige Nutzlast.
 */
export interface ScenarioToolResponseProps {
  toolName: string;
  isError: boolean;
  fullResult?: string;
}

/**
 * Registrierungsvertrag für E8-04/06/08 (Auftrag E8-02 §3/§9): eine Szenario-Definition liefert
 * genau zwei fachliche Hauptansichten (Briefing §4.4: "höchstens zwei"), eine Zuordnung von
 * `WorkflowEvent`s auf die Ergebnisübersicht, und optional eine Postausgangskarte/offene-Geschäft-
 * Prüfung. Alles andere (Voice Stage, Ticket, Datenschutz, Rollenwahl, Restzeit, Ablauf, Gespräch,
 * SSE) liefert der Rahmen selbst.
 */
export interface ScenarioDefinition {
  scenario: GenericScenarioId;
  /** Genau zwei Einträge (Briefing §4.4). */
  tabs: [ScenarioTabDef, ScenarioTabDef];
  /** Leitet die Ergebnisübersicht aus dem Sitzungszustand ab; Standard: generische Ableitung aus `state.events`. */
  resultMapper?: (state: RealScenarioSessionState) => ScenarioResultData;
  /** Zusätzliche, über die generischen Schritt-IDs hinausgehende Ablauf-Labels (z. B. künftige `service_*`-Werkzeuge). */
  stepLabelKeys?: Record<string, TranslationKey>;
  /** `true`, solange nach Gesprächsende noch unerledigtes Geschäft besteht (Auftrag E5-02b-Muster) - Standard: `false`. */
  hasOpenBusiness?: (state: RealScenarioSessionState) => boolean;
  /** Text für `ScenarioAfterCallBanner`, solange `hasOpenBusiness` zutrifft - Standard: generischer Hinweis. */
  afterCallMessage?: (state: RealScenarioSessionState) => string;
  /** Liefert die Postausgangskarte, sobald eine Demo-Bestätigung vorliegt - Standard: keine Karte. */
  outboxMapper?: (state: RealScenarioSessionState) => OutboxCardData | null;

  /**
   * Lädt/aktualisiert `state.scenarioData` (Auftrag E8-04 §2, E8-02-Bericht Restpunkt 2) - Standard:
   * keine Fachdaten, `scenarioData` bleibt `null`. Läuft entprellt (max. 1 Abruf/s, wie
   * `scheduleShopStateRefresh` beim Shop), ausgelöst direkt nach Sitzungsstart/-wiederherstellung
   * und erneut bei jedem bestätigten `WorkflowEvent`, dessen `stepId` in `dataRefreshStepIds` steht.
   */
  loadScenarioData?: (session: SessionRef, previous: unknown) => Promise<unknown>;
  /** `WorkflowEvent.stepId`s, die nach `succeeded`/`failed` einen erneuten `loadScenarioData`-Aufruf auslösen. */
  dataRefreshStepIds?: Set<string>;
  /**
   * Wertet eine Werkzeugantwort des Agenten aus (reiner Reducer über den vorherigen
   * `scenarioData`-Stand) - für Karten, die nur aus der Toolantwort selbst entstehen (z. B.
   * angebotene Slots, Quellenkarte), nicht aus dem Sitzungsstand. `undefined` = keine Änderung.
   */
  onToolResponse?: (previous: unknown, response: ScenarioToolResponseProps) => unknown;
}
