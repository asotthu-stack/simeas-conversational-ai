import { Container } from "../components/Container";
import { renderLegalInline } from "../legal/inline";
import { t } from "../i18n";
import { useDocumentMeta } from "../useDocumentMeta";
import styles from "./Responsibility.module.css";

const PRINCIPLE_KEYS = [
  "transparency",
  "dataMinimization",
  "voluntariness",
  "controlledTools",
  "manipulationProtection",
  "honestLimits",
  "traceability",
  "dataProcessing",
] as const;

const STEP_KEYS = ["understand", "select", "safeguard", "pilot", "rollOut", "operate"] as const;

export function Responsibility() {
  useDocumentMeta(t("meta.responsibility.title"), t("meta.responsibility.description"));

  return (
    <Container as="article" narrow className={styles.page}>
      <h1>{t("page.responsibility.heading")}</h1>
      <p className={styles.intro}>{t("page.responsibility.intro")}</p>

      <section className={styles.section}>
        <h2>{t("page.responsibility.principles.heading")}</h2>
        <dl className={styles.principles}>
          {PRINCIPLE_KEYS.map((key) => (
            <div key={key}>
              <dt>{t(`page.responsibility.principle.${key}.label`)}</dt>
              <dd>{renderLegalInline(t(`page.responsibility.principle.${key}.text`), `principle-${key}`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles.section}>
        <h2>{t("page.responsibility.steps.heading")}</h2>
        <ol>
          {STEP_KEYS.map((key) => (
            <li key={key}>
              <strong>{t(`page.responsibility.step.${key}.label`)}:</strong> {t(`page.responsibility.step.${key}.text`)}
            </li>
          ))}
        </ol>
      </section>

      <p className={styles.closingNote}>{t("page.responsibility.closingNote")}</p>
    </Container>
  );
}
