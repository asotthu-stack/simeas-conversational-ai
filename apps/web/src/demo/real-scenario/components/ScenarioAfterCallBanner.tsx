import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t } from "../../../i18n";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import type { ScenarioDefinition } from "../types";
import styles from "../../real/components/StartFlowSteps.module.css";

/**
 * Generischer Gegenpart zu `demo/real/components/AfterCallBanner.tsx` (Auftrag E8-02 §3): der Text
 * kommt aus `ScenarioDefinition.afterCallMessage`, da nur die jeweilige Fachdomäne (E8-04/06/08)
 * weiß, was genau noch offen ist (z. B. eine unbestätigte Buchung).
 */
export function ScenarioAfterCallBanner({ definition }: { definition: ScenarioDefinition }) {
  const { state } = useRealScenarioSession();
  const message = definition.afterCallMessage?.(state) ?? t("realScenario.afterCall.genericBody");

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-scenario-aftercall-heading">
      <Badge status="warn">{t("realScenario.afterCall.title")}</Badge>
      <h2 id="real-scenario-aftercall-heading">{t("realScenario.afterCall.title")}</h2>
      <p>{message}</p>
    </Card>
  );
}
