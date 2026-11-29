import { EMOTIVE_FEEDBACK_COMMENT_MAX_CHARS } from "@simeas/shared";
import type { EmotiveFeedbackRequest } from "@simeas/shared";
import { useState } from "react";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import * as sessionApi from "../../session/api";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import { asEmotiveData } from "./types";
import styles from "./EmotiveFeedback.module.css";

type Answers = { takenSeriously?: EmotiveFeedbackRequest["takenSeriously"]; pace?: EmotiveFeedbackRequest["pace"]; nextStepClear?: EmotiveFeedbackRequest["nextStepClear"] };

interface QuestionDef<K extends keyof Answers> {
  field: K;
  legendKey: TranslationKey;
  options: { value: NonNullable<Answers[K]>; labelKey: TranslationKey }[];
}

const QUESTIONS: [QuestionDef<"takenSeriously">, QuestionDef<"pace">, QuestionDef<"nextStepClear">] = [
  {
    field: "takenSeriously",
    legendKey: "realScenario.emotive.feedback.q1",
    options: [
      { value: "yes", labelKey: "realScenario.emotive.feedback.q1.yes" },
      { value: "partly", labelKey: "realScenario.emotive.feedback.q1.partly" },
      { value: "no", labelKey: "realScenario.emotive.feedback.q1.no" },
    ],
  },
  {
    field: "pace",
    legendKey: "realScenario.emotive.feedback.q2",
    options: [
      { value: "ok", labelKey: "realScenario.emotive.feedback.q2.ok" },
      { value: "too_fast", labelKey: "realScenario.emotive.feedback.q2.tooFast" },
      { value: "too_slow", labelKey: "realScenario.emotive.feedback.q2.tooSlow" },
    ],
  },
  {
    field: "nextStepClear",
    legendKey: "realScenario.emotive.feedback.q3",
    options: [
      { value: "yes", labelKey: "realScenario.emotive.feedback.q3.yes" },
      { value: "no", labelKey: "realScenario.emotive.feedback.q3.no" },
    ],
  },
];

function skippedKey(sessionId: string): string {
  return `simeas.emotiveFeedbackSkipped.${sessionId}`;
}

function wasSkipped(sessionId: string): boolean {
  try {
    return window.sessionStorage.getItem(skippedKey(sessionId)) === "1";
  } catch {
    return false;
  }
}

/**
 * Drei freiwillige Nachfragen nach Gesprächsende (Auftrag E15-04b §3). Keine Pflichtangabe, keine
 * Frage nach dem eigenen Gefühlszustand, nach "Überspringen" oder Absenden kein erneutes Einblenden.
 * Ein gescheitertes Absenden bleibt eine ruhige Hinweiszeile - nie ein blockierender Fehler.
 */
export function EmotiveFeedback() {
  const { state } = useRealScenarioSession();
  const [answers, setAnswers] = useState<Answers>({});
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<"open" | "sending" | "sent" | "skipped">("open");
  const [failed, setFailed] = useState(false);

  const session = state.session;
  const alreadyGiven = asEmotiveData(state.scenarioData).emotive?.feedback != null;
  if (!session || state.endReason === "startFailed" || alreadyGiven || status === "skipped" || wasSkipped(session.sessionId)) return null;

  if (status === "sent") {
    return (
      <Card as="section" className={stepStyles.step} aria-live="polite" data-testid="emotive-feedback-thanks">
        <p>{t("realScenario.emotive.feedback.thanks")}</p>
      </Card>
    );
  }

  const complete = answers.takenSeriously && answers.pace && answers.nextStepClear;

  function skip(): void {
    try {
      window.sessionStorage.setItem(skippedKey(session!.sessionId), "1");
    } catch {
      // Speicher nicht verfügbar - der lokale Zustand genügt.
    }
    setStatus("skipped");
  }

  async function submit(): Promise<void> {
    if (!answers.takenSeriously || !answers.pace || !answers.nextStepClear || !session) return;
    setStatus("sending");
    setFailed(false);
    const trimmed = comment.trim();
    try {
      await sessionApi.postEmotiveFeedback(session.sessionId, session.sessionToken, {
        takenSeriously: answers.takenSeriously,
        pace: answers.pace,
        nextStepClear: answers.nextStepClear,
        ...(trimmed ? { comment: trimmed } : {}),
      });
      setStatus("sent");
    } catch {
      setFailed(true);
      setStatus("open");
    }
  }

  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="emotive-feedback-heading" data-testid="emotive-feedback">
      <h2 id="emotive-feedback-heading">{t("realScenario.emotive.feedback.heading")}</h2>
      <p>{t("realScenario.emotive.feedback.intro")}</p>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {QUESTIONS.map((question) => (
          <fieldset key={question.field} className={styles.group}>
            <legend>{t(question.legendKey)}</legend>
            <div className={styles.options}>
              {question.options.map((option) => (
                <label key={option.value} className={styles.option}>
                  <input
                    type="radio"
                    name={`emotive-feedback-${question.field}`}
                    value={option.value}
                    checked={answers[question.field] === option.value}
                    onChange={() => setAnswers((previous) => ({ ...previous, [question.field]: option.value }))}
                  />
                  <span>{t(option.labelKey)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}

        <div className={styles.group}>
          <label htmlFor="emotive-feedback-comment">{t("realScenario.emotive.feedback.commentLabel")}</label>
          <textarea
            id="emotive-feedback-comment"
            className={styles.comment}
            maxLength={EMOTIVE_FEEDBACK_COMMENT_MAX_CHARS}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <p className={`${styles.counter} ${stepStyles.statusText}`}>{tf("realScenario.emotive.feedback.commentCounter", { used: comment.length, max: EMOTIVE_FEEDBACK_COMMENT_MAX_CHARS })}</p>
        </div>

        {failed ? (
          <p className={`${styles.hint} ${stepStyles.statusText}`} role="status" data-testid="emotive-feedback-failed">
            {t("realScenario.emotive.feedback.failed")}
          </p>
        ) : null}

        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={!complete || status === "sending"}>
            {t("realScenario.emotive.feedback.submit")}
          </Button>
          <Button type="button" variant="ghost" onClick={skip}>
            {t("realScenario.emotive.feedback.skip")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
