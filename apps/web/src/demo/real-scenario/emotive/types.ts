import type { EmotiveSessionState } from "../../session/types";

/**
 * `RealScenarioSessionState.scenarioData` für `emotive` (Auftrag E15-04b §1). Einzige Quelle ist
 * `GET .../emotive/state` - bewusst keine ephemeren Werkzeugkarten: die Demo führt weder
 * Fachrichtung noch Behandlungsanlass, und die Ansicht erfindet sie nicht.
 */
export interface EmotiveScenarioData {
  emotive: EmotiveSessionState | null;
}

export const EMPTY_EMOTIVE_DATA: EmotiveScenarioData = { emotive: null };

export function asEmotiveData(data: unknown): EmotiveScenarioData {
  return (data as EmotiveScenarioData | null) ?? EMPTY_EMOTIVE_DATA;
}
