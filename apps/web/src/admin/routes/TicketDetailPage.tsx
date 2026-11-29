import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { t, tf, type TranslationKey } from "../../i18n";
import { createTicketException, blockTicket, extendTicket, fetchAdminTicketDetail, resendTicket, setDisposableOverride, unblockTicket } from "../api";
import { Notice } from "../components/Notice";
import { isReasonValid, ReasonField } from "../components/ReasonField";
import { formatDateTime } from "../formatDateTime";
import { useAdminSession } from "../session/AdminSessionContext";
import { AdminApiError, isAdminSessionExpired, type AdminApiErrorCode, type AdminTicketDetailResponse } from "../types";
import pageStyles from "./DetailPage.module.css";
import styles from "./TicketDetailPage.module.css";

const ACTION_ERROR_KEYS: Partial<Record<AdminApiErrorCode, TranslationKey>> = {
  not_found: "admin.tickets.action.error.not_found",
  already_blocked: "admin.tickets.action.error.already_blocked",
  not_blocked: "admin.tickets.action.error.not_blocked",
  ticket_expired: "admin.tickets.action.error.ticket_expired",
  ticket_exhausted: "admin.tickets.action.error.ticket_exhausted",
  already_extended: "admin.tickets.action.error.already_extended",
};

type ActionKind = "block" | "unblock" | "resend" | "extend";

function TicketExceptionForm({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [email, setEmail] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || email.trim().length < 3 || !date) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await createTicketException({ email: email.trim(), date, extraTickets: 1, reason });
      setFeedback({ status: "ok", text: t("admin.tickets.exception.success") });
      setEmail("");
      setDate("");
      setReason("");
      setReasonTouched(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.tickets.exception.error") });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={pageStyles.section} aria-labelledby="ticket-exception-heading">
      <h2 id="ticket-exception-heading">{t("admin.tickets.exception.heading")}</h2>
      <p>{t("admin.tickets.exception.intro")}</p>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.field}>
          <label htmlFor="exception-email">{t("admin.tickets.exception.emailLabel")}</label>
          <input id="exception-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <div className={styles.field}>
          <label htmlFor="exception-date">{t("admin.tickets.exception.dateLabel")}</label>
          <input id="exception-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
        </div>
        <ReasonField id="exception-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending}>
            {t("admin.tickets.exception.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DisposableOverrideForm({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [domain, setDomain] = useState("");
  const [allow, setAllow] = useState(true);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setReasonTouched(true);
    if (!isReasonValid(reason) || domain.trim().length < 3) {
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      await setDisposableOverride({ domain: domain.trim(), allow, reason });
      setFeedback({ status: "ok", text: t("admin.tickets.disposable.success") });
      setDomain("");
      setReason("");
      setReasonTouched(false);
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        onUnauthorized();
        return;
      }
      setFeedback({ status: "err", text: t("admin.tickets.disposable.error") });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card as="section" className={pageStyles.section} aria-labelledby="ticket-disposable-heading">
      <h2 id="ticket-disposable-heading">{t("admin.tickets.disposable.heading")}</h2>
      <p>{t("admin.tickets.disposable.intro")}</p>
      <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>
      <form onSubmit={handleSubmit} className={styles.field}>
        <div className={styles.field}>
          <label htmlFor="disposable-domain">{t("admin.tickets.disposable.domainLabel")}</label>
          <input id="disposable-domain" type="text" value={domain} onChange={(event) => setDomain(event.target.value)} required />
        </div>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={allow} onChange={(event) => setAllow(event.target.checked)} />
          {t("admin.tickets.disposable.allowLabel")}
        </label>
        <ReasonField id="disposable-reason" value={reason} onChange={setReason} showError={reasonTouched} />
        <div>
          <Button type="submit" loading={pending}>
            {t("admin.tickets.disposable.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Ticketdetail mit Aktionen (Auftrag §6): Sperren/Entsperren/Neuversand/Verlängern, Ausnahme, Domain-Korrektur. */
export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { reportUnauthorized } = useAdminSession();
  const [ticket, setTicket] = useState<AdminTicketDetailResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [actionPending, setActionPending] = useState<ActionKind | null>(null);
  const [feedback, setFeedback] = useState<{ status: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchAdminTicketDetail(id);
      setTicket(result);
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

  async function runAction(kind: ActionKind) {
    if (!id) return;
    setReasonTouched(true);
    if (!isReasonValid(reason)) {
      return;
    }
    setActionPending(kind);
    setFeedback(null);
    try {
      if (kind === "extend") {
        const result = await extendTicket(id, reason);
        setFeedback({ status: "ok", text: tf("admin.tickets.action.done.extend", { date: formatDateTime(result.expiresAt) }) });
      } else {
        const action = kind === "block" ? blockTicket : kind === "unblock" ? unblockTicket : resendTicket;
        await action(id, reason);
        setFeedback({ status: "ok", text: t(`admin.tickets.action.done.${kind}`) });
      }
      setReason("");
      setReasonTouched(false);
      await load();
    } catch (error) {
      if (isAdminSessionExpired(error)) {
        reportUnauthorized();
        return;
      }
      const code = error instanceof AdminApiError ? error.code : "unknown";
      setFeedback({ status: "err", text: t(ACTION_ERROR_KEYS[code] ?? "admin.tickets.action.error.unknown") });
    } finally {
      setActionPending(null);
    }
  }

  return (
    <div className={pageStyles.page}>
      <p>
        <Link to="/admin/tickets">{t("admin.backToList")}</Link>
      </p>
      <h1>{t("admin.tickets.detail.heading")}</h1>

      <div aria-live="polite">
        {notFound ? <Notice status="err">{t("admin.tickets.detail.notFound")}</Notice> : null}
        {loadError ? <Notice status="err">{t("admin.tickets.detail.loadError")}</Notice> : null}
      </div>

      {ticket ? (
        <>
          <Card as="section" className={pageStyles.section} aria-labelledby="ticket-detail-heading">
            <h2 id="ticket-detail-heading">{ticket.label ?? ticket.email}</h2>
            <p>{tf("admin.tickets.detail.state", { state: t(`admin.tickets.state.${ticket.state}`) })}</p>
            <p>{tf("admin.tickets.detail.issuedAt", { date: formatDateTime(ticket.issuedAt) })}</p>
            <p>{tf("admin.tickets.detail.expiresAt", { date: formatDateTime(ticket.expiresAt) })}</p>
            <p>{tf("admin.tickets.detail.budget", { budget: `${ticket.budgetSeconds}s`, consumed: `${ticket.consumedSeconds}s` })}</p>
            <p>{tf("admin.tickets.detail.mailState", { state: ticket.mailState })}</p>
            {ticket.mailError ? <p>{tf("admin.tickets.detail.mailError", { error: ticket.mailError })}</p> : null}
            <p>{tf("admin.tickets.detail.resendCount", { count: ticket.resendCount })}</p>
            <p>{tf("admin.tickets.detail.attemptsFailed", { count: ticket.attemptsFailed })}</p>
            {ticket.blockedReason ? <p>{tf("admin.tickets.detail.blockedReason", { reason: ticket.blockedReason })}</p> : null}
            {ticket.adminExtended ? <p>{t("admin.tickets.detail.adminExtended")}</p> : null}

            <div aria-live="polite">{feedback ? <Notice status={feedback.status}>{feedback.text}</Notice> : null}</div>

            <ReasonField id="ticket-action-reason" value={reason} onChange={setReason} showError={reasonTouched} />
            <div className={styles.actions}>
              <Button type="button" disabled={ticket.state === "blocked"} loading={actionPending === "block"} onClick={() => void runAction("block")}>
                {t("admin.tickets.action.block")}
              </Button>
              <Button type="button" disabled={ticket.state !== "blocked"} loading={actionPending === "unblock"} onClick={() => void runAction("unblock")}>
                {t("admin.tickets.action.unblock")}
              </Button>
              <Button type="button" variant="secondary" loading={actionPending === "resend"} onClick={() => void runAction("resend")}>
                {t("admin.tickets.action.resend")}
              </Button>
              <Button type="button" variant="secondary" disabled={ticket.adminExtended} loading={actionPending === "extend"} onClick={() => void runAction("extend")}>
                {t("admin.tickets.action.extend")}
              </Button>
            </div>
          </Card>

          <TicketExceptionForm onUnauthorized={reportUnauthorized} />
          <DisposableOverrideForm onUnauthorized={reportUnauthorized} />
        </>
      ) : null}
    </div>
  );
}
