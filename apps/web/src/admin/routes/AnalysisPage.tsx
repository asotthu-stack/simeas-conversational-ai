import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ANALYSIS_DIMENSIONS, type AnalysisDimension } from "@simeas/shared";
import { Badge, type BadgeStatus } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, type TranslationKey } from "../../i18n";
import { cancelAnalysisJob, createAnalysisJob, fetchAnalysisJobs } from "../api";
import { Notice } from "../components/Notice";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type AnalysisJob, type AnalysisJobState } from "../types";
import styles from "./AnalysisPage.module.css";

const DIMENSION_LABEL_KEY: Record<AnalysisDimension, TranslationKey> = {
  task_success: "admin.analysis.dimension.task_success",
  tool_usage: "admin.analysis.dimension.tool_usage",
  unsupported_claims: "admin.analysis.dimension.unsupported_claims",
  error_handling: "admin.analysis.dimension.error_handling",
  clarity: "admin.analysis.dimension.clarity",
  language: "admin.analysis.dimension.language",
  response_time: "admin.analysis.dimension.response_time",
  effort: "admin.analysis.dimension.effort",
  // Auftrag E8-10 §4 (Befund A-04): szenariospezifische Bewertungsmatrix-Kriterien, additiv zu
  // den acht Dimensionen oben (siehe packages/shared/src/admin-analysis.ts ANALYSIS_DIMENSIONS).
  intent_captured: "admin.analysis.dimension.intent_captured",
  knowledge_grounded: "admin.analysis.dimension.knowledge_grounded",
  tool_correct: "admin.analysis.dimension.tool_correct",
  consent_respected: "admin.analysis.dimension.consent_respected",
  outcome_truthful: "admin.analysis.dimension.outcome_truthful",
  limits_handled: "admin.analysis.dimension.limits_handled",
};

const STATE_BADGE: Record<AnalysisJobState, BadgeStatus> = {
  queued: "neutral",
  claimed: "warn",
  done: "ok",
  failed: "err",
  cancelled: "neutral",
};

const STATE_LABEL_KEY: Record<AnalysisJobState, TranslationKey> = {
  queued: "admin.analysis.state.queued",
  claimed: "admin.analysis.state.claimed",
  done: "admin.analysis.state.done",
  failed: "admin.analysis.state.failed",
  cancelled: "admin.analysis.state.cancelled",
};

function CreateJobForm({ onCreated, onUnauthorized }: { onCreated: () => void; onUnauthorized: () => void }) {
  const [sessionIdsText, setSessionIdsText] = useState("");
  const [dimensions, setDimensions] = useState<AnalysisDimension[]>([]);
  const [promptHint, setPromptHint] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  function toggleDimension(dimension: AnalysisDimension) {
    setDimensions((current) => (current.includes(dimension) ? current.filter((value) => value !== dimension) : [...current, dimension]));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const sessionIds = sessionIdsText
      .split(/[\s,]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (sessionIds.length === 0 || dimensions.length === 0) {
      setFeedback({ status: "err", text: t("admin.analysis.create.validationError") });
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await createAnalysisJob({ sessionIds, dimensions, kind: "session_quality", promptHint: promptHint.trim() || undefined });
      setFeedback({ status: "ok", text: t("admin.analysis.create.success") });
      setSessionIdsText("");
      setDimensions([]);
      setPromptHint("");
      onCreated();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.analysis.create.error") });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="analysis-create-heading">
      <h2 id="analysis-create-heading">{t("admin.analysis.create.heading")}</h2>
      <p>{t("admin.analysis.create.intro")}</p>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.field}>
          <label htmlFor="analysis-session-ids">{t("admin.analysis.create.sessionIdsLabel")}</label>
          <textarea id="analysis-session-ids" rows={2} value={sessionIdsText} onChange={(event) => setSessionIdsText(event.target.value)} />
        </div>
        <div className={styles.field}>
          <span>{t("admin.analysis.create.dimensionsLabel")}</span>
          <div className={styles.dimensionGrid} role="group" aria-label={t("admin.analysis.create.dimensionsLabel")}>
            {ANALYSIS_DIMENSIONS.map((dimension) => (
              <label key={dimension} className={styles.checkboxRow}>
                <input type="checkbox" checked={dimensions.includes(dimension)} onChange={() => toggleDimension(dimension)} />
                {t(DIMENSION_LABEL_KEY[dimension])}
              </label>
            ))}
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor="analysis-prompt-hint">{t("admin.analysis.create.promptHintLabel")}</label>
          <textarea id="analysis-prompt-hint" rows={2} value={promptHint} onChange={(event) => setPromptHint(event.target.value)} />
        </div>
        <div>
          <Button type="submit" loading={pending}>
            {t("admin.analysis.create.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Qualitätsbereich / Analyse-Warteschlange (Auftrag E7-04 §3): Aufträge anlegen, Zustand/Ergebnis sichtbar, abbrechen. */
export function AnalysisPage() {
  const { reportUnauthorized } = useAdminSession();
  const [items, setItems] = useState<AnalysisJob[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [cancelPendingId, setCancelPendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await fetchAnalysisJobs({ limit: 100 });
      setItems(result.items);
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCancel(id: string) {
    setReasonTouched(true);
    if (!isReasonValid(reason)) {
      return;
    }
    setCancelPendingId(id);
    try {
      await cancelAnalysisJob(id, reason);
      setReason("");
      setReasonTouched(false);
      await load();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
    } finally {
      setCancelPendingId(null);
    }
  }

  const columns: TableColumn<AnalysisJob>[] = [
    { key: "state", header: t("admin.analysis.column.state"), render: (row) => <Badge status={STATE_BADGE[row.state]}>{t(STATE_LABEL_KEY[row.state])}</Badge> },
    { key: "dimensions", header: t("admin.analysis.column.dimensions"), render: (row) => row.dimensions.map((dimension) => t(DIMENSION_LABEL_KEY[dimension])).join(", ") },
    { key: "sessions", header: t("admin.analysis.column.sessions"), render: (row) => String(row.sessionIds.length) },
    { key: "createdAt", header: t("admin.analysis.column.createdAt"), render: (row) => formatDateTime(row.createdAt) },
    { key: "details", header: t("admin.analysis.column.details"), render: (row) => <Link to={`/admin/qualitaet/${row.id}`}>{t("admin.analysis.viewDetails")}</Link> },
    {
      key: "cancel",
      header: t("admin.analysis.column.cancel"),
      render: (row) =>
        row.state === "queued" || row.state === "claimed" ? (
          <Button type="button" variant="secondary" size="sm" loading={cancelPendingId === row.id} onClick={() => void handleCancel(row.id)}>
            {t("admin.analysis.cancelButton")}
          </Button>
        ) : (
          "–"
        ),
    },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.analysis.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.analysis.loadError")}</Notice> : null}</div>

      <CreateJobForm onCreated={() => void load()} onUnauthorized={reportUnauthorized} />

      <Card as="section" className={styles.section} aria-labelledby="analysis-list-heading">
        <h2 id="analysis-list-heading">{t("admin.analysis.list.heading")}</h2>
        <ReasonField id="analysis-cancel-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <ResponsiveTable columns={columns} rows={items} rowKey={(row) => row.id} emptyLabel={t("admin.analysis.empty")} caption={t("admin.analysis.list.heading")} />
      </Card>
    </div>
  );
}
