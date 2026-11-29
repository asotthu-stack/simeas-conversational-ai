import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { customers } from "../mock/customers";
import { useSession } from "../state/SessionContext";
import styles from "./ConversationView.module.css";

export function ConversationView() {
  const { state, actions } = useSession();

  if (state.devState === "loading") {
    return <p className={styles.empty}>{t("demoShell.loadingState")}</p>;
  }

  return (
    <div className={styles.view}>
      <h2>{t("conversation.heading")}</h2>
      <p className={styles.context}>{t("conversation.context")}</p>

      <div className={styles.customerPicker} role="group" aria-label={t("conversation.customerPicker.label")}>
        {customers.map((customer) => (
          <button
            key={customer.id}
            type="button"
            aria-pressed={customer.id === state.selectedCustomerId}
            disabled={state.customerLocked}
            onClick={() => actions.selectCustomer(customer.id)}
            className={styles.customerButton}
          >
            {t(customer.nameKey)}
          </button>
        ))}
      </div>
      {state.customerLocked ? <p className={styles.lockedHint}>{t("conversation.customerPicker.locked")}</p> : null}

      <div className={styles.transcriptHeader}>
        <Badge status="neutral">{t("conversation.previewBadge")}</Badge>
      </div>

      {state.transcript.length === 0 ? (
        <p className={styles.empty}>{t("conversation.emptyState")}</p>
      ) : (
        <ol className={styles.transcript}>
          {state.transcript.map((line) => (
            <li key={line.id} className={line.speaker === "agent" ? styles.agent : styles.visitor}>
              <span className={styles.speakerLabel}>
                {t(line.speaker === "agent" ? "conversation.speaker.agent" : "conversation.speaker.visitor")}
              </span>
              <p>{t(line.textKey)}</p>
            </li>
          ))}
        </ol>
      )}

      {state.transcript.length === 0 ? (
        <Button type="button" size="sm" variant="secondary" onClick={actions.playExampleScript}>
          {t("shop.scriptPrompt.button")}
        </Button>
      ) : null}
    </div>
  );
}
