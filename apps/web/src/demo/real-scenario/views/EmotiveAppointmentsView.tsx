import { useEffect, useState } from "react";
import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { emotiveOfferRemainingSeconds, formatEmotiveDateTime } from "../emotive/data";
import { asEmotiveData } from "../emotive/types";
import { formatCountdown } from "../hotel/data";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import styles from "../components/ScenarioFlow.module.css";

/** Live-Countdown bis zum Ablauf des Angebots (wie die Hotel-Angebotskarte, 5 Minuten) - unter einer Minute auffällig markiert. */
function OfferCountdown({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(() => emotiveOfferRemainingSeconds(expiresAt));

  useEffect(() => {
    setRemaining(emotiveOfferRemainingSeconds(expiresAt));
    const id = setInterval(() => setRemaining(emotiveOfferRemainingSeconds(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  return (
    <p className={[styles.quoteExpiry, remaining > 0 && remaining <= 60 ? styles.quoteExpiryUrgent : ""].filter(Boolean).join(" ")} data-testid="emotive-offer-countdown">
      {remaining > 0 ? tf("realScenario.emotive.offer.expiresIn", { countdown: formatCountdown(remaining) }) : t("realScenario.emotive.offer.expired")}
    </p>
  );
}

/**
 * Reiter "Termine" (Auftrag E15-04b §1): abgesagter Kontrolltermin, gefundene Vorschläge mit
 * Restlaufzeit, gebuchter Termin. Keine Fachrichtung, kein Behandlungsanlass - die Demo führt solche
 * Angaben nicht, die Ansicht erfindet sie nicht.
 */
export function EmotiveAppointmentsView() {
  const { state } = useRealScenarioSession();
  const emotive = asEmotiveData(state.scenarioData).emotive;
  const cancelled = emotive?.appointments.filter((appointment) => appointment.state === "cancelled") ?? [];
  const booked = emotive?.appointments.filter((appointment) => appointment.state === "booked") ?? [];
  const offer = emotive?.activeOffer ?? null;

  return (
    <>
      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-booked-heading">
        <h2 id="emotive-booked-heading">{t("realScenario.emotive.appointments.bookedHeading")}</h2>
        {booked.length === 0 ? (
          <p className={stepStyles.statusText}>{t("realScenario.emotive.appointments.bookedEmpty")}</p>
        ) : (
          <ul className={styles.resultList}>
            {booked.map((appointment) => (
              <li key={appointment.appointmentId} className={styles.resultItem} data-testid="emotive-booked">
                <span>
                  <Badge status="ok">{t("realScenario.emotive.appointments.bookedBadge")}</Badge> {appointment.label}
                </span>
                <span className={styles.resultItemDetail}>{tf("realScenario.emotive.appointments.when", { when: formatEmotiveDateTime(appointment.startsAt), minutes: appointment.durationMinutes })}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-cancelled-heading">
        <h2 id="emotive-cancelled-heading">{t("realScenario.emotive.appointments.cancelledHeading")}</h2>
        {cancelled.length === 0 ? (
          <p className={stepStyles.statusText}>{t("realScenario.emotive.appointments.cancelledEmpty")}</p>
        ) : (
          <ul className={styles.resultList}>
            {cancelled.map((appointment) => (
              <li key={appointment.appointmentId} className={styles.resultItem} data-testid="emotive-cancelled">
                <span>{appointment.label}</span>
                <span className={styles.resultItemDetail}>
                  <Badge status="warn">{t("realScenario.emotive.appointments.cancelledBadge")}</Badge> {formatEmotiveDateTime(appointment.startsAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" className={stepStyles.step} aria-labelledby="emotive-offer-heading">
        <h2 id="emotive-offer-heading">{t("realScenario.emotive.appointments.offerHeading")}</h2>
        {offer ? (
          <>
            <ul className={styles.resultList}>
              {offer.slots.map((slot) => (
                <li key={slot.slotId} className={styles.resultItem} data-testid="emotive-slot">
                  <span>{slot.label}</span>
                  <span className={styles.resultItemDetail}>{tf("realScenario.emotive.appointments.when", { when: formatEmotiveDateTime(slot.startsAt), minutes: slot.durationMinutes })}</span>
                </li>
              ))}
            </ul>
            <OfferCountdown expiresAt={offer.expiresAt} />
          </>
        ) : (
          <p className={stepStyles.statusText}>{t("realScenario.emotive.appointments.offerEmpty")}</p>
        )}
      </Card>
    </>
  );
}
