import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { WorkflowTimeline } from "../components/WorkflowTimeline";
import { useSession } from "../state/SessionContext";
import styles from "./FlowView.module.css";

export function FlowView() {
  const { state, actions } = useSession();

  if (state.devState === "loading") {
    return <p className={styles.intro}>{t("demoShell.loadingState")}</p>;
  }

  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <h2>{t("flow.heading")}</h2>
        <div className={styles.toggle} role="group" aria-label={t("flow.detailToggle.label")}>
          <button
            type="button"
            aria-pressed={state.detailLevel === "simple"}
            onClick={() => actions.setDetailLevel("simple")}
          >
            {t("flow.detailToggle.simple")}
          </button>
          <button
            type="button"
            aria-pressed={state.detailLevel === "detailed"}
            onClick={() => actions.setDetailLevel("detailed")}
          >
            {t("flow.detailToggle.detailed")}
          </button>
        </div>
      </div>

      <p className={styles.intro}>{t("flow.intro")}</p>

      <Button type="button" size="sm" variant="secondary" onClick={actions.playExampleScript} disabled={state.scriptRunning}>
        {t("flow.playScript")}
      </Button>

      <WorkflowTimeline events={state.events} detailLevel={state.detailLevel} reconciling={state.scriptRunning} />
    </div>
  );
}
