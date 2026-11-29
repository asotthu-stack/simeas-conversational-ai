/**
 * Schritt-Kennungen und deutsche Anzeigezeilen der Prozessansicht für `emotive` (Auftrag E15-01
 * §3) - die EINE Quelle, nach der die n8n-Workflows (E15-02) ihre `WorkflowEvent`s aufbauen und
 * die der Tool-Rahmen (`lib/scenario-tools.ts`) bei einem technischen Fehler als `stepId` nutzt.
 *
 * Nach E14-01 darf in `display` nirgends `null` stehen: `emotiveStepDisplay` baut jede Zeile
 * über `omitEmpty` (Schlüssel mit `null`/`undefined` entfallen, wie in den Workflow-Dateien).
 * Die Anzeige trägt nur Kennungen/Zahlen - nie Zusammenfassungstexte oder Gesundheitsangaben.
 */

export const EMOTIVE_STEP_IDS = ["emotive_context", "emotive_search", "emotive_offer", "emotive_booking", "emotive_case", "emotive_handoff"] as const;
export type EmotiveStepId = (typeof EMOTIVE_STEP_IDS)[number];

export const EMOTIVE_STEP_LABEL_DE: Record<EmotiveStepId, string> = {
  emotive_context: "Patientenkontext geladen",
  emotive_search: "Freie Termine gesucht",
  emotive_offer: "Terminangebot erstellt",
  emotive_booking: "Termin gebucht",
  emotive_case: "Vorgang angelegt",
  emotive_handoff: "Übergabe vorgemerkt",
};

export function omitEmpty<T extends Record<string, unknown>>(value: T): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as Record<string, string | number | boolean>;
}

/** Anzeigezeile eines Schritts; `details` sind optionale Kennungen/Zahlen (z. B. `treffer`, `vorgangsnummer`). */
export function emotiveStepDisplay(stepId: EmotiveStepId, details: Record<string, string | number | boolean | null | undefined> = {}): Record<string, string | number | boolean> {
  return omitEmpty({ schritt: EMOTIVE_STEP_LABEL_DE[stepId], ...details });
}
