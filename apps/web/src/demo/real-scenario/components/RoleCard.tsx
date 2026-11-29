import { Badge } from "../../../components/Badge";
import { t, tf } from "../../../i18n";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "./ScenarioFlow.module.css";

/**
 * Dauerhaft sichtbare, aufklappbare Rollenkarte (Auftrag E8-02 §2, Briefing §1.8: "Kundenkontext
 * ist ein aufklappbarer Bereich" - hier die generische Entsprechung für die Rollenwahl). `<details>`
 * ist nativ tastatur-/touch-bedienbar, kein eigener Fokus-Handler nötig.
 */
export function RoleCard() {
  const { state } = useRealScenarioSession();
  if (!state.role) return null;

  return (
    <details className={styles.roleCard} open>
      <summary>
        <span>{tf("realScenario.roleCard.summary", { name: state.role.displayName })}</span>
        {state.roleLocked ? <Badge status="neutral">{t("realScenario.roleCard.locked")}</Badge> : null}
      </summary>
      <div className={styles.roleCardBody}>
        <p>{state.role.summary}</p>
        <p>{tf("realScenario.roleCard.contact", { contact: state.role.contact })}</p>
      </div>
    </details>
  );
}
