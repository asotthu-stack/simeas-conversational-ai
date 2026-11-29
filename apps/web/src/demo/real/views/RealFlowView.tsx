import { Badge } from "../../../components/Badge";
import { t, tf } from "../../../i18n";
import { useRealSession } from "../RealSessionContext";
import { RealWorkflowTimeline } from "../components/RealWorkflowTimeline";
import styles from "../../views/FlowView.module.css";

export function RealFlowView() {
  const { state } = useRealSession();

  return (
    <div className={styles.view}>
      <h2>{t("flow.heading")}</h2>
      <p className={styles.intro}>{t("flow.intro")}</p>

      {state.sseReconnecting ? <Badge status="warn">{t("realShop.sse.reconnecting")}</Badge> : null}
      {state.sseFatalError ? <Badge status="err">{t("realShop.sse.fatal")}</Badge> : null}
      {state.lastToolErrorMessage ? <p>{tf("realShop.toolError", { message: state.lastToolErrorMessage })}</p> : null}

      <RealWorkflowTimeline events={state.events} />
    </div>
  );
}
