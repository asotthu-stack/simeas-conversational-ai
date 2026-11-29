import { Badge } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { t } from "../../../i18n";
import { useRealSession } from "../RealSessionContext";
import styles from "./ReconnectBanner.module.css";

/**
 * Auftrag E8-14 §2b: ruhiger Hinweis, solange der Watchdog eine hängende Verbindung automatisch
 * neu aufbaut ("Die Verbindung wird neu aufgebaut …"); zeigt nach einem gescheiterten Neuaufbau
 * zusätzlich den Knopf "Erneut verbinden" (der bestehende "Beenden"-Weg bleibt unabhängig davon
 * über `RealControlBar` immer erreichbar).
 */
export function ReconnectBanner() {
  const { state, actions } = useRealSession();
  if (state.reconnectState === "none") return null;

  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <Badge status={state.reconnectState === "failed" ? "err" : "warn"}>
        {state.reconnectState === "failed" ? t("realShop.reconnect.failedTitle") : t("realShop.reconnect.pendingTitle")}
      </Badge>
      <p>{state.reconnectState === "failed" ? t("realShop.reconnect.failedBody") : t("realShop.reconnect.pendingBody")}</p>
      {state.reconnectState === "failed" ? (
        <Button type="button" variant="secondary" size="sm" onClick={actions.retryConnection}>
          {t("realShop.reconnect.retry")}
        </Button>
      ) : null}
    </div>
  );
}
