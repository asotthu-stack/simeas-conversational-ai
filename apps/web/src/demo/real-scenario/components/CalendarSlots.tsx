import { DEMO_TIME_ZONE, type AppointmentStatus, type ReleasedWebLanguage } from "@simeas/shared";
import { Badge, type BadgeStatus } from "../../../components/Badge";
import { getActiveLocale, t, type TranslationKey } from "../../../i18n";
import { localeTag } from "../../../i18n/format";
import styles from "./ScenarioFlow.module.css";

/** Datum mit Wochentag und Uhrzeit in der projektweiten Demo-Zeitzone (`DEMO_TIME_ZONE`, Briefing §0.4, Auftrag E15-07c §2) - nie eine ungeprüfte lokale Browserzeitzone. */
function slotFormatter(locale: ReleasedWebLanguage): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(localeTag(locale), {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DEMO_TIME_ZONE,
  });
}

/** ISO 8601 (UTC) -> "Di., 29.09., 09:00 Uhr" (de) bzw. "Tue, 29/09, 09:00" (en) in Europe/Budapest, Sprache aus der aktiven Websitesprache (Auftrag E10-01 §A4). Für Aufrufer mit einer rohen ISO-Zeit (gebuchte Termine); ein Anbieter mit bereits formatiertem Text (z. B. Service-Slotsuche, schon lokalisiert vom Backend) baut sein Label selbst. */
export function formatSlotDateTime(iso: string): string {
  const locale = getActiveLocale();
  const formatted = slotFormatter(locale).format(new Date(iso));
  return locale === "de" ? `${formatted} Uhr` : formatted;
}

const APPOINTMENT_STATUS_BADGE: Record<AppointmentStatus, BadgeStatus> = {
  confirmed: "ok",
  rescheduled: "ok",
  cancelled: "neutral",
};

const APPOINTMENT_STATUS_LABEL_KEYS: Record<AppointmentStatus, TranslationKey> = {
  confirmed: "realScenario.calendar.status.confirmed",
  rescheduled: "realScenario.calendar.status.rescheduled",
  cancelled: "realScenario.calendar.status.cancelled",
};

/** Ein vorgeschlagener, noch nicht reservierter Termin (Briefing §1.8: "Eine bloße Suchantwort ist keine Reservierung"). */
export interface CalendarOfferedSlot {
  key: string;
  label: string;
}

/** Ein tatsächlich gebuchter Termin dieser Sitzung. */
export interface CalendarBookedAppointment {
  id: string;
  label: string;
  status: AppointmentStatus;
}

interface CalendarSlotsProps {
  offered: CalendarOfferedSlot[];
  booked?: CalendarBookedAppointment[];
  /** Vorher/Nachher bei Umbuchung (Auftrag E8-02 §5/E8-04 §3). */
  change?: { beforeLabel: string; afterLabel: string } | null;
}

/**
 * Generischer Kalender-Baustein (Auftrag E8-02 §5, an echte Daten angebunden seit E8-04 §3): stellt
 * angebotene und gebuchte Slots sprachlich und visuell getrennt dar. Reine Anzeige - "Keine
 * Klick-Buchung durch den Besucher" (Auftrag E8-04 §3: alle Änderungen laufen über den Agenten),
 * Einträge bleiben trotzdem einzeln per Tastatur (Tab) erreichbar (Briefing §4.4).
 */
export function CalendarSlots({ offered, booked = [], change = null }: CalendarSlotsProps) {
  return (
    <div className={styles.calendarGroup}>
      {change ? (
        <div className={styles.changeCompare} aria-label={t("realScenario.calendar.changeLabel")}>
          <span>
            {t("realScenario.calendar.before")}: {change.beforeLabel}
          </span>
          <span className={styles.changeArrow} aria-hidden="true">
            →
          </span>
          <span>
            {t("realScenario.calendar.after")}: {change.afterLabel}
          </span>
        </div>
      ) : null}

      <div>
        <h4>{t("realScenario.calendar.offeredHeading")}</h4>
        {offered.length === 0 ? (
          <p className={styles.resultEmpty}>{t("realScenario.calendar.offeredEmpty")}</p>
        ) : (
          <ul className={styles.calendarGrid} aria-label={t("realScenario.calendar.offeredHeading")}>
            {offered.map((slot) => (
              <li key={slot.key}>
                <span className={styles.slotButton} tabIndex={0}>
                  {slot.label}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h4>{t("realScenario.calendar.bookedHeading")}</h4>
        {booked.length === 0 ? (
          <p className={styles.resultEmpty}>{t("realScenario.calendar.bookedEmpty")}</p>
        ) : (
          <ul className={styles.calendarGrid}>
            {booked.map((appointment) => (
              <li key={appointment.id} className={styles.slotBooked} tabIndex={0}>
                <span>{appointment.label}</span>
                <Badge status={APPOINTMENT_STATUS_BADGE[appointment.status]}>{t(APPOINTMENT_STATUS_LABEL_KEYS[appointment.status])}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
