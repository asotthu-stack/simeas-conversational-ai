import type { KnowledgeSearchResult, TechCallbackSlotView, TechDiagnosticView } from "@simeas/shared";
import type { TechSessionState } from "../../session/types";

/** Ergebniskarte eines der drei zustandsändernden Werkzeuge (Auftrag E8-06 §1) - `message` kommt bereits als verständlicher deutscher Text vom Backend (`apps/api/src/routes/internal.ts`), nie ein Rohfehlercode. */
export interface TechActionResult {
  ok: boolean;
  message: string;
}

/** Letzte Antwort von `tech_find_callback_slots` bei Erfolg (Auftrag E8-05 §7.6). */
export interface TechOfferedCallbackSlots {
  slots: TechCallbackSlotView[];
  message: string;
}

/** Letzte Antwort von `tech_find_callback_slots` ohne Treffer - Hinweis und Ausweichtermine getrennt (Auftrag E8-06 §1). */
export interface TechCallbackNotFound {
  message: string;
  alternatives: TechCallbackSlotView[];
}

/**
 * `RealScenarioSessionState.scenarioData` für `techsupport` (Auftrag E8-06 §1). `tech` ist die
 * maßgebliche, über `GET .../techsupport/state` geladene Quelle für "System"/"Diagnose" (Autorität
 * bleibt das Backend, Briefing §0.3) - die übrigen Felder sind ephemere Werkzeugantwort-Karten
 * (analog `SupportScenarioData`). `lastDiagnostic` ist bewusst getrennt von `tech.diagnostics`:
 * eine sofortige Rückmeldung aus der Werkzeugantwort selbst, sichtbar bis der nächste `state`-Abruf
 * (ausgelöst durch das zugehörige `WorkflowEvent`) denselben Befund in der amtlichen Liste zeigt.
 */
export interface TechScenarioData {
  tech: TechSessionState | null;
  knowledgeResult: KnowledgeSearchResult | null;
  lastDiagnostic: TechDiagnosticView | null;
  offeredCallbackSlots: TechOfferedCallbackSlots | null;
  callbackNotFound: TechCallbackNotFound | null;
  lastRestart: TechActionResult | null;
  lastTicket: TechActionResult | null;
  lastCallback: TechActionResult | null;
}

export const EMPTY_TECH_DATA: TechScenarioData = {
  tech: null,
  knowledgeResult: null,
  lastDiagnostic: null,
  offeredCallbackSlots: null,
  callbackNotFound: null,
  lastRestart: null,
  lastTicket: null,
  lastCallback: null,
};

/** `state.scenarioData` ist bewusst `unknown` im generischen Rahmen (Auftrag E8-02 §2) - dieser Cast lebt ausschließlich in den `techsupport`-eigenen Dateien. */
export function asTechData(data: unknown): TechScenarioData {
  return (data as TechScenarioData | null) ?? EMPTY_TECH_DATA;
}
