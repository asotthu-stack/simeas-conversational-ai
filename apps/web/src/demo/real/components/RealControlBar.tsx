import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../../components/Button";
import { t, tf } from "../../../i18n";
import { useLocalizedPath } from "../../../i18n/LocaleContext";
import { formatMinutesSeconds } from "../../formatDuration";
import { useRealSession } from "../RealSessionContext";
import styles from "../../components/ControlBar.module.css";

export function RealControlBar() {
  const { state, actions } = useRealSession();
  const navigate = useNavigate();
  const path = useLocalizedPath();
  const [switchPending, setSwitchPending] = useState(false);

  const afterCall = state.phase === "afterCall";

  function handleSwitchScenario() {
    if (switchPending) {
      // Auftrag E5-02 §1: das Beenden startet synchron hier (nicht in einem Effekt), damit der
      // bereits ausgelöste Backend-Aufruf den anschließenden Navigationswechsel übersteht.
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
        {/* Auftrag E6-02 §4: Restbudget des TICKETS (nicht nur der Sitzung) sichtbar machen.
            Für eine ticketgebundene Sitzung ist ihr reserviertes Budget stets exakt das zu
            Sitzungsstart verbleibende Ticketbudget (`beginTicketSession`: budgetSeconds =
            min(ticketRemaining, TICKET_BUDGET_SECONDS), und ticketRemaining <= TICKET_BUDGET_SECONDS
            gilt immer) - deshalb genügt hier derselbe Countdown, keine zweite Zeitquelle nötig. */}
        {state.ticket ? (
          <span className={styles.ticketTimer}>{tf("controlBar.ticketRemaining", { time: formatMinutesSeconds(state.remainingSeconds) })}</span>
        ) : null}
      </div>

      {/* Auftrag E5-02b §1: in afterCall gibt es keine Sprachverbindung mehr - Mikrofon-Umschalter
          entfällt, "Gespräch beenden" wird durch das unmittelbare "Sitzung beenden" ersetzt. */}
      {!afterCall ? (
        <button
          type="button"
          className={styles.micButton}
          aria-pressed={state.micMuted}
          onClick={actions.toggleMic}
        >
          {state.micMuted ? t("controlBar.mic.muted") : t("controlBar.mic.active")}
        </button>
      ) : null}

      {afterCall ? (
        <Button type="button" size="sm" variant="secondary" onClick={actions.endAfterCallSession}>
          {t("realShop.afterCall.endSession")}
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
