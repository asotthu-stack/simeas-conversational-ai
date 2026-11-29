import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { useSession } from "../state/SessionContext";
import styles from "./DevBanner.module.css";

/**
 * Dauerhaft sichtbarer Demo-Hinweis (Auftrag E2-02 Punkt 1) plus situative
 * Entwickler-Vorschau-Zustände (?state=), bis Etappe 4/6 den echten Weg
 * (Ticket, Mikrofonprüfung, echte Verbindung) liefern.
 */
export function DevBanner() {
  const { state, actions } = useSession();

  return (
    <div className={styles.wrapper}>
      <div className={styles.notice}>
        <Badge status="neutral">{t("devBanner.permanent.badge")}</Badge>
        <p>{t("devBanner.permanent.body")}</p>
      </div>

      {state.devState === "maintenance" ? (
        <div className={styles.situational}>
          <Badge status="warn">{t("devBanner.maintenance.title")}</Badge>
          <p>{t("devBanner.maintenance.body")}</p>
        </div>
      ) : null}

      {state.devState === "micDenied" ? (
        <div className={styles.situational}>
          <Badge status="err">{t("devBanner.micDenied.title")}</Badge>
          <p>{t("devBanner.micDenied.body")}</p>
          <p className={styles.help}>{t("devBanner.micDenied.help")}</p>
        </div>
      ) : null}

      {state.devState === "disconnected" ? (
        <div className={styles.situational}>
          <Badge status="err">{t("devBanner.disconnected.title")}</Badge>
          <p>{t("devBanner.disconnected.body")}</p>
          <Button type="button" size="sm" onClick={actions.reconnect}>
            {t("devBanner.disconnected.reconnect")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
