import {
  DEFAULT_CRITERION_RESULT,
  SCENARIO_QUALITY_CRITERIA,
  SCENARIO_QUALITY_CRITERION_IDS,
  type CriterionResult,
  type Finding,
  type FindingSource,
  type ScenarioQualityCriterionDefinition,
} from "@simeas/shared";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Badge, type BadgeStatus } from "../../components/Badge";
import { Card } from "../../components/Card";
import { t, tf } from "../../i18n";
import { fetchAdminSessionDetail, fetchFindings } from "../api";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { TranscriptPanel } from "../components/TranscriptPanel";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type AdminSessionClientEvent, type AdminSessionDetailResponse, type AdminSessionEvent } from "../types";
import styles from "./DetailPage.module.css";

const SCENARIO_QUALITY_CRITERIA_BY_ID = SCENARIO_QUALITY_CRITERIA as Record<string, ScenarioQualityCriterionDefinition[]>;
const SCENARIO_CRITERION_ID_SET = new Set<string>(SCENARIO_QUALITY_CRITERION_IDS);

const CRITERION_RESULT_BADGE: Record<CriterionResult, BadgeStatus> = {
  bestanden: "ok",
  nicht_bestanden: "err",
  nicht_beurteilbar: "neutral",
};

/** Verweis auf Transkriptstelle/Tool-Call-ID (Auftrag E8-10 §4): zeigt, was von den drei möglichen `FindingSource`-Feldern vorliegt. */
function formatFindingSource(source: FindingSource | undefined): string {
  if (!source) return t("admin.sessions.detail.qualityMatrix.source.none");
  if (source.turnIndex !== undefined) return tf("admin.sessions.detail.qualityMatrix.source.turn", { index: source.turnIndex });
  if (source.eventId !== undefined) return tf("admin.sessions.detail.qualityMatrix.source.tool", { id: source.eventId });
  if (source.timestamp !== undefined) return formatDateTime(source.timestamp);
  return t("admin.sessions.detail.qualityMatrix.source.none");
}

/** Auftrag E8-14 §1: "Zeit bis zur ersten Agentenansage"/Neuaufbau ja-nein aus der rohen Ereignisliste ableiten. */
function summarizeConnectionTimeline(events: AdminSessionClientEvent[]): { firstAgentMs: number | null; reconnected: boolean } {
  const firstAgent = events.find((event) => event.type === "first_agent_message" || event.type === "first_agent_audio");
  const reconnected = events.some((event) => event.type === "reconnect_started");
  return { firstAgentMs: firstAgent ? firstAgent.msSinceTokenReceived : null, reconnected };
}

interface QualityMatrixRow {
  criterion: ScenarioQualityCriterionDefinition;
  result: CriterionResult;
  source?: FindingSource;
}

function buildQualityMatrixRows(scenario: string, findings: Finding[]): QualityMatrixRow[] {
  const criteria = SCENARIO_QUALITY_CRITERIA_BY_ID[scenario];
  if (!criteria) return [];
  // Findings kommen absteigend nach createdAt (Backend-Sortierung) - der erste Treffer je
  // Kriterium ist damit bereits der jüngste Befund.
  const bySessionDimension = new Map<string, Finding>();
  for (const finding of findings) {
    if (finding.dimension && SCENARIO_CRITERION_ID_SET.has(finding.dimension) && !bySessionDimension.has(finding.dimension)) {
      bySessionDimension.set(finding.dimension, finding);
    }
  }
  return criteria.map((criterion) => {
    const finding = bySessionDimension.get(criterion.id);
    return { criterion, result: finding?.criterionResult ?? DEFAULT_CRITERION_RESULT, source: finding?.sources[0] };
  });
}

/** Sitzungsdetail (Auftrag §7): technische Ereignisse, kein Transkript (E7-03), kein Audio. */
export function SessionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { reportUnauthorized } = useAdminSession();
  const [session, setSession] = useState<AdminSessionDetailResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingsLoadError, setFindingsLoadError] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchAdminSessionDetail(id);
      setSession(result);
      setNotFound(false);
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      if (error instanceof AdminApiError && error.code === "not_found") {
        setNotFound(true);
        return;
      }
      setLoadError(true);
    }
  }, [id, reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    fetchFindings({ sessionId: id, limit: 200 })
      .then((response) => {
        if (!cancelled) setFindings(response.items);
      })
      .catch((error) => {
        if (cancelled) return;
        if (isAdminSessionExpired(error)) {
          reportUnauthorized();
          return;
        }
        setFindingsLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, reportUnauthorized]);

  const qualityMatrixColumns: TableColumn<QualityMatrixRow>[] = [
    { key: "criterion", header: t("admin.sessions.detail.qualityMatrix.column.criterion"), render: (row) => row.criterion.labelDe },
    { key: "result", header: t("admin.sessions.detail.qualityMatrix.column.result"), render: (row) => <Badge status={CRITERION_RESULT_BADGE[row.result]}>{t(`admin.sessions.detail.qualityMatrix.result.${row.result}`)}</Badge> },
    { key: "source", header: t("admin.sessions.detail.qualityMatrix.column.source"), render: (row) => formatFindingSource(row.source) },
  ];

  const columns: TableColumn<AdminSessionEvent>[] = [
    { key: "sequence", header: t("admin.sessions.detail.events.column.sequence"), render: (row) => String(row.sequence) },
    { key: "step", header: t("admin.sessions.detail.events.column.step"), render: (row) => row.stepId },
    { key: "status", header: t("admin.sessions.detail.events.column.status"), render: (row) => row.status },
    { key: "timestamp", header: t("admin.sessions.detail.events.column.timestamp"), render: (row) => formatDateTime(row.timestamp) },
  ];

  const connectionColumns: TableColumn<AdminSessionClientEvent>[] = [
    { key: "type", header: t("admin.sessions.detail.connection.column.type"), render: (row) => row.type },
    { key: "ms", header: t("admin.sessions.detail.connection.column.ms"), render: (row) => String(row.msSinceTokenReceived) },
    { key: "detail", header: t("admin.sessions.detail.connection.column.detail"), render: (row) => row.detail ?? "" },
    { key: "timestamp", header: t("admin.sessions.detail.connection.column.timestamp"), render: (row) => formatDateTime(row.clientTimestamp) },
  ];

  return (
    <div className={styles.page}>
      <p>
        <Link to="/admin/sitzungen">{t("admin.backToList")}</Link>
      </p>
      <h1>{t("admin.sessions.detail.heading")}</h1>

      <div aria-live="polite">
        {notFound ? <Notice status="err">{t("admin.sessions.detail.notFound")}</Notice> : null}
        {loadError ? <Notice status="err">{t("admin.sessions.detail.loadError")}</Notice> : null}
      </div>

      {session ? (
        <>
          <Card as="section" className={styles.section} aria-labelledby="session-detail-heading">
            <h2 id="session-detail-heading">{session.id}</h2>
            {session.ticketKind === "test" ? (
              <p>
                <Badge status="neutral">{t("admin.sessions.kind.test")}</Badge>
              </p>
            ) : null}
            <p>{tf("admin.sessions.detail.scenario", { scenario: session.scenario })}</p>
            {session.roleLabel ? <p>{tf("admin.sessions.detail.role", { role: session.roleLabel })}</p> : null}
            <p>{tf("admin.sessions.detail.state", { state: session.state })}</p>
            <p>{tf("admin.sessions.detail.mode", { mode: session.mode })}</p>
            <p>{tf("admin.sessions.detail.budget", { budget: `${session.budgetSeconds}s` })}</p>
            {session.startedAt ? <p>{tf("admin.sessions.detail.startedAt", { date: formatDateTime(session.startedAt) })}</p> : null}
            {session.endedAt ? <p>{tf("admin.sessions.detail.endedAt", { date: formatDateTime(session.endedAt) })}</p> : null}
            {session.reservedUntil ? <p>{tf("admin.sessions.detail.reservedUntil", { date: formatDateTime(session.reservedUntil) })}</p> : null}
            {session.elevenlabsDurationSecs !== null ? <p>{tf("admin.sessions.detail.elevenlabsDuration", { seconds: session.elevenlabsDurationSecs })}</p> : null}
            {session.elevenlabsCostCredits !== null ? <p>{tf("admin.sessions.detail.elevenlabsCost", { credits: session.elevenlabsCostCredits })}</p> : null}
            {session.callReport && !session.callReport.billed ? (
              <p>
                <Badge status="neutral">{t("admin.sessions.detail.notBilled")}</Badge>
              </p>
            ) : null}
            {session.ticketEmailMasked ? <p>{tf("admin.sessions.detail.ticketEmail", { email: session.ticketEmailMasked })}</p> : null}
          </Card>

          <Card as="section" className={styles.section} aria-labelledby="session-connection-heading">
            <h2 id="session-connection-heading">{t("admin.sessions.detail.connection.heading")}</h2>
            {(() => {
              const summary = summarizeConnectionTimeline(session.clientEvents);
              return (
                <>
                  <p>{summary.firstAgentMs !== null ? tf("admin.sessions.detail.connection.firstAgentMessage", { seconds: (summary.firstAgentMs / 1000).toFixed(1) }) : t("admin.sessions.detail.connection.firstAgentMessageUnknown")}</p>
                  <p>{summary.reconnected ? t("admin.sessions.detail.connection.reconnected") : t("admin.sessions.detail.connection.notReconnected")}</p>
                </>
              );
            })()}
            <ResponsiveTable
              columns={connectionColumns}
              rows={session.clientEvents}
              rowKey={(row) => `${row.type}-${row.msSinceTokenReceived}`}
              emptyLabel={t("admin.sessions.detail.connection.empty")}
              caption={t("admin.sessions.detail.connection.heading")}
            />
          </Card>

          <Card as="section" className={styles.section} aria-labelledby="session-events-heading">
            <h2 id="session-events-heading">{t("admin.sessions.detail.events.heading")}</h2>
            <ResponsiveTable
              columns={columns}
              rows={session.events}
              rowKey={(row) => `${row.sequence}-${row.stepId}`}
              emptyLabel={t("admin.sessions.detail.events.empty")}
              caption={t("admin.sessions.detail.events.heading")}
            />
          </Card>

          <Card as="section" className={styles.section} aria-labelledby="session-transcript-heading">
            <h2 id="session-transcript-heading">{t("admin.sessions.detail.transcript.heading")}</h2>
            <TranscriptPanel sessionId={session.id} />
          </Card>

          {SCENARIO_QUALITY_CRITERIA_BY_ID[session.scenario] ? (
            <Card as="section" className={styles.section} aria-labelledby="session-quality-matrix-heading">
              <h2 id="session-quality-matrix-heading">{t("admin.sessions.detail.qualityMatrix.heading")}</h2>
              {findingsLoadError ? <Notice status="err">{t("admin.sessions.detail.qualityMatrix.loadError")}</Notice> : null}
              <ResponsiveTable
                columns={qualityMatrixColumns}
                rows={buildQualityMatrixRows(session.scenario, findings)}
                rowKey={(row) => row.criterion.id}
                emptyLabel={t("admin.sessions.detail.qualityMatrix.empty")}
                caption={t("admin.sessions.detail.qualityMatrix.heading")}
              />
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
