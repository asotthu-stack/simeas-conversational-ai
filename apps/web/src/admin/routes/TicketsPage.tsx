import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { RELEASED_WEB_LANGUAGES, type ReleasedWebLanguage, type ScenarioId, type TicketState } from "@simeas/shared";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, tf, type TranslationKey } from "../../i18n";
import { fetchAdminTickets, fetchApplicationTickets, issueApplicationTicket, issueTestTicket } from "../api";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { Notice } from "../components/Notice";
import { ResponsiveTable, type TableColumn } from "../components/ResponsiveTable";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type AdminApplicationTicketListItem, type AdminTicketListItem } from "../types";
import styles from "./TicketsPage.module.css";

const DEFAULT_BUDGET_MINUTES = 60;
const DEFAULT_VALID_DAYS = 3;

const DEFAULT_APPLICATION_BUDGET_MINUTES = 30;
const DEFAULT_APPLICATION_VALID_DAYS = 14;

// `emotive` (Patientenservice, Auftrag E15-04b §5): deutsche Bezeichnung statt roher Kennung.
type LabelledScenarioId = ScenarioId;
const SCENARIO_LABEL_KEY: Record<LabelledScenarioId, TranslationKey> = {
  shop: "scenario.shop.title",
  support: "scenario.support.title",
  hotel: "scenario.hotel.title",
  techsupport: "scenario.techsupport.title",
  emotive: "scenario.emotive.title",
};

function scenarioLabel(id: string): string {
  const key = SCENARIO_LABEL_KEY[id as LabelledScenarioId];
  return key ? t(key) : id;
}

const LANGUAGE_LABEL_KEY: Record<ReleasedWebLanguage, TranslationKey> = {
  de: "admin.tickets.application.language.de",
  en: "admin.tickets.application.language.en",
  hu: "admin.tickets.application.language.hu",
};

/** Auftrag E8-10b §2: Karte "Testticket ausstellen" - Andreas testet ohne die öffentlichen Tageskontingente zu berühren. */
function TestTicketForm({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [label, setLabel] = useState("");
  const [budgetMinutes, setBudgetMinutes] = useState(DEFAULT_BUDGET_MINUTES);
  const [validDays, setValidDays] = useState(DEFAULT_VALID_DAYS);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);
  const [issued, setIssued] = useState<{ code: string; expiresAt: string; budgetSeconds: number } | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || label.trim().length < 1) {
      return;
    }
    setPending(true);
    setFeedback(null);
    setIssued(null);
    setCopied(false);
    try {
      const result = await issueTestTicket({ label: label.trim(), budgetMinutes, validDays, reason });
      setIssued(result);
      setFeedback({ status: "ok", text: t("admin.tickets.test.success") });
      setLabel("");
      setReason("");
      setReasonTouched(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      const code = error instanceof AdminApiError ? error.code : "unknown";
      const key: TranslationKey = code === "maintenance" ? "admin.tickets.test.error.maintenance" : code === "capacity" ? "admin.tickets.test.error.capacity" : "admin.tickets.test.error.unknown";
      setFeedback({ status: "err", text: t(key) });
    } finally {
      setPending(false);
    }
  }

  async function handleCopy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopied(true);
    } catch {
      // Zwischenablage kann fehlschlagen (Berechtigung/unsicherer Kontext) - der Code bleibt
      // sichtbar, damit er von Hand abgeschrieben werden kann.
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="test-ticket-heading">
      <h2 id="test-ticket-heading">{t("admin.tickets.test.heading")}</h2>
      <p>{t("admin.tickets.test.intro")}</p>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      {issued ? (
        <div className={styles.codeReveal}>
          <p>
            {t("admin.tickets.test.codeLabel")} <code>{issued.code}</code>
          </p>
          <p>{t("admin.tickets.test.codeHint")}</p>
          <p>{t("admin.tickets.test.redeemHint")}</p>
          <p>{tf("admin.tickets.test.expiresAt", { date: formatDateTime(issued.expiresAt) })}</p>
          <div>
            <Button type="button" variant="secondary" onClick={() => void handleCopy()}>
              {copied ? t("admin.tickets.test.copied") : t("admin.tickets.test.copy")}
            </Button>
          </div>
        </div>
      ) : null}
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.field}>
          <label htmlFor="test-ticket-label">{t("admin.tickets.test.labelLabel")}</label>
          <input id="test-ticket-label" type="text" maxLength={60} value={label} onChange={(event) => setLabel(event.target.value)} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="test-ticket-budget">{t("admin.tickets.test.budgetLabel")}</label>
          <input
            id="test-ticket-budget"
            type="number"
            min={15}
            max={240}
            value={budgetMinutes}
            onChange={(event) => setBudgetMinutes(Number(event.target.value))}
            required
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="test-ticket-days">{t("admin.tickets.test.validDaysLabel")}</label>
          <input id="test-ticket-days" type="number" min={1} max={7} value={validDays} onChange={(event) => setValidDays(Number(event.target.value))} required />
        </div>
        <ReasonField id="test-ticket-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending}>
            {t("admin.tickets.test.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Auftrag E9-04 §A5: Karte "Bewerbercodes" - Formular zum Anlegen plus Liste der ausgestellten Codes. */
function ApplicationTicketForm({ onIssued, onUnauthorized }: { onIssued: () => void; onUnauthorized: () => void }) {
  const [label, setLabel] = useState("");
  const [budgetMinutes, setBudgetMinutes] = useState(DEFAULT_APPLICATION_BUDGET_MINUTES);
  const [validDays, setValidDays] = useState(DEFAULT_APPLICATION_VALID_DAYS);
  const [language, setLanguage] = useState<ReleasedWebLanguage>("de");
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);
  const [issued, setIssued] = useState<{ code: string; link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || label.trim().length < 1) {
      return;
    }
    setPending(true);
    setFeedback(null);
    setIssued(null);
    setCopied(null);
    try {
      const result = await issueApplicationTicket({ label: label.trim(), budgetMinutes, validDays, reason, language });
      setIssued(result);
      setFeedback({ status: "ok", text: t("admin.tickets.application.success") });
      setLabel("");
      setReason("");
      setReasonTouched(false);
      setLanguage("de");
      onIssued();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      const code = error instanceof AdminApiError ? error.code : "unknown";
      const key: TranslationKey = code === "maintenance" ? "admin.tickets.application.error.maintenance" : code === "capacity" ? "admin.tickets.application.error.capacity" : "admin.tickets.application.error.unknown";
      setFeedback({ status: "err", text: t(key) });
    } finally {
      setPending(false);
    }
  }

  async function handleCopy(kind: "code" | "link", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch {
      // Zwischenablage kann fehlschlagen (Berechtigung/unsicherer Kontext) - Code/Link bleiben
      // sichtbar, damit sie von Hand abgeschrieben werden können.
    }
  }

  return (
    <Card as="section" className={styles.section} aria-labelledby="application-ticket-heading">
      <h2 id="application-ticket-heading">{t("admin.tickets.application.heading")}</h2>
      <p>{t("admin.tickets.application.intro")}</p>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      {issued ? (
        <div className={styles.codeReveal}>
          <p>
            {t("admin.tickets.application.codeLabel")} <code>{issued.code}</code>
          </p>
          <p>
            {t("admin.tickets.application.linkLabel")} <code>{issued.link}</code>
          </p>
          <p>{t("admin.tickets.application.codeHint")}</p>
          <p>{tf("admin.tickets.application.expiresAt", { date: formatDateTime(issued.expiresAt) })}</p>
          <div className={styles.filters}>
            <Button type="button" variant="secondary" onClick={() => void handleCopy("code", issued.code)}>
              {copied === "code" ? t("admin.tickets.test.copied") : t("admin.tickets.application.copyCode")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => void handleCopy("link", issued.link)}>
              {copied === "link" ? t("admin.tickets.test.copied") : t("admin.tickets.application.copyLink")}
            </Button>
          </div>
        </div>
      ) : null}
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.field}>
          <label htmlFor="application-ticket-label">{t("admin.tickets.application.labelLabel")}</label>
          <input id="application-ticket-label" type="text" maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="application-ticket-budget">{t("admin.tickets.application.budgetLabel")}</label>
          <input
            id="application-ticket-budget"
            type="number"
            min={5}
            max={60}
            value={budgetMinutes}
            onChange={(event) => setBudgetMinutes(Number(event.target.value))}
            required
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="application-ticket-days">{t("admin.tickets.application.validDaysLabel")}</label>
          <input id="application-ticket-days" type="number" min={1} max={60} value={validDays} onChange={(event) => setValidDays(Number(event.target.value))} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="application-ticket-language">{t("admin.tickets.application.languageLabel")}</label>
          <select id="application-ticket-language" value={language} onChange={(event) => setLanguage(event.target.value as ReleasedWebLanguage)}>
            {RELEASED_WEB_LANGUAGES.map((value) => (
              <option key={value} value={value}>
                {t(LANGUAGE_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <ReasonField id="application-ticket-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending}>
            {t("admin.tickets.application.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ApplicationTicketsList({ reloadKey, onUnauthorized }: { reloadKey: number; onUnauthorized: () => void }) {
  const [items, setItems] = useState<AdminApplicationTicketListItem[]>([]);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    fetchApplicationTickets()
      .then((result) => {
        setItems(result.items);
        setLoadError(false);
      })
      .catch((error: unknown) => {
        if (isAdminSessionExpired(error)) {
          onUnauthorized();
          return;
        }
        setLoadError(true);
      });
  }, [reloadKey, onUnauthorized]);

  const columns: TableColumn<AdminApplicationTicketListItem>[] = [
    { key: "label", header: t("admin.tickets.application.column.label"), render: (row) => <Link to={`/admin/tickets/${row.id}`}>{row.label}</Link> },
    { key: "issuedAt", header: t("admin.tickets.application.column.issuedAt"), render: (row) => formatDateTime(row.issuedAt) },
    { key: "expiresAt", header: t("admin.tickets.application.column.expiresAt"), render: (row) => formatDateTime(row.expiresAt) },
    { key: "state", header: t("admin.tickets.application.column.state"), render: (row) => t(STATE_LABEL_KEY[row.state]) },
    { key: "language", header: t("admin.tickets.application.column.language"), render: (row) => t(LANGUAGE_LABEL_KEY[row.language]) },
    {
      key: "firstRedeemedAt",
      header: t("admin.tickets.application.column.firstRedeemedAt"),
      render: (row) => (row.firstRedeemedAt ? formatDateTime(row.firstRedeemedAt) : t("admin.tickets.application.notRedeemed")),
    },
    { key: "minutesUsed", header: t("admin.tickets.application.column.minutesUsed"), render: (row) => `${Math.floor(row.consumedSeconds / 60)}/${Math.floor(row.budgetSeconds / 60)}` },
    {
      key: "scenariosUsed",
      header: t("admin.tickets.application.column.scenariosUsed"),
      render: (row) => (row.scenariosUsed.length > 0 ? row.scenariosUsed.map(scenarioLabel).join(", ") : "–"),
    },
    { key: "conversations", header: t("admin.tickets.application.column.conversations"), render: (row) => String(row.conversationCount) },
    { key: "details", header: t("admin.tickets.column.details"), render: (row) => <Link to={`/admin/tickets/${row.id}`}>{t("admin.tickets.viewDetails")}</Link> },
  ];

  return (
    <Card as="section" className={styles.section} aria-labelledby="application-tickets-list-heading">
      <h2 id="application-tickets-list-heading">{t("admin.tickets.application.list.heading")}</h2>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.tickets.application.loadError")}</Notice> : null}</div>
      <ResponsiveTable columns={columns} rows={items} rowKey={(row) => row.id} emptyLabel={t("admin.tickets.application.empty")} caption={t("admin.tickets.application.list.heading")} />
    </Card>
  );
}

const TICKET_STATES: TicketState[] = ["issued", "active", "exhausted", "expired", "blocked"];
const STATE_LABEL_KEY: Record<TicketState, TranslationKey> = {
  issued: "admin.tickets.state.issued",
  active: "admin.tickets.state.active",
  exhausted: "admin.tickets.state.exhausted",
  expired: "admin.tickets.state.expired",
  blocked: "admin.tickets.state.blocked",
};

const PAGE_SIZE = 50;

/** Ticketliste mit Suche/Filtern (Auftrag §6): maskierte E-Mail, Zustand, Datum. */
export function TicketsPage() {
  const { reportUnauthorized } = useAdminSession();
  const [items, setItems] = useState<AdminTicketListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [state, setState] = useState("");
  const [date, setDate] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [applicationReloadKey, setApplicationReloadKey] = useState(0);

  const load = useCallback(
    async (cursor?: string) => {
      try {
        const result = await fetchAdminTickets({ q: searchTerm || undefined, state: state || undefined, date: date || undefined, cursor, limit: PAGE_SIZE });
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
    [searchTerm, state, date, reportUnauthorized],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    setSearchTerm(q.trim());
  }

  async function handleLoadMore() {
    if (!nextCursor) {
      return;
    }
    setLoadingMore(true);
    await load(nextCursor);
    setLoadingMore(false);
  }

  const columns: TableColumn<AdminTicketListItem>[] = [
    { key: "email", header: t("admin.tickets.column.email"), render: (row) => <Link to={`/admin/tickets/${row.id}`}>{row.email}</Link> },
    { key: "kind", header: t("admin.tickets.column.kind"), render: (row) => (row.kind === "test" ? <Badge status="neutral">{t("admin.tickets.kind.test")}</Badge> : null) },
    { key: "state", header: t("admin.tickets.column.state"), render: (row) => t(STATE_LABEL_KEY[row.state]) },
    { key: "issuedAt", header: t("admin.tickets.column.issuedAt"), render: (row) => formatDateTime(row.issuedAt) },
    { key: "expiresAt", header: t("admin.tickets.column.expiresAt"), render: (row) => formatDateTime(row.expiresAt) },
    { key: "budget", header: t("admin.tickets.column.budget"), render: (row) => `${row.consumedSeconds}/${row.budgetSeconds}s` },
    { key: "details", header: t("admin.tickets.column.details"), render: (row) => <Link to={`/admin/tickets/${row.id}`}>{t("admin.tickets.viewDetails")}</Link> },
  ];

  return (
    <div className={styles.page}>
      <h1>{t("admin.tickets.heading")}</h1>
      <div aria-live="polite">{loadError ? <Notice status="err">{t("admin.tickets.loadError")}</Notice> : null}</div>

      <TestTicketForm onUnauthorized={reportUnauthorized} />

      <ApplicationTicketForm onIssued={() => setApplicationReloadKey((key) => key + 1)} onUnauthorized={reportUnauthorized} />
      <ApplicationTicketsList reloadKey={applicationReloadKey} onUnauthorized={reportUnauthorized} />

      <form className={styles.filters} onSubmit={handleSearchSubmit}>
        <div className={styles.field}>
          <label htmlFor="tickets-search">{t("admin.tickets.search.label")}</label>
          <input id="tickets-search" type="email" value={q} onChange={(event) => setQ(event.target.value)} />
        </div>
        <div className={styles.field}>
          <label htmlFor="tickets-state">{t("admin.tickets.filter.stateLabel")}</label>
          <select id="tickets-state" value={state} onChange={(event) => setState(event.target.value)}>
            <option value="">{t("admin.tickets.filter.allStates")}</option>
            {TICKET_STATES.map((value) => (
              <option key={value} value={value}>
                {t(STATE_LABEL_KEY[value])}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="tickets-date">{t("admin.tickets.filter.dateLabel")}</label>
          <input id="tickets-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <Button type="submit">{t("admin.tickets.search.label")}</Button>
      </form>

      <ResponsiveTable columns={columns} rows={items} rowKey={(row) => row.id} emptyLabel={t("admin.tickets.empty")} caption={t("admin.tickets.heading")} />

      {nextCursor ? (
        <div className={styles.footer}>
          <Button type="button" variant="secondary" loading={loadingMore} onClick={() => void handleLoadMore()}>
            {t("admin.tickets.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
