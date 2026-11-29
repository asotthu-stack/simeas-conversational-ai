import { Badge } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t } from "../../../i18n";
import { useRealSession } from "../RealSessionContext";
import styles from "./StartFlowSteps.module.css";

/** Auftrag E4-02 §4: Sitzung ist serverseitig noch aktiv, aber ohne lokale Sprachverbindung - kein automatischer Neustart. */
export function InterruptedBanner() {
  const { actions } = useRealSession();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-shop-interrupted-heading">
      <Badge status="warn">{t("realShop.interrupted.title")}</Badge>
      <h2 id="real-shop-interrupted-heading">{t("realShop.interrupted.title")}</h2>
      <p>{t("realShop.interrupted.body")}</p>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" onClick={actions.endInterruptedSession}>
          {t("realShop.interrupted.end")}
        </Button>
      </div>
    </Card>
  );
}
