import { t, tf } from "../../../i18n";
import { STATUS_LABEL_KEYS, stepLabelKey } from "../../real/components/RealWorkflowTimeline";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import type { ScenarioDefinition } from "../types";
import statusStyles from "../../components/StatusLine.module.css";

/**
 * "Aktuell passiert" (Briefing §4.4): zeigt unabhängig vom offenen Reiter das letzte **bestätigte**
 * Ereignis - ausschließlich `succeeded`/`failed`, `requested`/`running` zählen hier nie als Erfolg.
 * Eine frische Toolantwort-Statuszeile hat Vorrang, wie bei `RealStatusLine` (Shop-Pendant).
 */
export function ScenarioStatusLine({ definition }: { definition: ScenarioDefinition }) {
  const { state } = useRealScenarioSession();

  if (state.toolStatusMessage) {
    return (
      <p className={statusStyles.line} aria-live="polite">
        {state.toolStatusMessage}
      </p>
    );
  }

  const confirmed = state.events.filter((event) => event.status === "succeeded" || event.status === "failed").sort((a, b) => a.sequence - b.sequence);
  const last = confirmed.at(-1);
  const text = last
    ? tf("realScenario.status.lastEvent", { step: t(stepLabelKey(last.stepId, definition.stepLabelKeys)), status: t(STATUS_LABEL_KEYS[last.status]) })
    : t("realScenario.status.empty");

  return (
    <p className={statusStyles.line} aria-live="polite">
      {text}
    </p>
  );
}
