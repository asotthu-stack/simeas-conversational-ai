import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ANALYSIS_DIMENSIONS, ANALYSIS_SEVERITIES, FINDING_STATUSES, type AnalysisDimension, type AnalysisSeverity, type FindingStatus } from "@simeas/shared";
import { t, type TranslationKey } from "../../i18n";
import { fetchFindings } from "../api";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type Finding } from "../types";
import styles from "./FindingsPage.module.css";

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

const SEVERITY_LABEL_KEY: Record<AnalysisSeverity, TranslationKey> = {
  info: "admin.findings.severity.info",
  minor: "admin.findings.severity.minor",
  major: "admin.findings.severity.major",
  critical: "admin.findings.severity.critical",
};

const STATUS_LABEL_KEY: Record<FindingStatus, TranslationKey> = {
  open: "admin.findings.status.open",
  accepted: "admin.findings.status.accepted",
  rejected: "admin.findings.status.rejected",
  implemented: "admin.findings.status.implemented",
};

/** Befundansicht (Auftrag E7-04 §4): Liste mit Filter nach Dimension, Schweregrad, Sitzung, Status, Zeitraum. */
export function FindingsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [items, setItems] = useState<Finding[]>([]);
  const [dimension, setDimension] = useState("");
  const [severity, setSeverity] = useState("");
  const [status, setStatus] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await fetchFindings({
        dimension: dimension || undefined,
        severity: severity || undefined,
        status: status || undefined,
        sessionId: sessionId || undefined,
        limit: 100,
      });
      setItems(result.items);
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [dimension, severity, status, sessionId, reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: TableColumn<Finding>[] = [
    { key: "dimension", header: t("admin.findings.column.dimension"), render: (row) => (row.dimension ? t(DIMENSION_LABEL_KEY[row.dimension]) : "–") },
    { key: "severity", header: t("admin.findings.column.severity"), render: (row) => (row.severity ? t(SEVERITY_LABEL_KEY[row.severity]) : "–") },
    { key: "summary", header: t("admin.findings.column.summary"), render: (row) => row.summary ?? "–" },
    { key: "session", header: t("admin.findings.column.session"), render: (row) => <Link to={`/admin/sitzungen/${row.sessionId}`}>{row.sessionId.slice(0, 8)}…</Link> },
    { key: "status", header: t("admin.findings.column.status"), render: (row) => t(STATUS_LABEL_KEY[row.status]) },
    { key: "createdAt", header: t("admin.findings.column.createdAt"), render: (row) => formatDateTime(row.createdAt) },
    { key: "details", header: t("admin.findings.column.details"), render: (row) => <Link to={`/admin/befunde/${row.id}`}>{t("admin.findings.viewDetails")}</Link> },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.findings.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.findings.loadError")}</Notice> : null}</div>

      <div className={styles.filters}>
        <div className={styles.field}>
          <label htmlFor="findings-dimension">{t("admin.findings.filter.dimensionLabel")}</label>
          <select id="findings-dimension" value={dimension} onChange={(event) => setDimension(event.target.value)}>
            <option value="">{t("admin.findings.filter.all")}</option>
            {ANALYSIS_DIMENSIONS.map((value) => (
              <option key={value} value={value}>
                {t(DIMENSION_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="findings-severity">{t("admin.findings.filter.severityLabel")}</label>
          <select id="findings-severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>
            <option value="">{t("admin.findings.filter.all")}</option>
            {ANALYSIS_SEVERITIES.map((value) => (
              <option key={value} value={value}>
                {t(SEVERITY_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="findings-status">{t("admin.findings.filter.statusLabel")}</label>
          <select id="findings-status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t("admin.findings.filter.all")}</option>
            {FINDING_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(STATUS_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="findings-session">{t("admin.findings.filter.sessionLabel")}</label>
          <input id="findings-session" type="text" value={sessionId} onChange={(event) => setSessionId(event.target.value)} />
        </div>
      </div>

      <ResponsiveTable columns={columns} rows={items} rowKey={(row) => row.id} emptyLabel={t("admin.findings.empty")} caption={t("admin.findings.heading")} />
    </div>
  );
}
