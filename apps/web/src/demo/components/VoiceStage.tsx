import { t, type TranslationKey } from "../../i18n";
import type { VoiceState } from "../state/types";
import styles from "./VoiceStage.module.css";

const STATE_LABEL_KEYS: Record<VoiceState, TranslationKey> = {
  idle: "voiceStage.state.idle",
  connecting: "voiceStage.state.connecting",
  listening: "voiceStage.state.listening",
  speaking: "voiceStage.state.speaking",
  ended: "voiceStage.state.ended",
};

interface VoiceStageProps {
  voiceState: VoiceState;
  micMuted: boolean;
  /** Auftrag E15-04a: ruhigere, langsamere Bewegung (Patientenservice). Respektiert `prefers-reduced-motion` wie bisher. */
  calm?: boolean;
}

/**
 * Kompakte Sprachvisualisierung (Konzept §19.3): leuchtender Ring mit
 * Textlabel des Zustands. Rein dekorativ (aria-hidden), der Zustand wird
 * separat als Text in einer aria-live-Region angesagt; reduzierte Bewegung
 * wird über die globale prefers-reduced-motion-Regel automatisch eingefroren.
 */
export function VoiceStage({ voiceState, micMuted, calm = false }: VoiceStageProps) {
  const label = t(STATE_LABEL_KEYS[voiceState]);

  return (
    <div className={styles.stage} data-state={voiceState} data-calm={calm ? "true" : undefined}>
      <svg className={styles.ring} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle className={styles.ringTrack} cx="60" cy="60" r="52" />
        <circle className={styles.ringActive} cx="60" cy="60" r="52" />
        <circle className={styles.ringCore} cx="60" cy="60" r="38" />
      </svg>
      <div className={styles.labelGroup} aria-live="polite">
        <p className={styles.label}>{label}</p>
        {micMuted ? <p className={styles.muteHint}>{t("voiceStage.micMutedHint")}</p> : null}
      </div>
    </div>
  );
}
