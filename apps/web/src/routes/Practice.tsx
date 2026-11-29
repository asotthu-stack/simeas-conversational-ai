import { Container } from "../components/Container";
import { t } from "../i18n";
import { useDocumentMeta } from "../useDocumentMeta";
import styles from "./Practice.module.css";

interface ExamplePart {
  label: string;
  text: string;
}

function Example({ heading, parts }: { heading: string; parts: ExamplePart[] }) {
  return (
    <section className={styles.example}>
      <h2>{heading}</h2>
      <dl className={styles.exampleParts}>
        {parts.map((part) => (
          <div key={part.label}>
            <dt>{part.label}</dt>
            <dd>{part.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Auftrag E9-05 §1: drei belegte Beispiele aus der Entwicklung von SIMEAS. Beispiel 3 hat im
 * freigegebenen Text (Docs/Texte/SIMEAS-Webtexte-Praxis-Verantwortung-v1.md) nur drei statt vier
 * Teilen (keine Befunde/Analyse) - absichtlich so übernommen, nicht künstlich aufgefüllt.
 */
export function Practice() {
  useDocumentMeta(t("meta.practice.title"), t("meta.practice.description"));

  const metricRows: Array<[string, string]> = [
    [t("page.practice.metrics.row.toolResponseMedian.label"), t("page.practice.metrics.row.toolResponseMedian.value")],
    [t("page.practice.metrics.row.toolResponseP95.label"), t("page.practice.metrics.row.toolResponseP95.value")],
    [t("page.practice.metrics.row.toolSuccessRate.label"), t("page.practice.metrics.row.toolSuccessRate.value")],
    [t("page.practice.metrics.row.firstResponse.label"), t("page.practice.metrics.row.firstResponse.value")],
  ];

  return (
    <Container as="article" narrow className={styles.page}>
      <h1>{t("page.practice.heading")}</h1>
      <p className={styles.intro}>{t("page.practice.intro")}</p>

      <section className={styles.section}>
        <h2>{t("page.practice.metrics.heading")}</h2>
        <p className={styles.metricsNote}>{t("page.practice.metrics.note")}</p>
        <div className={styles.tableWrap}>
          <table>
            <caption>{t("page.practice.metrics.heading")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("page.practice.metrics.col.metric")}</th>
                <th scope="col">{t("page.practice.metrics.col.value")}</th>
              </tr>
            </thead>
            <tbody>
              {metricRows.map(([label, value]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Example
        heading={t("page.practice.example1.heading")}
        parts={[
          { label: t("page.practice.example1.situation.label"), text: t("page.practice.example1.situation.text") },
          { label: t("page.practice.example1.findings.label"), text: t("page.practice.example1.findings.text") },
          { label: t("page.practice.example1.actions.label"), text: t("page.practice.example1.actions.text") },
          { label: t("page.practice.example1.result.label"), text: t("page.practice.example1.result.text") },
        ]}
      />

      <Example
        heading={t("page.practice.example2.heading")}
        parts={[
          { label: t("page.practice.example2.situation.label"), text: t("page.practice.example2.situation.text") },
          { label: t("page.practice.example2.findings.label"), text: t("page.practice.example2.findings.text") },
          { label: t("page.practice.example2.actions.label"), text: t("page.practice.example2.actions.text") },
          { label: t("page.practice.example2.result.label"), text: t("page.practice.example2.result.text") },
        ]}
      />

      <Example
        heading={t("page.practice.example3.heading")}
        parts={[
          { label: t("page.practice.example3.situation.label"), text: t("page.practice.example3.situation.text") },
          { label: t("page.practice.example3.actions.label"), text: t("page.practice.example3.actions.text") },
          { label: t("page.practice.example3.result.label"), text: t("page.practice.example3.result.text") },
        ]}
      />

      <p className={styles.closing}>{t("page.practice.closing")}</p>
    </Container>
  );
}
