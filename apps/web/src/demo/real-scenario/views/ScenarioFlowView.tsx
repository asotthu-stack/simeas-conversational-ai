import { Badge } from "../../../components/Badge";
import { t, tf } from "../../../i18n";
import { RealWorkflowTimeline } from "../../real/components/RealWorkflowTimeline";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import type { ScenarioDefinition } from "../types";
import styles from "../../views/FlowView.module.css";

/** Mobiler "Ablauf"-Reiter (Auftrag E8-02 §3) - dieselbe Zeitleiste wie der Desktop-Footer, nur an anderer Stelle im Layout. */
export function ScenarioFlowView({ definition }: { definition: ScenarioDefinition }) {
  const { state } = useRealScenarioSession();

  return (
    <div className={styles.view}>
      <h2>{t("flow.heading")}</h2>
      <p className={styles.intro}>{t("flow.intro")}</p>

      {state.sseReconnecting ? <Badge status="warn">{t("realScenario.sse.reconnecting")}</Badge> : null}
      {state.sseFatalError ? <Badge status="err">{t("realScenario.sse.fatal")}</Badge> : null}
      {state.lastToolErrorMessage ? <p>{tf("realScenario.toolError", { message: state.lastToolErrorMessage })}</p> : null}

      <RealWorkflowTimeline events={state.events} stepLabelKeys={definition.stepLabelKeys} emptyKey="realScenario.flow.empty" />
    </div>
  );
}
