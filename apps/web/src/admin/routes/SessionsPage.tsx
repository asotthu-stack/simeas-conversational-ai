import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ScenarioId, SessionState } from "@simeas/shared";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { t, type TranslationKey } from "../../i18n";
import { fetchAdminSessions } from "../api";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { isAdminSessionExpired, type AdminSessionListItem } from "../types";
import styles from "./SessionsPage.module.css";

const SESSION_STATES: SessionState[] = ["preparing", "connecting", "active", "ended", "expired", "aborted"];
const STATE_LABEL_KEY: Record<SessionState, TranslationKey> = {
  preparing: "admin.sessions.state.preparing",
  connecting: "admin.sessions.state.connecting",
  active: "admin.sessions.state.active",
  ended: "admin.sessions.state.ended",
  expired: "admin.sessions.state.expired",
  aborted: "admin.sessions.state.aborted",
};

const SCENARIOS: LabelledScenarioId[] = ["shop", "support", "hotel", "techsupport", "emotive"];
// `emotive` (Patientenservice, Auftrag E15-04b §5): deutsche Bezeichnung statt roher Kennung.
type LabelledScenarioId = ScenarioId;
const SCENARIO_LABEL_KEY: Record<LabelledScenarioId, TranslationKey> = {
  shop: "scenario.shop.title",
  support: "scenario.support.title",
  hotel: "scenario.hotel.title",
  techsupport: "scenario.techsupport.title",
  emotive: "scenario.emotive.title",
};

const PAGE_SIZE = 50;

/** Sitzungsliste mit Filtern (Auftrag §7): Zustand, Szenario, Zeitraum; ohne Transkript/Audio. */
export function SessionsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [items, setItems] = useState<AdminSessionListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [state, setState] = useState("");
  const [scenario, setScenario] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Auftrag E8-10b §2: blendet Sitzungen mit einem Testticket aus (eigene Hotline-Tests des Betreibers).
  const [excludeTestSessions, setExcludeTestSessions] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      try {
        const result = await fetchAdminSessions({
          state: state || undefined,
          scenario: scenario || undefined,
          from: from ? new Date(from).toISOString() : undefined,
          to: to ? new Date(to).toISOString() : undefined,
          cursor,
          limit: PAGE_SIZE,
          excludeTestSessions: excludeTestSessions || undefined,
        });
        setItems((current) => (cursor ? [...current, ...result.items] : result.items));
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
    [state, scenario, from, to, excludeTestSessions, reportUnauthorized],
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

  const columns: TableColumn<AdminSessionListItem>[] = [
    {
      key: "scenario",
      header: t("admin.sessions.column.scenario"),
      render: (row) => <Link to={`/admin/sitzungen/${row.id}`}>{SCENARIO_LABEL_KEY[row.scenario as LabelledScenarioId] ? t(SCENARIO_LABEL_KEY[row.scenario as LabelledScenarioId]) : row.scenario}</Link>,
    },
    { key: "kind", header: t("admin.sessions.column.kind"), render: (row) => (row.ticketKind === "test" ? <Badge status="neutral">{t("admin.sessions.kind.test")}</Badge> : null) },
    { key: "state", header: t("admin.sessions.column.state"), render: (row) => (STATE_LABEL_KEY[row.state as SessionState] ? t(STATE_LABEL_KEY[row.state as SessionState]) : row.state) },
    {
      key: "endReason",
      header: t("admin.sessions.column.endReason"),
      // Backend liefert `endReason` derzeit als reine Abschrift des Sitzungszustands (`apps/api/src/routes/admin/data.ts`),
      // deshalb dieselbe Textzuordnung wie bei "Zustand" - eine eigenständige Ursache liefert der Vertrag (noch) nicht.
      render: (row) => (STATE_LABEL_KEY[row.endReason as SessionState] ? t(STATE_LABEL_KEY[row.endReason as SessionState]) : row.endReason),
    },
    { key: "duration", header: t("admin.sessions.column.duration"), render: (row) => (row.durationSeconds !== null ? `${row.durationSeconds}s` : "–") },
    { key: "budget", header: t("admin.sessions.column.budget"), render: (row) => `${row.budgetSeconds}s` },
    { key: "createdAt", header: t("admin.sessions.column.createdAt"), render: (row) => formatDateTime(row.createdAt) },
    { key: "details", header: t("admin.sessions.column.details"), render: (row) => <Link to={`/admin/sitzungen/${row.id}`}>{t("admin.sessions.viewDetails")}</Link> },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.sessions.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.sessions.loadError")}</Notice> : null}</div>

      <div className={styles.filters}>
        <div className={styles.field}>
          <label htmlFor="sessions-state">{t("admin.sessions.filter.stateLabel")}</label>
          <select id="sessions-state" value={state} onChange={(event) => setState(event.target.value)}>
            <option value="">{t("admin.sessions.filter.allStates")}</option>
            {SESSION_STATES.map((value) => (
              <option key={value} value={value}>
                {t(STATE_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="sessions-scenario">{t("admin.sessions.filter.scenarioLabel")}</label>
          <select id="sessions-scenario" value={scenario} onChange={(event) => setScenario(event.target.value)}>
            <option value="">{t("admin.sessions.filter.allScenarios")}</option>
            {SCENARIOS.map((value) => (
              <option key={value} value={value}>
                {t(SCENARIO_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="sessions-from">{t("admin.sessions.filter.fromLabel")}</label>
          <input id="sessions-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="sessions-to">{t("admin.sessions.filter.toLabel")}</label>
          <input id="sessions-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={excludeTestSessions} onChange={(event) => setExcludeTestSessions(event.target.checked)} />
          {t("admin.sessions.filter.excludeTestSessions")}
        </label>
      </div>

      <ResponsiveTable columns={columns} rows={items} rowKey={(row) => row.id} emptyLabel={t("admin.sessions.empty")} caption={t("admin.sessions.heading")} />

      {nextCursor ? (
        <div className={styles.footer}>
          <Button type="button" variant="secondary" loading={loadingMore} onClick={() => void handleLoadMore()}>
            {t("admin.sessions.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
