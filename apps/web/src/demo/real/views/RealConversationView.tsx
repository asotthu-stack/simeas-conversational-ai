import { t, tf } from "../../../i18n";
import { stripAudioTags } from "../../audioTags";
import { useRealSession } from "../RealSessionContext";
import styles from "../../views/ConversationView.module.css";

export function RealConversationView() {
  const { state } = useRealSession();
  const customer = state.shopState?.customer;

  return (
    <div className={styles.view}>
      <h2>{t("conversation.heading")}</h2>
      <p className={styles.context}>{t("conversation.context")}</p>

      {/* Auftrag E5-02 §2: gewählter Kunde bleibt sichtbar, ein Wechsel nach Start ist nicht möglich. */}
      <p className={styles.context}>{customer ? tf("realShop.customer.activeAs", { name: customer.name, segment: customer.segment }) : t("realShop.customer.activeNone")}</p>
      {state.customerSelectFailed ? <p className={styles.context}>{t("realShop.customer.selectFailed")}</p> : null}

      {state.transcript.length === 0 ? (
        <p className={styles.empty}>{t("realShop.conversation.empty")}</p>
      ) : (
        <ol className={styles.transcript}>
          {state.transcript.map((line) => (
            <li key={line.id} className={line.speaker === "agent" ? styles.agent : styles.visitor}>
              <span className={styles.speakerLabel}>
                {t(line.speaker === "agent" ? "conversation.speaker.agent" : "conversation.speaker.visitor")}
              </span>
              {/* Auftrag E15-07c §1: dieselbe Audio-Tag-Bereinigung wie die Szenario-Ansicht, nur Agentenzeilen, nur Anzeige. */}
              <p>{line.speaker === "agent" ? stripAudioTags(line.text) : line.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
