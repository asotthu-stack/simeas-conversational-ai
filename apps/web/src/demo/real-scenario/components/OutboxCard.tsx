import { Badge } from "../../../components/Badge";
import { t, tf } from "../../../i18n";
import type { OutboxCardData } from "../types";
import styles from "./ScenarioFlow.module.css";

/**
 * Postausgangskarte (Auftrag E8-02 §4, Briefing §0.3): "Demo-Bestätigung - nicht versendet". Rein
 * darstellend, damit E8-04/06/08 sie mit echten Bestätigungsinhalten füllen können, sobald eine
 * Buchung/ein Vorgang tatsächlich abgeschlossen ist - `recipient` ist immer eine `example.com`-
 * Adresse (Briefing §0.3/§0.4), nie eine echte E-Mail.
 */
export function OutboxCard({ subject, recipient, body }: OutboxCardData) {
  return (
    <section className={styles.outboxCard} aria-labelledby="scenario-outbox-heading">
      <div className={styles.outboxHeading}>
        <Badge status="neutral">{t("realScenario.outbox.badge")}</Badge>
        <h3 id="scenario-outbox-heading">{t("realScenario.outbox.heading")}</h3>
      </div>
      <p className={styles.outboxMeta}>{tf("realScenario.outbox.to", { recipient })}</p>
      <p className={styles.outboxMeta}>{tf("realScenario.outbox.subject", { subject })}</p>
      <p>{body}</p>
    </section>
  );
}
