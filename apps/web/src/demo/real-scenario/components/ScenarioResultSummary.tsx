import { useNavigate } from "react-router-dom";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t, type TranslationKey } from "../../../i18n";
import { useLocalizedPath } from "../../../i18n/LocaleContext";
import { RealWorkflowTimeline, stepLabelKey } from "../../real/components/RealWorkflowTimeline";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { ConsentRevokeControl } from "../../components/ConsentRevokeControl";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import type { RealScenarioSessionState, ScenarioDefinition, ScenarioResultData, ScenarioResultLine } from "../types";
import { OutboxCard } from "./OutboxCard";
import styles from "./ScenarioFlow.module.css";

const END_REASON_KEYS: Record<string, TranslationKey> = {
  manual: "realScenario.ended.reason.manual",
  timeUp: "realScenario.ended.reason.timeUp",
  connectionLost: "realScenario.ended.reason.connectionLost",
  agent: "realScenario.ended.reason.agent",
  operatorStopped: "realScenario.ended.reason.operatorStopped",
  startFailed: "realScenario.ended.reason.startFailed",
};

/**
 * Standardableitung, solange eine Szenario-Definition (E8-04/06/08) noch keinen eigenen
 * `resultMapper` liefert (Auftrag E8-02 §4): `succeeded` -> gesichert, `requested`/`running`
 * -> offen, `failed` -> fehlgeschlagen. `skipped` erscheint bewusst in keinem der drei Körbe
 * (weder Erfolg noch offen noch Fehler) - bleibt aber in der Ablauf-Zeitleiste selbst sichtbar.
 */
export function defaultResultMapper(state: RealScenarioSessionState, stepLabelKeys?: Record<string, TranslationKey>): ScenarioResultData {
  const confirmed: ScenarioResultLine[] = [];
  const pending: ScenarioResultLine[] = [];
  const failed: ScenarioResultLine[] = [];
  for (const event of state.events) {
    const label = t(stepLabelKey(event.stepId, stepLabelKeys));
    const line: ScenarioResultLine = { id: event.eventId, label };
    if (event.status === "succeeded") confirmed.push(line);
    else if (event.status === "failed") failed.push(line);
    else if (event.status === "requested" || event.status === "running") pending.push(line);
  }
  return { confirmed, pending, failed };
}

function ResultSection({ titleKey, lines, emptyKey }: { titleKey: TranslationKey; lines: ScenarioResultLine[]; emptyKey: TranslationKey }) {
  return (
    <div className={styles.resultSection}>
      <h3>{t(titleKey)}</h3>
      {lines.length === 0 ? (
        <p className={styles.resultEmpty}>{t(emptyKey)}</p>
      ) : (
        <ul className={styles.resultList}>
          {lines.map((line) => (
            <li key={line.id} className={styles.resultItem}>
              <span>{line.label}</span>
              {line.detail ? <span className={styles.resultItemDetail}>{line.detail}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface ScenarioResultSummaryProps {
  definition: ScenarioDefinition;
  /** `true` = kompakte Live-Ansicht während des Gesprächs (Desktop-Spalte "Ergebnis", Briefing §1.8-Muster); `false` = volle Seite nach Gesprächsende. */
  compact?: boolean;
}

/**
 * Ergebnisübersicht (Auftrag E8-02 §4, Briefing §4.4): weist gesicherte Ergebnisse, offene
 * Anfragen und fehlgeschlagene Schritte getrennt aus - nie vermischt. Läuft sowohl live während
 * `active`/`afterCall` (kompakt, rechte Spalte) als auch als volle Seite bei `phase==="ended"`.
 */
export function ScenarioResultSummary({ definition, compact = false }: ScenarioResultSummaryProps) {
  const { state } = useRealScenarioSession();
  const navigate = useNavigate();
  const path = useLocalizedPath();
  const data = definition.resultMapper ? definition.resultMapper(state) : defaultResultMapper(state, definition.stepLabelKeys);
  const outbox = definition.outboxMapper?.(state) ?? null;

  // Auftrag E12-01 §3: wie `demo/real/components/RealResultSummary.tsx` - Fehlstart zeigt nur die
  // Besuchermeldung, keine (leere/irreführende) Ergebnisübersicht.
  if (!compact && state.endReason === "startFailed") {
    return (
      <Card as="section" className={stepStyles.step} aria-labelledby="scenario-result-heading">
        <h2 id="scenario-result-heading">{t("resultSummary.heading")}</h2>
        <p>{t("realScenario.ended.reason.startFailed")}</p>
        <div className={stepStyles.actions}>
          <Button type="button" onClick={() => navigate(path("demo"))}>
            {t("resultSummary.otherScenario")}
          </Button>
          <Button type="button" variant="secondary" onClick={() => navigate(path("home"))}>
            {t("resultSummary.home")}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card as="section" className={stepStyles.step} aria-labelledby="scenario-result-heading">
      <h2 id="scenario-result-heading">{t("resultSummary.heading")}</h2>
      {!compact && state.endReason ? <p>{t(END_REASON_KEYS[state.endReason])}</p> : null}

      <ResultSection titleKey="realScenario.result.confirmedHeading" lines={data.confirmed} emptyKey="realScenario.result.confirmedEmpty" />
      <ResultSection titleKey="realScenario.result.pendingHeading" lines={data.pending} emptyKey="realScenario.result.pendingEmpty" />
      <ResultSection titleKey="realScenario.result.failedHeading" lines={data.failed} emptyKey="realScenario.result.failedEmpty" />

      {outbox ? <OutboxCard {...outbox} /> : null}

      {!compact ? (
        <>
          <p>{t("resultSummary.disclaimer")}</p>
          <RealWorkflowTimeline events={state.events} stepLabelKeys={definition.stepLabelKeys} emptyKey="realScenario.flow.empty" />
          {state.ticket?.ticketToken && state.analysisConsent ? <ConsentRevokeControl ticketToken={state.ticket.ticketToken} /> : null}
          <div className={stepStyles.actions}>
            <Button type="button" onClick={() => navigate(path("demo"))}>
              {t("resultSummary.otherScenario")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigate(path("home"))}>
              {t("resultSummary.home")}
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}
