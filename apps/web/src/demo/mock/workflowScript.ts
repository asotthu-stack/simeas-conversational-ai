import type { TranslationKey } from "../../i18n";

/**
 * Beispiel-Workflowlauf nach Konzept §16.1: „Anfrage geprüft“ → „Kunde
 * gefunden“ → „Bestand gelesen“ → „Ware reserviert“ → „Warenkorb
 * aktualisiert“. Wird ausschließlich abgespielt, wenn der Besucher „Beispiel-
 * ablauf abspielen“ auswählt (nie automatisch, siehe DemoShell/SessionContext).
 */
export interface ExampleWorkflowStep {
  stepId: string;
  labelKey: TranslationKey;
  productId?: string;
  quantity?: number;
  noteKey?: TranslationKey;
}

export const EXAMPLE_WORKFLOW_STEPS: ExampleWorkflowStep[] = [
  {
    stepId: "anfrage-geprueft",
    labelKey: "shop.flow.step.requestChecked",
    noteKey: "shop.flow.step.requestChecked.detail",
  },
  {
    stepId: "kunde-gefunden",
    labelKey: "shop.flow.step.customerFound",
    noteKey: "shop.flow.step.customerFound.detail",
  },
  {
    stepId: "bestand-gelesen",
    labelKey: "shop.flow.step.stockRead",
    productId: "luna-stuhl",
    noteKey: "shop.flow.step.stockRead.detail",
  },
  {
    stepId: "ware-reserviert",
    labelKey: "shop.flow.step.itemReserved",
    productId: "luna-stuhl",
    quantity: 2,
  },
  {
    stepId: "warenkorb-aktualisiert",
    labelKey: "shop.flow.step.cartUpdated",
    productId: "luna-stuhl",
    quantity: 2,
  },
];

export interface ExampleTranscriptLine {
  /** Index des Schritts (EXAMPLE_WORKFLOW_STEPS), nach dessen Abschluss die Zeile erscheint; -1 = vor dem ersten Schritt. */
  afterStepIndex: number;
  speaker: "agent" | "visitor";
  textKey: TranslationKey;
}

export const EXAMPLE_TRANSCRIPT: ExampleTranscriptLine[] = [
  { afterStepIndex: -1, speaker: "agent", textKey: "shop.transcript.line1" },
  { afterStepIndex: -1, speaker: "visitor", textKey: "shop.transcript.line2" },
  { afterStepIndex: 1, speaker: "agent", textKey: "shop.transcript.line3" },
  { afterStepIndex: 3, speaker: "visitor", textKey: "shop.transcript.line4" },
  { afterStepIndex: 4, speaker: "agent", textKey: "shop.transcript.line5" },
];

/** Für den Zustand „Werkzeug ausgefallen“ (?state=toolError), Konzept §16.2. */
export const TOOL_ERROR_STEP: ExampleWorkflowStep = {
  stepId: "bestand-gelesen",
  labelKey: "shop.flow.step.stockRead",
  productId: "luna-stuhl",
  noteKey: "shop.flow.error.toolFailed",
};
