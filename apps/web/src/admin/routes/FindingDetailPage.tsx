import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { FINDING_STATUSES, type FindingStatus } from "@simeas/shared";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, tf, type TranslationKey } from "../../i18n";
import { fetchFindingDetail, updateFindingStatus } from "../api";
import { Notice } from "../components/Notice";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type Finding } from "../types";
import pageStyles from "./DetailPage.module.css";

const STATUS_LABEL_KEY: Record<FindingStatus, TranslationKey> = {
  open: "admin.findings.status.open",
  accepted: "admin.findings.status.accepted",
  rejected: "admin.findings.status.rejected",
  implemented: "admin.findings.status.implemented",
};

/** Befunddetail (Auftrag E7-04 §4): Quellenstellen, Status mit Begründung; jede Änderung im Änderungsprotokoll. */
export function FindingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { reportUnauthorized } = useAdminSession();
  const [finding, setFinding] = useState<Finding | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [status, setStatus] = useState<FindingStatus>("open");
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchFindingDetail(id);
      setFinding(result);
      setStatus(result.status);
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

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!id) return;
    setReasonTouched(true);
    if (!isReasonValid(reason)) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await updateFindingStatus(id, status, reason);
      setFeedback({ status: "ok", text: t("admin.findings.detail.statusSaved") });
      setReason("");
      setReasonTouched(false);
      await load();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.findings.detail.statusError") });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={pageStyles.page}>
      <p>
        <Link to="/admin/befunde">{t("admin.backToList")}</Link>
      </p>
      <h1>{t("admin.findings.detail.heading")}</h1>
      <div aria-live="polite">
        {notFound ? <Notice status="err">{t("admin.findings.detail.notFound")}</Notice> : null}
        {loadError ? <Notice status="err">{t("admin.findings.detail.loadError")}</Notice> : null}
      </div>

      {finding ? (
        <>
          <Card as="section" className={pageStyles.section} aria-labelledby="finding-detail-heading">
            <h2 id="finding-detail-heading">{finding.summary ?? t("admin.findings.detail.noSummary")}</h2>
            {finding.suggestion ? <p>{tf("admin.findings.detail.suggestion", { suggestion: finding.suggestion })}</p> : null}
            <p>
              <Link to={`/admin/sitzungen/${finding.sessionId}`}>{tf("admin.findings.detail.session", { sessionId: finding.sessionId })}</Link>
            </p>
            <p>{tf("admin.findings.detail.createdAt", { date: formatDateTime(finding.createdAt) })}</p>

            <h3>{t("admin.findings.detail.sourcesHeading")}</h3>
            <ul>
              {finding.sources.map((source, index) => (
                <li key={index}>
                  {tf("admin.findings.detail.sourceLine", {
                    sessionId: source.sessionId,
                    location: source.turnIndex !== undefined ? `Turn ${source.turnIndex}` : (source.timestamp ?? source.eventId ?? "?"),
                  })}
                </li>
              ))}
            </ul>
          </Card>

          <Card as="section" className={pageStyles.section} aria-labelledby="finding-status-heading">
            <h2 id="finding-status-heading">{t("admin.findings.detail.statusHeading")}</h2>
            <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
            <form onSubmit={handleSubmit}>
              <select aria-label={t("admin.findings.detail.statusSelectLabel")} value={status} onChange={(event) => setStatus(event.target.value as FindingStatus)}>
                {FINDING_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(STATUS_LABEL_KEY[value])}
                  </option>
                ))}
              </select>
              <ReasonField id="finding-status-reason" value={reason} onChange={setReason} showError={reasonTouched} />
              <Button type="submit" loading={pending}>
                {t("admin.findings.detail.statusSubmit")}
              </Button>
            </form>
          </Card>
        </>
      ) : null}
    </div>
  );
}
