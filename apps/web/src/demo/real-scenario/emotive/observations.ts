/**
 * Beobachtung "Pause abgewartet" (Auftrag E15-04b §2): zwischen dem Ende einer Nutzeräußerung (das
 * Sprach-SDK meldet die Nutzernachricht erst, wenn sie abgeschlossen ist) und der nächsten
 * Agentenausgabe (Moduswechsel auf `speaking` oder Agentennachricht) lagen mehr als vier Sekunden.
 * Reine Zeitmessung am Client - sie sagt nichts über Gefühle oder Absichten aus. Pro Äußerung wird
 * höchstens eine Beobachtung gezählt.
 */
export const PAUSE_WAITED_THRESHOLD_MS = 4000;

export interface PauseObserver {
  /** Eine Nutzeräußerung ist abgeschlossen. */
  userUtteranceEnded(nowMs: number): void;
  /** Der Agent beginnt eine Ausgabe; `true`, wenn die Pause die Schwelle überschritten hat. */
  agentOutputStarted(nowMs: number): boolean;
}

export function createPauseObserver(thresholdMs: number = PAUSE_WAITED_THRESHOLD_MS): PauseObserver {
  let utteranceEndedAt: number | null = null;
  return {
    userUtteranceEnded(nowMs) {
      utteranceEndedAt = nowMs;
    },
    agentOutputStarted(nowMs) {
      if (utteranceEndedAt === null) return false;
      const gap = nowMs - utteranceEndedAt;
      utteranceEndedAt = null;
      return gap > thresholdMs;
    },
  };
}
