import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { buildAdaptationSection } from "../emotive/adaptation";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "./ScenarioFlow.module.css";

/** Abschnitt "Was passt der Agent an?" (Auftrag E15-04b §2) - zeigt nur Belegbares, siehe `emotive/adaptation.ts`. */
export function AdaptationSection() {
  const { state } = useRealScenarioSession();
  const model = buildAdaptationSection({
    role: state.role,
    roleChosen: state.selectedRoleId !== null,
    hideHintFromAgent: state.hideHintFromAgent,
    observations: state.observations,
  });

  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="emotive-adapt-heading" data-testid="emotive-adaptation">
      <h2 id="emotive-adapt-heading">{t("realScenario.emotive.adapt.heading")}</h2>

      <h3>{t("realScenario.emotive.adapt.principlesHeading")}</h3>
      <ul className={styles.resultList}>
        {model.principleKeys.map((key) => (
          <li key={key} className={styles.resultItem}>
            {t(key)}
          </li>
        ))}
      </ul>

      {model.roleCard ? (
        <>
          <h3>{t("realScenario.emotive.adapt.roleHeading")}</h3>
          <p data-testid="emotive-adapt-role">
            <strong>{model.roleCard.displayName}</strong> – {model.roleCard.summary}
          </p>
          <p className={stepStyles.statusText}>{t("realScenario.emotive.adapt.roleNote")}</p>
          {model.roleCard.hiddenFromAgent ? <p className={stepStyles.statusText}>{t("realScenario.emotive.adapt.roleHidden")}</p> : null}
        </>
      ) : null}

      <h3>{t("realScenario.emotive.adapt.observedHeading")}</h3>
      {model.observed.length === 0 ? (
        <p className={stepStyles.statusText} data-testid="emotive-adapt-empty">
          {t("realScenario.emotive.adapt.observedNone")}
        </p>
      ) : (
        <ul className={styles.resultList} data-testid="emotive-adapt-observed">
          {model.observed.map((entry) => (
            <li key={entry.key} className={styles.resultItem}>
              {tf("realScenario.emotive.adapt.observedItem", { label: t(entry.key), count: entry.count })}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
