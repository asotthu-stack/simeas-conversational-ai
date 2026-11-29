import { useCallback, useEffect, useState } from "react";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { t } from "../../i18n";
import { fetchAdminAudit } from "../api";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type AdminAuditEntry } from "../types";
import styles from "./AuditPage.module.css";

const PAGE_SIZE = 50;

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "–";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * Änderungsprotokoll (Auftrag §8): chronologische Liste, handelnde Rolle klar erkennbar
 * (Abnahmekriterium: Agentenaktionen müssen als solche erkennbar sein), Cursor-Blättern.
 */
export function AuditPage() {
  const { reportUnauthorized } = useAdminSession();
  const [entries, setEntries] = useState<AdminAuditEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      try {
        const result = await fetchAdminAudit({ limit: PAGE_SIZE, cursor });
        setEntries((current) => (cursor ? [...current, ...result.entries] : result.entries));
        setNextCursor(result.nextCursor);
        setLoadError(false);
      } catch (error) {
        if (isAdminSessionExpired(error)) {
          reportUnauthorized();
          return;
        }
        setLoadError(true);
      }
    },
    [reportUnauthorized],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function handleLoadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    await load(nextCursor);
    setLoadingMore(false);
  }

  const columns: TableColumn<AdminAuditEntry>[] = [
    { key: "time", header: t("admin.audit.column.time"), render: (row) => formatDateTime(row.createdAt) },
    {
      key: "actor",
      header: t("admin.audit.column.actor"),
      render: (row) => (row.actorRole ? <Badge status={row.actorRole === "agent" ? "neutral" : "ok"}>{t(`admin.audit.actorRole.${row.actorRole}`)}</Badge> : "–"),
    },
    { key: "action", header: t("admin.audit.column.action"), render: (row) => row.action },
    { key: "target", header: t("admin.audit.column.target"), render: (row) => row.target ?? "–" },
    { key: "oldValue", header: t("admin.audit.column.oldValue"), render: (row) => <span className={styles.value}>{formatValue(row.oldValue)}</span> },
    { key: "newValue", header: t("admin.audit.column.newValue"), render: (row) => <span className={styles.value}>{formatValue(row.newValue)}</span> },
    { key: "reason", header: t("admin.audit.column.reason"), render: (row) => row.reason ?? "–" },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.audit.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.audit.loadError")}</Notice> : null}</div>

      <ResponsiveTable columns={columns} rows={entries} rowKey={(row) => row.id} emptyLabel={t("admin.audit.empty")} caption={t("admin.audit.heading")} />

      {nextCursor ? (
        <div className={styles.footer}>
          <Button type="button" variant="secondary" loading={loadingMore} onClick={() => void handleLoadMore()}>
            {t("admin.audit.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
