import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { AnalysisDimension } from "@simeas/shared";
import { Badge } from "../../components/Badge";
import { Card } from "../../components/Card";
import { t, tf, type TranslationKey } from "../../i18n";
import { fetchAnalysisJobDetail } from "../api";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type AnalysisJobDetailResponse, type Finding } from "../types";
import styles from "./AnalysisPage.module.css";
import detailStyles from "./DetailPage.module.css";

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

/** Analyseauftrag-Detail (Auftrag E7-04 §3): Zustand, Fehler, gelieferte Befunde dieses Auftrags. */
export function AnalysisJobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { reportUnauthorized } = useAdminSession();
  const [job, setJob] = useState<AnalysisJobDetailResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchAnalysisJobDetail(id);
      setJob(result);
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

  const columns: TableColumn<Finding>[] = [
    { key: "dimension", header: t("admin.findings.column.dimension"), render: (row) => (row.dimension ? t(DIMENSION_LABEL_KEY[row.dimension]) : "–") },
    { key: "severity", header: t("admin.findings.column.severity"), render: (row) => row.severity ?? "–" },
    { key: "summary", header: t("admin.findings.column.summary"), render: (row) => row.summary ?? "–" },
    { key: "status", header: t("admin.findings.column.status"), render: (row) => t(`admin.findings.status.${row.status}` as TranslationKey) },
    { key: "details", header: t("admin.findings.column.details"), render: (row) => <Link to={`/admin/befunde/${row.id}`}>{t("admin.findings.viewDetails")}</Link> },
  ];

  return (
    <div className={detailStyles.page}>
      <p>
        <Link to="/admin/qualitaet">{t("admin.backToList")}</Link>
      </p>
      <h1>{t("admin.analysis.detail.heading")}</h1>
      <div aria-live="polite">
        {notFound ? <Notice status="err">{t("admin.analysis.detail.notFound")}</Notice> : null}
        {loadError ? <Notice status="err">{t("admin.analysis.detail.loadError")}</Notice> : null}
      </div>

      {job ? (
        <>
          <Card as="section" className={styles.section} aria-labelledby="analysis-job-heading">
            <h2 id="analysis-job-heading">
              <Badge status={job.state === "done" ? "ok" : job.state === "failed" ? "err" : job.state === "claimed" ? "warn" : "neutral"}>{t(`admin.analysis.state.${job.state}` as TranslationKey)}</Badge>
            </h2>
            <p>{tf("admin.analysis.detail.dimensions", { dimensions: job.dimensions.map((dimension) => t(DIMENSION_LABEL_KEY[dimension])).join(", ") })}</p>
            <p>{tf("admin.analysis.detail.sessions", { count: job.sessionIds.length })}</p>
            <p>{tf("admin.analysis.detail.createdAt", { date: formatDateTime(job.createdAt) })}</p>
            {job.finishedAt ? <p>{tf("admin.analysis.detail.finishedAt", { date: formatDateTime(job.finishedAt) })}</p> : null}
            {job.error ? <p>{tf("admin.analysis.detail.error", { error: job.error })}</p> : null}
          </Card>

          <Card as="section" className={styles.section} aria-labelledby="analysis-job-findings-heading">
            <h2 id="analysis-job-findings-heading">{t("admin.analysis.detail.findingsHeading")}</h2>
            <ResponsiveTable columns={columns} rows={job.findings} rowKey={(row) => row.id} emptyLabel={t("admin.analysis.detail.findingsEmpty")} caption={t("admin.analysis.detail.findingsHeading")} />
          </Card>
        </>
      ) : null}
    </div>
  );
}
