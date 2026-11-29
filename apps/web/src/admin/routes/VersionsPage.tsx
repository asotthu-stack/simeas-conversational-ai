import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CONFIG_VERSION_KINDS, type ConfigVersionKind } from "@simeas/shared";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, tf, type TranslationKey } from "../../i18n";
import { captureConfigVersion, diffConfigVersions as fetchVersionDiff, fetchConfigVersions, restoreConfigVersion } from "../api";
import { ConfirmTypedAction } from "../components/ConfirmTypedAction";
import { Notice } from "../components/Notice";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type ConfigVersion, type ConfigVersionDiffEntry } from "../types";
import styles from "./VersionsPage.module.css";

const KIND_LABEL_KEY: Record<ConfigVersionKind, TranslationKey> = {
  agent_prompt: "admin.versions.kind.agent_prompt",
  workflow: "admin.versions.kind.workflow",
};

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return "–";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/**
 * Versionierung von Agent-Prompt und n8n-Workflows (Auftrag E7-04 §5, Etappenplan §9): nur
 * lesende Erfassung, serverseitiger Vergleich, Rückführung hinter einer zweistufigen
 * Bestätigung wie beim Notstopp (`ConfirmTypedAction`). Kein automatisches Veröffentlichen
 * aufgrund einer Analyse (Konzept §8) - das Zurückschreiben ist immer diese bewusste Aktion.
 */
export function VersionsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [kind, setKind] = useState<ConfigVersionKind>("agent_prompt");
  const [externalId, setExternalId] = useState("");
  const [versions, setVersions] = useState<ConfigVersion[]>([]);
  const [loadError, setLoadError] = useState(false);

  const [captureNote, setCaptureNote] = useState("");
  const [capturePending, setCapturePending] = useState(false);
  const [captureFeedback, setCaptureFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [diff, setDiff] = useState<ConfigVersionDiffEntry[] | null>(null);
  const [diffError, setDiffError] = useState(false);

  const [restoreId, setRestoreId] = useState("");
  const [restoreReason, setRestoreReason] = useState("");
  const [restoreReasonTouched, setRestoreReasonTouched] = useState(false);
  const [restorePending, setRestorePending] = useState(false);
  const [restoreFeedback, setRestoreFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await fetchConfigVersions({ kind, externalId: externalId.trim() || undefined });
      setVersions(result.items);
      setLoadError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setLoadError(true);
    }
  }, [kind, externalId, reportUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCapture(event: FormEvent) {
    event.preventDefault();
    if (!externalId.trim()) {
      setCaptureFeedback({ status: "err", text: t("admin.versions.capture.validationError") });
      return;
    }
    setCapturePending(true);
    setCaptureFeedback(null);
    try {
      const result = await captureConfigVersion({ kind, externalId: externalId.trim(), note: captureNote.trim() || undefined });
      setCaptureFeedback({ status: "ok", text: tf("admin.versions.capture.success", { versionLabel: result.versionLabel }) });
      setCaptureNote("");
      await load();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setCaptureFeedback({ status: "err", text: t("admin.versions.capture.error") });
    } finally {
      setCapturePending(false);
    }
  }

  async function handleDiff() {
    if (!fromId || !toId) return;
    try {
      const result = await fetchVersionDiff(fromId, toId);
      setDiff(result.diff);
      setDiffError(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setDiffError(true);
    }
  }

  async function handleRestore() {
    if (!restoreId) return;
    setRestoreReasonTouched(true);
    if (!isReasonValid(restoreReason)) {
      return;
    }
    setRestorePending(true);
    setRestoreFeedback(null);
    try {
      const result = await restoreConfigVersion(restoreId, restoreReason);
      setRestoreFeedback({ status: "ok", text: tf("admin.versions.restore.success", { versionId: result.restoredFromVersionId }) });
      setRestoreReason("");
      setRestoreReasonTouched(false);
      await load();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      setRestoreFeedback({ status: "err", text: t("admin.versions.restore.error") });
    } finally {
      setRestorePending(false);
    }
  }

  const columns: TableColumn<ConfigVersion>[] = [
    { key: "versionLabel", header: t("admin.versions.column.versionLabel"), render: (row) => row.versionLabel },
    { key: "capturedAt", header: t("admin.versions.column.capturedAt"), render: (row) => formatDateTime(row.capturedAt) },
    { key: "capturedByRole", header: t("admin.versions.column.capturedByRole"), render: (row) => row.capturedByRole ?? "–" },
    { key: "note", header: t("admin.versions.column.note"), render: (row) => row.note ?? "–" },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.versions.heading")}</h1>
      <p>{t("admin.versions.intro")}</p>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.versions.loadError")}</Notice> : null}</div>

      <Card as="section" className={styles.section} aria-labelledby="versions-filter-heading">
        <h2 id="versions-filter-heading">{t("admin.versions.filter.heading")}</h2>
        <div className={styles.row}>
          <div className={styles.field}>
            <label htmlFor="versions-kind">{t("admin.versions.filter.kindLabel")}</label>
            <select id="versions-kind" value={kind} onChange={(event) => setKind(event.target.value as ConfigVersionKind)}>
              {CONFIG_VERSION_KINDS.map((value) => (
                <option key={value} value={value}>
                  {t(KIND_LABEL_KEY[value])}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="versions-external-id">{t("admin.versions.filter.externalIdLabel")}</label>
            <input id="versions-external-id" type="text" value={externalId} onChange={(event) => setExternalId(event.target.value)} />
          </div>
        </div>
      </Card>

      <Card as="section" className={styles.section} aria-labelledby="versions-capture-heading">
        <h2 id="versions-capture-heading">{t("admin.versions.capture.heading")}</h2>
        <p>{t("admin.versions.capture.intro")}</p>
        <div aria-live="polite">{captureFeedback ? <Notice status={captureFeedback.status}>{captureFeedback.text}</Notice> : null}</div>
        <form onSubmit={handleCapture} className={styles.field}>
          <div className={styles.field}>
            <label htmlFor="versions-capture-note">{t("admin.versions.capture.noteLabel")}</label>
            <input id="versions-capture-note" type="text" value={captureNote} onChange={(event) => setCaptureNote(event.target.value)} />
          </div>
          <div>
            <Button type="submit" loading={capturePending}>
              {t("admin.versions.capture.submit")}
            </Button>
          </div>
        </form>
      </Card>

      <Card as="section" className={styles.section} aria-labelledby="versions-list-heading">
        <h2 id="versions-list-heading">{t("admin.versions.list.heading")}</h2>
        <ResponsiveTable columns={columns} rows={versions} rowKey={(row) => row.id} emptyLabel={t("admin.versions.empty")} caption={t("admin.versions.list.heading")} />
      </Card>

      <Card as="section" className={styles.section} aria-labelledby="versions-diff-heading">
        <h2 id="versions-diff-heading">{t("admin.versions.diff.heading")}</h2>
        <div className={styles.row}>
          <div className={styles.field}>
            <label htmlFor="versions-diff-from">{t("admin.versions.diff.fromLabel")}</label>
            <select id="versions-diff-from" value={fromId} onChange={(event) => setFromId(event.target.value)}>
              <option value="">{t("admin.versions.diff.choose")}</option>
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  {version.versionLabel} · {formatDateTime(version.capturedAt)}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="versions-diff-to">{t("admin.versions.diff.toLabel")}</label>
            <select id="versions-diff-to" value={toId} onChange={(event) => setToId(event.target.value)}>
              <option value="">{t("admin.versions.diff.choose")}</option>
              {versions.map((version) => (
                <option key={version.id} value={version.id}>
                  {version.versionLabel} · {formatDateTime(version.capturedAt)}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" disabled={!fromId || !toId} onClick={() => void handleDiff()}>
            {t("admin.versions.diff.compare")}
          </Button>
        </div>
        {diffError ? <Notice status="err">{t("admin.versions.diff.error")}</Notice> : null}
        {diff ? (
          diff.length === 0 ? (
            <p>{t("admin.versions.diff.empty")}</p>
          ) : (
            <table className={styles.diffTable}>
              <thead>
                <tr>
                  <th>{t("admin.versions.diff.column.path")}</th>
                  <th>{t("admin.versions.diff.column.before")}</th>
                  <th>{t("admin.versions.diff.column.after")}</th>
                </tr>
              </thead>
              <tbody>
                {diff.map((entry) => (
                  <tr key={entry.path}>
                    <td>{entry.path}</td>
                    <td>
                      <pre>{formatDiffValue(entry.before)}</pre>
                    </td>
                    <td>
                      <pre>{formatDiffValue(entry.after)}</pre>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}
      </Card>

      <Card as="section" className={styles.section} aria-labelledby="versions-restore-heading">
        <h2 id="versions-restore-heading">{t("admin.versions.restore.heading")}</h2>
        <p>{t("admin.versions.restore.intro")}</p>
        <div aria-live="polite">{restoreFeedback ? <Notice status={restoreFeedback.status}>{restoreFeedback.text}</Notice> : null}</div>
        <div className={styles.field}>
          <label htmlFor="versions-restore-select">{t("admin.versions.restore.selectLabel")}</label>
          <select id="versions-restore-select" value={restoreId} onChange={(event) => setRestoreId(event.target.value)}>
            <option value="">{t("admin.versions.diff.choose")}</option>
            {versions.map((version) => (
              <option key={version.id} value={version.id}>
                {version.versionLabel} · {formatDateTime(version.capturedAt)}
              </option>
            ))}
          </select>
        </div>
        <ReasonField id="versions-restore-reason" value={restoreReason} onChange={setRestoreReason} showError={restoreReasonTouched} />
        <ConfirmTypedAction
          confirmWord="WIEDERHERSTELLEN"
          switchLabel={t("admin.versions.restore.switchLabel")}
          inputLabel={t("admin.versions.restore.confirmInputLabel")}
          actionLabel={t("admin.versions.restore.button")}
          disabled={!restoreId}
          loading={restorePending}
          onConfirm={() => void handleRestore()}
        />
      </Card>
    </div>
  );
}
