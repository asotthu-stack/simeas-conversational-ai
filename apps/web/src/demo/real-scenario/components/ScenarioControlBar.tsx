import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../../components/Button";
import { t, tf } from "../../../i18n";
import { useLocalizedPath } from "../../../i18n/LocaleContext";
import { formatMinutesSeconds } from "../../formatDuration";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "../../components/ControlBar.module.css";

/** Generischer Gegenpart zu `demo/real/components/RealControlBar.tsx` (Auftrag E8-02 §3) - identische Bedienlogik, dieselben `controlBar.*`-Texte. */
export function ScenarioControlBar() {
  const { state, actions } = useRealScenarioSession();
  const navigate = useNavigate();
  const path = useLocalizedPath();
  const [switchPending, setSwitchPending] = useState(false);

  const afterCall = state.phase === "afterCall";

  function handleSwitchScenario() {
    if (switchPending) {
      actions.switchScenario();
      navigate(path("demo"));
      return;
    }
    setSwitchPending(true);
  }

  return (
    <div className={styles.bar}>
      <div className={styles.timer} aria-live="polite">
        <span className={styles.timerLabel}>{t("controlBar.remainingTime")}</span>
        <span className={styles.timerValue}>{formatMinutesSeconds(state.remainingSeconds)}</span>
        {state.ticket ? <span className={styles.ticketTimer}>{tf("controlBar.ticketRemaining", { time: formatMinutesSeconds(state.remainingSeconds) })}</span> : null}
      </div>

      {!afterCall ? (
        <button type="button" className={styles.micButton} aria-pressed={state.micMuted} onClick={actions.toggleMic}>
          {state.micMuted ? t("controlBar.mic.muted") : t("controlBar.mic.active")}
        </button>
      ) : null}

      {afterCall ? (
        <Button type="button" size="sm" variant="secondary" onClick={actions.endAfterCallSession}>
          {t("realScenario.afterCall.endSession")}
        </Button>
      ) : state.endConfirmPending ? (
        <div className={styles.confirm} role="group" aria-label={t("controlBar.endCall.confirmLabel")}>
          <span>{t("controlBar.endCall.confirmQuestion")}</span>
          <Button type="button" size="sm" variant="secondary" onClick={actions.confirmEndCall}>
            {t("controlBar.confirmYes")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={actions.cancelEndCall}>
            {t("controlBar.confirmNo")}
          </Button>
        </div>
      ) : (
        <Button type="button" size="sm" variant="secondary" onClick={actions.requestEndCall}>
          {t("controlBar.endCall")}
        </Button>
      )}

      {switchPending ? (
        <div className={styles.confirm} role="group" aria-label={t("controlBar.switchScenario.confirmLabel")}>
          <span>{t("controlBar.switchScenario.confirmQuestion")}</span>
          <Button type="button" size="sm" variant="secondary" onClick={handleSwitchScenario}>
            {t("controlBar.confirmYes")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSwitchPending(false)}>
            {t("controlBar.confirmNo")}
          </Button>
        </div>
      ) : (
        <Button type="button" size="sm" variant="ghost" onClick={handleSwitchScenario}>
          {t("controlBar.switchScenario")}
        </Button>
      )}
    </div>
  );
}
