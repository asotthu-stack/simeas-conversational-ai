import type { KnowledgeSearchResult, ServiceAppointmentView, ServiceSlotView } from "@simeas/shared";
import type { ServiceSessionState } from "../../session/types";

/** Letzte Antwort von `service_find_slots` (Auftrag E8-04 §4) - eine reine Angebotsliste, keine Reservierung. */
export interface SupportOfferedSlots {
  slots: ServiceSlotView[];
  priceEur: number;
  durationMinutes: number;
  message: string;
}

/** Letzte Antwort von `service_commit_appointment` (Auftrag E8-04 §3/§4): Vorher/Nachher einer Buchung/Umbuchung. */
export interface SupportCommitResult {
  ok: boolean;
  message: string;
  /** Aus `knownAppointments` VOR diesem Aufruf (Auftrag E8-04 §3: "alter und neuer Termin lesbar gegenübergestellt") - `null` bei einer Neubuchung ohne bekannten Vorgängertermin. */
  before: ServiceAppointmentView | null;
  after: ServiceAppointmentView | null;
  freeOfCharge?: boolean;
  priceEur?: number;
  orderRef?: string;
  caseId?: string;
}

/** Letzte Antwort von `service_open_case` (Auftrag E8-04 §4): Ticketkarte mit Kennung/Status/nächstem Schritt. */
export interface SupportCaseResult {
  ok: boolean;
  message: string;
  caseId?: string;
  eligible?: boolean;
  reason?: string;
  allowedServiceKind?: string;
}

/**
 * `RealScenarioSessionState.scenarioData` für `support` (Auftrag E8-04 §2/§3/§4). `service` ist die
 * maßgebliche, über `GET .../support/state` geladene Quelle für "Vorgänge"/"Termine" (Autorität
 * bleibt das Backend, Briefing §0.3) - die übrigen Felder sind ephemere Werkzeugantwort-Karten, die
 * so nur aus `onAgentToolResponse` entstehen (keine eigene Route liefert z. B. eine reine
 * Angebotsliste). `knownAppointments` (Schlüssel: `orderRef`/`caseId`) hält den zuletzt aus einer
 * Werkzeugantwort bekannten Termin fest, ausschließlich um bei der nächsten Buchung/Umbuchung ein
 * korrektes "Vorher" zu bestimmen, ohne auf einen zeitlich unsicheren SSE-Aktualisierungslauf
 * angewiesen zu sein (Werkzeugantworten treffen in Aufrufreihenfolge ein, ein SSE-Push nicht
 * zwingend).
 */
export interface SupportScenarioData {
  service: ServiceSessionState | null;
  knownAppointments: Record<string, ServiceAppointmentView | null>;
  offeredSlots: SupportOfferedSlots | null;
  knowledgeResult: KnowledgeSearchResult | null;
  lastCommit: SupportCommitResult | null;
  lastCase: SupportCaseResult | null;
}

export const EMPTY_SUPPORT_DATA: SupportScenarioData = {
  service: null,
  knownAppointments: {},
  offeredSlots: null,
  knowledgeResult: null,
  lastCommit: null,
  lastCase: null,
};

/** `state.scenarioData` ist bewusst `unknown` im generischen Rahmen (Auftrag E8-04 §2) - dieser Cast lebt ausschließlich in den `support`-eigenen Dateien. */
export function asSupportData(data: unknown): SupportScenarioData {
  return (data as SupportScenarioData | null) ?? EMPTY_SUPPORT_DATA;
}
