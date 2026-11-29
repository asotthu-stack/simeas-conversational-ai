import { Badge } from "../../../components/Badge";
import { Card } from "../../../components/Card";
import { t, tf, type TranslationKey } from "../../../i18n";
import stepStyles from "../../real/components/StartFlowSteps.module.css";
import { useRealScenarioSession } from "../RealScenarioSessionContext";
import {
  asHotelData,
  formatCivilDateDisplay,
  formatEur,
  formatOccupancyDayMonth,
  HOTEL_CATEGORY_LABEL_KEYS,
  HOTEL_CATEGORY_ORDER,
  isNightInRange,
  occupancyCellStatus,
  type OccupancyStatus,
} from "../hotel/data";
import styles from "../components/ScenarioFlow.module.css";

const OCCUPANCY_CLASS: Record<OccupancyStatus, string> = {
  free: styles.occupancyCellFree,
  tight: styles.occupancyCellTight,
  full: styles.occupancyCellFull,
};

const OCCUPANCY_STATUS_LABEL_KEYS: Record<OccupancyStatus, TranslationKey> = {
  free: "realScenario.hotel.occupancy.legendFree",
  tight: "realScenario.hotel.occupancy.legendTight",
  full: "realScenario.hotel.occupancy.legendFull",
};

function DemoBadge() {
  return <Badge status="neutral">{t("realScenario.hotel.demoBadge")}</Badge>;
}

/** Belegungskalender T0…T0+21 (Auftrag E8-08 §2): eine Spalte je Nacht, je Kategorie plus Parkplatz eine Zeile - horizontal scrollbar bei 390px, keine Spalte unter 44px Touchbreite. */
function OccupancyCalendar() {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const hotel = data.hotel;

  if (!hotel || hotel.occupancy.length === 0) {
    return <p className={stepStyles.statusText}>{t("realScenario.hotel.occupancy.empty")}</p>;
  }

  const activeBookings = hotel.bookings.filter((booking) => booking.status !== "cancelled");
  const activeQuote = hotel.activeQuote;

  return (
    <>
      <div className={styles.occupancyWrap}>
        <table className={styles.occupancyTable} aria-label={t("realScenario.hotel.occupancy.heading")}>
          <thead>
            <tr>
              <th scope="col">{t("realScenario.hotel.occupancy.cornerHeading")}</th>
              {hotel.occupancy.map((night) => (
                <th key={night.date} scope="col">
                  {night.weekdayLabel.slice(0, 2)} {formatCivilDateDisplay(night.date).slice(0, 5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {HOTEL_CATEGORY_ORDER.map((category) => (
              <tr key={category}>
                <th scope="row">{t(HOTEL_CATEGORY_LABEL_KEYS[category])}</th>
                {hotel.occupancy.map((night) => {
                  const cell = night.categories[category];
                  if (!cell) return <td key={night.date}>–</td>;
                  const status = occupancyCellStatus(cell.free, cell.total);
                  const own = activeBookings.some((booking) => booking.category === category && isNightInRange(night.date, booking.arrivalDate, booking.departureDate));
                  const requested = activeQuote !== null && activeQuote.category === category && isNightInRange(night.date, activeQuote.arrivalDate, activeQuote.departureDate);
                  const label = tf("realScenario.hotel.occupancy.cellLabel", {
                    weekday: night.weekdayLabel,
                    date: formatOccupancyDayMonth(night.date),
                    category: t(HOTEL_CATEGORY_LABEL_KEYS[category]),
                    free: cell.free,
                    total: cell.total,
                  });
                  const classes = [OCCUPANCY_CLASS[status], own ? styles.occupancyCellOwnBooking : "", requested && !own ? styles.occupancyCellRequested : ""].filter(Boolean).join(" ");
                  return (
                    <td key={night.date} className={classes} aria-label={label} tabIndex={0}>
                      {cell.free}/{cell.total}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <th scope="row">{t("realScenario.hotel.occupancy.parkingRow")}</th>
              {hotel.occupancy.map((night) => {
                const status = occupancyCellStatus(night.parking.free, night.parking.total);
                const own = activeBookings.some((booking) => booking.parking && isNightInRange(night.date, booking.arrivalDate, booking.departureDate));
                // Auftrag E8-10 §8 (Befund K-06, E8-08 §5.2 Restpunkt 1): activeQuote trägt jetzt
                // parking:boolean, damit die Parkplatzzeile eine laufende, noch nicht committete
                // Anfrage genauso markieren kann wie die Zimmerkategorie-Zeile oben.
                const requested = activeQuote !== null && activeQuote.parking && isNightInRange(night.date, activeQuote.arrivalDate, activeQuote.departureDate);
                const label = tf("realScenario.hotel.occupancy.parkingCellLabel", {
                  weekday: night.weekdayLabel,
                  date: formatOccupancyDayMonth(night.date),
                  free: night.parking.free,
                  total: night.parking.total,
                });
                const classes = [OCCUPANCY_CLASS[status], own ? styles.occupancyCellOwnBooking : "", requested && !own ? styles.occupancyCellRequested : ""].filter(Boolean).join(" ");
                return (
                  <td key={night.date} className={classes} aria-label={label} tabIndex={0}>
                    {night.parking.free}/{night.parking.total}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
      <div className={styles.occupancyLegend}>
        {(["free", "tight", "full"] as OccupancyStatus[]).map((status) => (
          <span key={status} className={styles.occupancyLegendSwatch}>
            <span className={[styles.occupancyLegendDot, OCCUPANCY_CLASS[status]].join(" ")} aria-hidden="true" />
            {t(OCCUPANCY_STATUS_LABEL_KEYS[status])}
          </span>
        ))}
        <span className={styles.occupancyLegendSwatch}>
          <span className={[styles.occupancyLegendDot, styles.occupancyCellOwnBooking].join(" ")} aria-hidden="true" />
          {t("realScenario.hotel.occupancy.legendOwnBooking")}
        </span>
        <span className={styles.occupancyLegendSwatch}>
          <span className={[styles.occupancyLegendDot, styles.occupancyCellRequested].join(" ")} aria-hidden="true" />
          {t("realScenario.hotel.occupancy.legendRequested")}
        </span>
      </div>
    </>
  );
}

/** Zimmerkarte einer Kategorie (Auftrag E8-08 §2): Grundpreis/Belegungsgrenze/Zugänglichkeit aus `knownCategories` (kumulativ über mehrere Prüfungen), Verfügbarkeit ausschließlich aus der zuletzt tatsächlich geprüften Antwort. */
function RoomCard({ category }: { category: (typeof HOTEL_CATEGORY_ORDER)[number] }) {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const known = data.knownCategories[category];
  const checked = data.lastAvailability?.categories.find((option) => option.category === category);

  return (
    <Card as="section" className={[styles.roomCard, checked?.recommended ? styles.roomCardRecommended : ""].filter(Boolean).join(" ")}>
      <div className={styles.roomCardHeading}>
        <span>{t(HOTEL_CATEGORY_LABEL_KEYS[category])}</span>
        {checked ? (
          <Badge status={checked.available ? "ok" : "err"}>{t(checked.available ? "realScenario.hotel.rooms.available" : "realScenario.hotel.rooms.unavailable")}</Badge>
        ) : (
          <Badge status="neutral">{t("realScenario.hotel.rooms.notChecked")}</Badge>
        )}
      </div>
      {checked?.recommended ? <Badge status="ok">{t("realScenario.hotel.rooms.recommended")}</Badge> : null}
      {known ? (
        <>
          <p className={styles.roomCardDetail}>{tf("realScenario.hotel.rooms.priceEur", { price: formatEur(known.priceEur) })}</p>
          <p className={styles.roomCardDetail}>{tf("realScenario.hotel.rooms.maxOccupancy", { count: known.maxOccupancy })}</p>
          {known.accessibleNote ? <p className={styles.roomCardDetail}>{known.accessibleNote}</p> : null}
        </>
      ) : (
        <p className={styles.roomCardDetail}>{t("realScenario.hotel.rooms.detailsPending")}</p>
      )}
      <DemoBadge />
    </Card>
  );
}

/** Ausweichvorschläge einer abgelehnten Prüfung (Auftrag E8-08 §1: "bei found:false Hinweis + alternatives getrennt"). */
function AvailabilityAlternatives() {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const availability = data.lastAvailability;
  if (!availability || availability.found || !availability.alternatives) return null;
  const { otherCategories, nearbyPeriod } = availability.alternatives;
  if (otherCategories.length === 0 && !nearbyPeriod) return null;

  return (
    <Card as="section" className={stepStyles.step}>
      <h2>{t("realScenario.hotel.alternatives.heading")}</h2>
      <p>{availability.message}</p>
      {otherCategories.length > 0 ? (
        <ul className={styles.resultList}>
          {otherCategories.map((option) => (
            <li key={option.category} className={styles.resultItem}>
              <span>{t(HOTEL_CATEGORY_LABEL_KEYS[option.category])}</span>
              <span className={styles.resultItemDetail}>{formatEur(option.priceEur)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {nearbyPeriod ? (
        <p className={styles.resultItemDetail}>
          {tf("realScenario.hotel.alternatives.nearbyPeriod", {
            weekdayArrival: nearbyPeriod.weekdayLabelArrival,
            arrival: formatCivilDateDisplay(nearbyPeriod.arrivalDate),
            weekdayDeparture: nearbyPeriod.weekdayLabelDeparture,
            departure: formatCivilDateDisplay(nearbyPeriod.departureDate),
            categories: nearbyPeriod.availableCategories.map((category) => t(HOTEL_CATEGORY_LABEL_KEYS[category])).join(", "),
          })}
        </p>
      ) : null}
    </Card>
  );
}

/** "Zimmer" (Auftrag E8-08 §2, erster Fachreiter): Zimmerkarten je Kategorie, Belegungskalender. */
export function HotelRoomsView() {
  const { state } = useRealScenarioSession();
  const data = asHotelData(state.scenarioData);
  const availability = data.lastAvailability;

  return (
    <>
      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.tabs.hotel.rooms")}</h2>
        {availability ? (
          <p className={styles.resultItemDetail}>
            {availability.message} · {t("realScenario.hotel.rooms.parkingLabel")}:{" "}
            {availability.parkingAvailable === null ? t("realScenario.hotel.rooms.notChecked") : t(availability.parkingAvailable ? "realScenario.hotel.rooms.available" : "realScenario.hotel.rooms.unavailable")}
          </p>
        ) : (
          <p className={styles.resultEmpty}>{t("realScenario.hotel.rooms.notCheckedYet")}</p>
        )}
        <div className={styles.roomCardsGrid}>
          {HOTEL_CATEGORY_ORDER.map((category) => (
            <RoomCard key={category} category={category} />
          ))}
        </div>
      </Card>

      <AvailabilityAlternatives />

      <Card as="section" className={stepStyles.step}>
        <h2>{t("realScenario.hotel.occupancy.heading")}</h2>
        <OccupancyCalendar />
      </Card>
    </>
  );
}
