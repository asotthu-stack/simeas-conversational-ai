import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import stepStyles from "../../real/components/StartFlowSteps.module.css";

/**
 * Platzhalteransicht (Auftrag E8-02 §3): zeigt den Rollen- und Ablaufkontext, aber keine
 * erfundenen Fachdaten - E8-04/06/08 ersetzen dies durch die tatsächliche Ansicht des jeweiligen
 * Reiters (z. B. "Vorgänge"/"Termine" beim Service). Eine Fabrik statt sechs fast identischer
 * Dateien, da sich die drei Szenarien × zwei Reiter nur in Überschrift/Text unterscheiden.
 */
export function createPlaceholderView(headingKey: TranslationKey, bodyKey: TranslationKey) {
  return function PlaceholderScenarioView() {
    const { state } = useRealScenarioSession();
    return (
      <Card as="section" className={stepStyles.step}>
        <h2>{t(headingKey)}</h2>
        <p>{t(bodyKey)}</p>
        {state.role ? <p className={stepStyles.statusText}>{tf("realScenario.placeholder.roleContext", { role: state.role.displayName })}</p> : null}
      </Card>
    );
  };
}
