import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { useLocalizedPath } from "../../i18n/LocaleContext";
import { useSession } from "../state/SessionContext";
import styles from "./ControlBar.module.css";

function formatRemaining(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function ControlBar() {
  const { state, actions } = useSession();
  const navigate = useNavigate();
  const path = useLocalizedPath();
  const [switchPending, setSwitchPending] = useState(false);

  const callActive = state.voiceState !== "ended";

  function handleSwitchScenario() {
    if (switchPending) {
      actions.confirmEndCall();
      navigate(path("demo"));
      return;
    }
    setSwitchPending(true);
  }

  return (
    <div className={styles.bar}>
      <div className={styles.timer} aria-live="polite">
        <span className={styles.timerLabel}>{t("controlBar.remainingTime")}</span>
        <span className={styles.timerValue}>{formatRemaining(state.remainingSeconds)}</span>
      </div>

      <button
        type="button"
        className={styles.micButton}
        aria-pressed={state.micMuted}
        onClick={actions.toggleMic}
        disabled={!callActive}
      >
        {state.micMuted ? t("controlBar.mic.muted") : t("controlBar.mic.active")}
      </button>

      {state.endConfirmPending ? (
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
        <Button type="button" size="sm" variant="secondary" onClick={actions.requestEndCall} disabled={!callActive}>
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
