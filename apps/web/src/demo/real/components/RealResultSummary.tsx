import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../../components/Button";
import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import { formatCurrencyEur } from "../../../i18n/format";
import { useLocale, useLocalizedPath } from "../../../i18n/LocaleContext";
import { formatMinutesSeconds } from "../../formatDuration";
import * as sessionApi from "../../session/api";
import { TICKET_EXHAUSTED_THRESHOLD_SECONDS, writeStoredTicket } from "../../session/ticketStorage";
import { useRealSession } from "../RealSessionContext";
import { realOrderStatusLabelKey } from "../orderStatus";
import { ConsentRevokeControl } from "../../components/ConsentRevokeControl";
import { ProductImage } from "./ProductImage";
import { RealWorkflowTimeline } from "./RealWorkflowTimeline";
import styles from "./StartFlowSteps.module.css";

const END_REASON_KEYS: Record<string, TranslationKey> = {
  manual: "realShop.ended.reason.manual",
  timeUp: "realShop.ended.reason.timeUp",
  connectionLost: "realShop.ended.reason.connectionLost",
  agent: "realShop.ended.reason.agent",
  operatorStopped: "realShop.ended.reason.operatorStopped",
  startFailed: "realShop.ended.reason.startFailed",
};

/** Ergebnisübersicht nach Gesprächsende mit den realen Ereignissen dieser Sitzung (Auftrag E5-02 §6). */
export function RealResultSummary() {
  const { state } = useRealSession();
  const navigate = useNavigate();
  const locale = useLocale();
  const path = useLocalizedPath();
  const order = state.shopState?.order;
  const cart = state.shopState?.cart;
  const toolCallCount = new Set(state.events.map((event) => event.toolCallId)).size;

  // Auftrag E6-02 §4: verbleibendes TICKETBUDGET anzeigen ("Weiteres Szenario" nur wenn >30s). Der
  // in `state.ticket` mitgeführte Wert stammt vom letzten Redeem/Statusabruf und ist nach dieser
  // Sitzung veraltet (der Server hat den tatsächlichen Verbrauch erst mit `/end` verbucht,
  // Auftrag E6-01 §5) - deshalb hier ein frischer, begründeter `GET /api/ticket/status`-Abruf.
  const ticketToken = state.ticket?.ticketToken ?? null;
  const [ticketBudget, setTicketBudget] = useState<number | null>(state.ticket?.budgetRemainingSeconds ?? null);

  useEffect(() => {
    if (!ticketToken) return;
    let cancelled = false;
    sessionApi
      .fetchTicketStatus(ticketToken)
      .then((status) => {
        if (cancelled) return;
        setTicketBudget(status.budgetRemainingSeconds);
        writeStoredTicket({ ticketToken, expiresAt: status.expiresAt, budgetRemainingSeconds: status.budgetRemainingSeconds });
      })
      .catch(() => {
        // Storage/Anzeige bleiben beim zuletzt bekannten Stand - /demo prüft beim nächsten Laden ohnehin erneut serverseitig.
      });
    return () => {
      cancelled = true;
    };
  }, [ticketToken]);

  const ticketExhausted = ticketBudget !== null && ticketBudget <= TICKET_EXHAUSTED_THRESHOLD_SECONDS;

  // Auftrag E12-01 §3: Fehlstart (Verbindung brach ab, bevor je eine Agentenausgabe eintraf) -
  // die übliche Ergebnisübersicht (Auftrag/Warenkorb/Aktivität) wäre hier irreführend leer; statt
  // dessen nur die Besuchermeldung. 0 Ticketminuten hat das Backend bereits verbucht (`/end`).
  if (state.endReason === "startFailed") {
    return (
      <Card as="section" className={styles.step} aria-labelledby="real-result-summary-heading">
        <h2 id="real-result-summary-heading">{t("realShop.ended.heading")}</h2>
        <p>{t("realShop.ended.reason.startFailed")}</p>
        <div className={styles.actions}>
          {!ticketToken || !ticketExhausted ? (
            <Button type="button" onClick={() => navigate(path("demo"))}>
              {t("realShop.ended.otherScenario")}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" onClick={() => navigate(path("home"))}>
            {t("realShop.ended.home")}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card as="section" className={styles.step} aria-labelledby="real-result-summary-heading">
      <h2 id="real-result-summary-heading">{t("realShop.ended.heading")}</h2>
      {state.endReason ? <p>{t(END_REASON_KEYS[state.endReason])}</p> : null}

      {order ? (
        <>
          <p>{tf("resultSummary.orderNumber", { order: order.id })}</p>
          <ul className={styles.orderItems}>
            {order.items.map((item) => (
              <li key={item.sku} className={styles.orderItem}>
                <ProductImage sku={item.sku} className={styles.orderItemImage} />
                <span>
                  {item.quantity}× {item.name}
                </span>
              </li>
            ))}
          </ul>
          <p>{tf("resultSummary.status", { status: t(realOrderStatusLabelKey(order, cart?.status)) })}</p>
          <p>{tf("realShop.ended.total", { total: formatCurrencyEur(locale, order.total_eur) })}</p>
          {order.status === "payment_pending" ? <p>{t("realShop.ended.reservationsReleased")}</p> : null}
        </>
      ) : state.shopState === null ? (
        // Auftrag E5-02 §7: Nach einer Wiederherstellung einer bereits beendeten Sitzung ist
        // `GET .../shop/state` nicht mehr abrufbar (verlangt eine aktive Sitzung, Konzept §15.4)
        // - anders als "kein Auftrag" wird das ehrlich als "nicht mehr abrufbar" benannt.
        <p>{t("realShop.ended.detailsUnavailable")}</p>
      ) : (
        <p>{t("resultSummary.noOrder")}</p>
      )}

      <p>{tf("realShop.ended.activitySummary", { events: state.events.length, toolCalls: toolCallCount })}</p>
      <p>{t("resultSummary.disclaimer")}</p>

      <RealWorkflowTimeline events={state.events} />

      {ticketToken ? (
        <p>{ticketExhausted ? t("realShop.ended.ticketExhausted") : tf("realShop.ended.ticketRemaining", { time: formatMinutesSeconds(ticketBudget ?? 0) })}</p>
      ) : null}

      {ticketToken && state.analysisConsent ? <ConsentRevokeControl ticketToken={ticketToken} /> : null}

      <div className={styles.actions}>
        {!ticketToken || !ticketExhausted ? (
          <Button type="button" onClick={() => navigate(path("demo"))}>
            {t("realShop.ended.otherScenario")}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={() => navigate(path("home"))}>
          {t("realShop.ended.home")}
        </Button>
      </div>
    </Card>
  );
}
