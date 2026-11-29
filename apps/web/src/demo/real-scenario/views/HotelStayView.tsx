import type { HotelActiveQuote, HotelBookingStatus, HotelBookingView, HotelGuestRequestView } from "@simeas/shared";
import { useEffect, useState } from "react";
import { Badge, type BadgeStatus } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { OutboxCard } from "../components/OutboxCard";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import {
  asHotelData,
  formatCivilDateDisplay,
  formatCountdown,
  formatEur,
  hotelOutboxMapper,
  HOTEL_BOOKING_STATUS_LABEL_KEYS,
  HOTEL_CATEGORY_LABEL_KEYS,
  HOTEL_GUEST_REQUEST_STATUS_LABEL_KEYS,
  HOTEL_GUEST_REQUEST_TYPE_LABEL_KEYS,
  remainingSecondsUntil,
} from "../hotel/data";
import type { HotelLastQuote } from "../hotel/types";
import styles from "../components/ScenarioFlow.module.css";

const BOOKING_STATUS_BADGE: Record<HotelBookingStatus, BadgeStatus> = {
  confirmed: "ok",
  cancelled: "neutral",
  checked_in: "ok",
};

/** Live-Countdown bis `expiresAt` (Auftrag E8-08 §3: "Ablauf-Countdown des Angebots") - unter einer Minute Restzeit auffällig markiert. */
function QuoteCountdownText({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(() => remainingSecondsUntil(expiresAt));

  useEffect(() => {
    setRemaining(remainingSecondsUntil(expiresAt));
    const id = setInterval(() => setRemaining(remainingSecondsUntil(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  return (
    <p className={[styles.quoteExpiry, remaining > 0 && remaining <= 60 ? styles.quoteExpiryUrgent : ""].filter(Boolean).join(" ")}>
      {remaining > 0 ? tf("realScenario.hotel.quote.expiresIn", { countdown: formatCountdown(remaining) }) : t("realScenario.hotel.quote.expired")}
    </p>
  );
}

/** Volle Angebotskarte aus der Werkzeugantwort (Auftrag E8-08 §3): einzige Quelle mit Positionen und Vorher/Nachher, `state.activeQuote` trägt beides nicht. */
function QuoteDetailsCard({ quote }: { quote: HotelLastQuote }) {
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.quote.heading")}</h2>
      {quote.category ? <p>{t(HOTEL_CATEGORY_LABEL_KEYS[quote.category])}</p> : null}
      {quote.positions && quote.positions.length > 0 ? (
        <ul className={styles.positionList}>
          {quote.positions.map((position, index) => (
            <li key={index} className={styles.positionRow}>
              <span>{position.label}</span>
              <span>{formatEur(position.totalEur)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {quote.totalEur !== undefined ? (
        <p className={styles.positionTotal}>
          <span>{t("realScenario.hotel.quote.total")}</span>
          <span>{formatEur(quote.totalEur)}</span>
        </p>
      ) : null}
      {quote.previousTotalEur !== undefined && quote.totalEur !== undefined ? (
        <p className={styles.resultItemDetail}>
          {tf("realScenario.hotel.quote.change", {
            before: formatEur(quote.previousTotalEur),
            after: formatEur(quote.totalEur),
            difference: formatEur(quote.differenceEur ?? quote.totalEur - quote.previousTotalEur),
          })}
        </p>
      ) : null}
      {quote.expiresAt ? <QuoteCountdownText expiresAt={quote.expiresAt} /> : null}
    </Card>
  );
}

/** Reduzierte Angebotskarte aus `state.activeQuote` (Auftrag E8-08 §3) - ohne Positionsliste, für den Fall, dass die ephemere Werkzeugantwort nicht mehr vorliegt (z. B. nach einem Seitenneuladen). */
function QuoteSummaryCard({ quote }: { quote: HotelActiveQuote }) {
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.quote.heading")}</h2>
      <p>{t(HOTEL_CATEGORY_LABEL_KEYS[quote.category])}</p>
      <p className={styles.positionTotal}>
        <span>{t("realScenario.hotel.quote.total")}</span>
        <span>{formatEur(quote.totalEur)}</span>
      </p>
      <QuoteCountdownText expiresAt={quote.expiresAt} />
    </Card>
  );
}

function QuoteRejectedCard({ quote }: { quote: HotelLastQuote }) {
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.quote.failedHeading")}</h2>
      <p>{quote.message}</p>
    </Card>
  );
}

/** Auftrag E8-08 §3: die frische Werkzeugantwort (mit Positionen) hat Vorrang vor der schlankeren `state.activeQuote`-Zusammenfassung, solange beide zum selben Angebot gehören. */
function ActiveQuoteSection() {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const lastQuote = data.lastQuote;
  const activeQuote = data.hotel?.activeQuote ?? null;

  if (lastQuote?.ok && lastQuote.quoteId && (!activeQuote || activeQuote.quoteId === lastQuote.quoteId)) {
    return <QuoteDetailsCard quote={lastQuote} />;
  }
  if (activeQuote) {
    return <QuoteSummaryCard quote={activeQuote} />;
  }
  if (lastQuote && !lastQuote.ok) {
    return <QuoteRejectedCard quote={lastQuote} />;
  }
  return null;
}

/** Ergebniskarte der letzten Reservierung/Änderung (Auftrag E8-08 §1: "CommitResultCard-Muster") - nur nach einem echten `hotel_commit_booking`-Aufruf sichtbar. */
function CommitResultCard() {
  const { state } = useRealScenarioSession();
  const commit = asHotelData(state.scenarioData).lastCommit;
  if (!commit) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t(commit.ok ? "realScenario.hotel.commit.heading" : "realScenario.hotel.commit.failedHeading")}</h2>
      <p>{commit.message}</p>
    </Card>
  );
}

/** Ergebniskarte der letzten Stornierung - nur nach einem echten `hotel_cancel_booking`-Aufruf sichtbar. */
function CancelResultCard() {
  const { state } = useRealScenarioSession();
  const cancel = asHotelData(state.scenarioData).lastCancel;
  if (!cancel) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t(cancel.ok ? "realScenario.hotel.cancel.heading" : "realScenario.hotel.cancel.failedHeading")}</h2>
      <p>{cancel.message}</p>
    </Card>
  );
}

/** Sofortige Rückmeldung von `hotel_create_guest_request` (Auftrag E8-08 §1) - die dauerhafte Liste steht in `GuestRequestsSection`, diese Karte bestätigt nur den gerade erfolgten Aufruf mit klarer Unterscheidung vermerkt/in Prüfung. */
function GuestRequestResultCard() {
  const { state } = useRealScenarioSession();
  const last = asHotelData(state.scenarioData).lastGuestRequest;
  if (!last?.ok || !last.request) return null;
  const noted = last.request.status === "noted";
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.guestRequestResult.heading")}</h2>
      <p>{last.message}</p>
      <Badge status={noted ? "ok" : "warn"}>{t(HOTEL_GUEST_REQUEST_STATUS_LABEL_KEYS[last.request.status])}</Badge>
    </Card>
  );
}

/** Gästekarte (Auftrag E8-08 §3, Briefing §3.8: "Rolle, Zusammenfassung, Kennungen aufklappbar"). */
function GuestCard() {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const role = data.hotel?.role;
  if (!role) {
    return (
      <Card as="section" className={stepStyles.step}>
        <p className={stepStyles.statusText}>{t("realScenario.hotel.guestCard.empty")}</p>
      </Card>
    );
  }
  const ids = [role.id, ...(data.hotel?.bookings.map((booking) => booking.bookingId) ?? []), ...(data.hotel?.guestRequests.map((request) => request.requestId) ?? [])];
  return (
    <Card as="section" className={stepStyles.step}>
      <details className={styles.roleCard} open>
        <summary>{tf("realScenario.hotel.guestCard.summary", { name: role.displayName })}</summary>
        <div className={styles.roleCardBody}>
          <p>{role.summary}</p>
          <p>{tf("realScenario.hotel.guestCard.ids", { ids: ids.join(", ") })}</p>
        </div>
      </details>
    </Card>
  );
}

/** Eine Buchung (Auftrag E8-08 §3): Status, Version, Zeitraum mit Wochentagen, Personen/Kinderalter, Positionen einzeln, Gesamtpreis, Anreisehinweis - ein Late Check-out erscheint hier nie als Position (das Backend legt nie eine an). */
function BookingItem({ booking }: { booking: HotelBookingView }) {
  return (
    <li className={styles.resultItem}>
      <span>{tf("realScenario.hotel.bookings.item.heading", { category: t(HOTEL_CATEGORY_LABEL_KEYS[booking.category]), bookingId: booking.bookingId })}</span>
      <span className={styles.resultItemDetail}>
        <Badge status={BOOKING_STATUS_BADGE[booking.status]}>{t(HOTEL_BOOKING_STATUS_LABEL_KEYS[booking.status])}</Badge> · {tf("realScenario.hotel.bookings.item.version", { version: booking.version })}
      </span>
      <span className={styles.resultItemDetail}>
        {tf("realScenario.hotel.bookings.item.period", {
          weekdayArrival: booking.weekdayLabelArrival,
          arrival: formatCivilDateDisplay(booking.arrivalDate),
          weekdayDeparture: booking.weekdayLabelDeparture,
          departure: formatCivilDateDisplay(booking.departureDate),
          nights: booking.nights,
        })}
      </span>
      <span className={styles.resultItemDetail}>
        {tf("realScenario.hotel.bookings.item.occupancy", { adults: booking.adults, children: booking.childrenAges.length > 0 ? booking.childrenAges.join(", ") : t("realScenario.hotel.bookings.item.noChildren") })}
      </span>
      <ul className={styles.positionList}>
        {booking.positions.map((position, index) => (
          <li key={index} className={styles.positionRow}>
            <span>{position.label}</span>
            <span>{formatEur(position.totalEur)}</span>
          </li>
        ))}
      </ul>
      <span className={styles.positionTotal}>
        <span>{t("realScenario.hotel.quote.total")}</span>
        <span>{formatEur(booking.totalEur)}</span>
      </span>
      {booking.arrivalNote ? <p className={styles.resultItemDetail}>{tf("realScenario.hotel.bookings.item.arrivalNote", { note: booking.arrivalNote })}</p> : null}
    </li>
  );
}

function BookingsSection() {
  const { state } = useRealScenarioSession();
  const bookings = asHotelData(state.scenarioData).hotel?.bookings ?? [];
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.bookings.heading")}</h2>
      {bookings.length === 0 ? (
        <p className={styles.resultEmpty}>{t("realScenario.hotel.bookings.empty")}</p>
      ) : (
        <ul className={styles.resultList}>
          {bookings.map((booking) => (
            <BookingItem key={booking.bookingId} booking={booking} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Ein Gästewunsch (Auftrag E8-08 §3, Briefing §3.8): "vermerkt" (noted) und "in Prüfung" (pending_review) unterscheiden sich sichtbar in Farbe und Text - eine angefragte Extraleistung erhält nie denselben Status wie eine bestätigte. */
function GuestRequestItem({ request }: { request: HotelGuestRequestView }) {
  const noted = request.status === "noted";
  return (
    <li className={styles.resultItem}>
      <span>{t(HOTEL_GUEST_REQUEST_TYPE_LABEL_KEYS[request.type])}</span>
      <span className={styles.resultItemDetail}>
        <Badge status={noted ? "ok" : "warn"}>{t(HOTEL_GUEST_REQUEST_STATUS_LABEL_KEYS[request.status])}</Badge>
        {request.priority === "high" ? <Badge status="warn">{t("realScenario.hotel.requestPriority.high")}</Badge> : null}
      </span>
      <span className={styles.resultItemDetail}>{request.description}</span>
    </li>
  );
}

function GuestRequestsSection() {
  const { state } = useRealScenarioSession();
  const requests = asHotelData(state.scenarioData).hotel?.guestRequests ?? [];
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.requests.heading")}</h2>
      {requests.length === 0 ? (
        <p className={styles.resultEmpty}>{t("realScenario.hotel.requests.empty")}</p>
      ) : (
        <ul className={styles.resultList}>
          {requests.map((request) => (
            <GuestRequestItem key={request.requestId} request={request} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Quellenkarte (Auftrag E8-08 §1) - nur nach einem echten `hotel_search_knowledge`-Aufruf sichtbar. */
function KnowledgeCard() {
  const { state } = useRealScenarioSession();
  const result = asHotelData(state.scenarioData).knowledgeResult;
  if (!result) return null;
  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.knowledge.heading")}</h2>
      <p>{tf("realScenario.hotel.knowledge.excerpt", { excerpt: result.excerpt, documentId: result.documentId, title: result.title })}</p>
    </Card>
  );
}

/** "Aufenthalt" (Auftrag E8-08 §3, zweiter Fachreiter): Gästekarte, Angebot, Buchungen, Gästewünsche, Quelle, Postausgang. */
export function HotelStayView() {
  const { state } = useRealScenarioSession();
  const outbox = hotelOutboxMapper(state);

  return (
    <>
      <GuestCard />
      <ActiveQuoteSection />
      <CommitResultCard />
      <CancelResultCard />
      <GuestRequestResultCard />
      <BookingsSection />
      <GuestRequestsSection />
      <KnowledgeCard />
      {outbox ? <OutboxCard {...outbox} /> : null}
    </>
  );
}
