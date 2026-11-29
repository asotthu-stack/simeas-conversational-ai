import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { AdaptationSection } from "../components/AdaptationSection";
import { OutboxCard } from "../components/OutboxCard";
import { EMOTIVE_CASE_KIND_LABEL_KEYS, emotiveOutboxMapper } from "../emotive/data";
import { asEmotiveData } from "../emotive/types";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "../components/ScenarioFlow.module.css";

/**
 * Reiter "Anliegen" (Auftrag E15-04b §1): Vorgänge mit Nummer und Art, vorgemerkte Übergabe, Outbox;
 * darunter der Abschnitt "Was passt der Agent an?" (§2). Bei der Übergabe steht ausdrücklich, dass
 * niemand verbunden wird.
 */
export function EmotiveCasesView() {
  const { state } = useRealScenarioSession();
  const emotive = asEmotiveData(state.scenarioData).emotive;
  const cases = emotive?.cases ?? [];
  const handoff = emotive?.handoff ?? null;
  const outbox = emotiveOutboxMapper(state);

  return (
    <>
      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-cases-heading">
        <h2 id="emotive-cases-heading">{t("realScenario.emotive.cases.heading")}</h2>
        {cases.length === 0 ? (
          <p className={stepStyles.statusText}>{t("realScenario.emotive.cases.empty")}</p>
        ) : (
          <ul className={styles.resultList}>
            {cases.map((entry) => (
              <li key={entry.caseNo} className={styles.resultItem} data-testid="emotive-case">
                <span>{tf("realScenario.emotive.cases.item", { caseNo: entry.caseNo, kind: t(EMOTIVE_CASE_KIND_LABEL_KEYS[entry.kind]) })}</span>
                <span className={styles.resultItemDetail}>
                  <Badge status="warn">{t("realScenario.emotive.cases.openBadge")}</Badge> {entry.summary}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-handoff-heading">
        <h2 id="emotive-handoff-heading">{t("realScenario.emotive.handoff.heading")}</h2>
        {handoff ? (
          <p data-testid="emotive-handoff">
            <Badge status="warn">{t("realScenario.emotive.handoff.badge")}</Badge> {t("realScenario.emotive.handoff.noted")}
          </p>
        ) : (
          <p className={stepStyles.statusText}>{t("realScenario.emotive.handoff.none")}</p>
        )}
      </Card>

      {outbox ? <OutboxCard {...outbox} /> : null}

      <AdaptationSection />
    </>
  );
}
