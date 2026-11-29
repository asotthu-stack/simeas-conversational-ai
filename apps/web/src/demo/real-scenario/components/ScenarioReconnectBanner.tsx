import { Badge } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { t } from "../../../i18n";
import reconnectStyles from "../../real/components/ReconnectBanner.module.css";
import { useRealScenarioSession } from "../RealScenarioSessionContext";

/** Wie `demo/real/components/ReconnectBanner.tsx` (Auftrag E8-14 §2b), generisch für Support/Technik/Hotel. */
export function ScenarioReconnectBanner() {
  const { state, actions } = useRealScenarioSession();
  if (state.reconnectState === "none") return null;

  return (
    <div className={reconnectStyles.banner} role="status" aria-live="polite">
      <Badge status={state.reconnectState === "failed" ? "err" : "warn"}>
        {state.reconnectState === "failed" ? t("realScenario.reconnect.failedTitle") : t("realScenario.reconnect.pendingTitle")}
      </Badge>
      <p>{state.reconnectState === "failed" ? t("realScenario.reconnect.failedBody") : t("realScenario.reconnect.pendingBody")}</p>
      {state.reconnectState === "failed" ? (
        <Button type="button" variant="secondary" size="sm" onClick={actions.retryConnection}>
          {t("realScenario.reconnect.retry")}
        </Button>
      ) : null}
    </div>
  );
}
