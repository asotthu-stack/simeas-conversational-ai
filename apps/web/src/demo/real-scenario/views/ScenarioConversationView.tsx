import { t } from "../../../i18n";
import { stripAudioTags } from "../../audioTags";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "../../views/ConversationView.module.css";


/** Generischer Gegenpart zu `demo/real/views/RealConversationView.tsx` (Auftrag E8-02 §3) - die gewählte Rolle zeigt bereits `RoleCard` dauerhaft, hier nur der Wortlaut. */
export function ScenarioConversationView() {
  const { state } = useRealScenarioSession();

  return (
    <div className={styles.view}>
      <h2>{t("conversation.heading")}</h2>
      <p className={styles.context}>{t("conversation.context")}</p>

      {state.transcript.length === 0 ? (
        <p className={styles.empty}>{t("realScenario.conversation.empty")}</p>
      ) : (
        <ol className={styles.transcript}>
          {state.transcript.map((line) => (
            <li key={line.id} className={line.speaker === "agent" ? styles.agent : styles.visitor}>
              <span className={styles.speakerLabel}>{t(line.speaker === "agent" ? "conversation.speaker.agent" : "conversation.speaker.visitor")}</span>
              <p>{line.speaker === "agent" ? stripAudioTags(line.text) : line.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
