import { Badge } from "../../../components/Badge";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t } from "../../../i18n";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "../../real/components/StartFlowSteps.module.css";

/** Generischer Gegenpart zu `demo/real/components/InterruptedBanner.tsx` (Auftrag E8-02 §3). */
export function ScenarioInterruptedBanner() {
  const { actions } = useRealScenarioSession();

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-interrupted-heading">
      <Badge status="warn">{t("realScenario.interrupted.title")}</Badge>
      <h2 id="real-scenario-interrupted-heading">{t("realScenario.interrupted.title")}</h2>
      <p>{t("realScenario.interrupted.body")}</p>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" onClick={actions.endInterruptedSession}>
          {t("realScenario.interrupted.end")}
        </Button>
      </div>
    </Card>
  );
}
