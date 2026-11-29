import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HotelStayView } from "../../../../src/demo/real-scenario/views/HotelStayView";
import { EMPTY_HOTEL_DATA, type HotelScenarioData } from "../../../../src/demo/real-scenario/hotel/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

function renderView(scenarioData: HotelScenarioData) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenarioData }}>
      <HotelStayView />
    </RealScenarioSessionContextForTest>,
  );
}

function emptyHotelState() {
  return { role: null, bookings: [], activeQuote: null, guestRequests: [], occupancy: [], outbox: [], t0Date: null };
}

describe("HotelStayView (Auftrag E8-08 §3)", () => {
  it("zeigt das Anna-Angebot mit drei Einzelpositionen, die sich zu 326 Euro summieren, und den Countdown", () => {
    renderView({
      ...EMPTY_HOTEL_DATA,
      lastQuote: {
        ok: true,
        quoteId: "HT-Q1",
        category: "comfort_double",
        positions: [
          { label: "Komfort-Doppelzimmer, 2 Nacht/Nächte × 119 €", totalEur: 238 },
          { label: "Frühstück, 2 Nacht/Nächte × 32 €", totalEur: 64 },
          { label: "Parkplatz, 2 Nacht/Nächte × 12 €", totalEur: 24 },
        ],
        totalEur: 326,
        version: 1,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        message: "Angebot erstellt: 326 €.",
      },
    });
    expect(screen.getByText("Komfort-Doppelzimmer, 2 Nacht/Nächte × 119 €")).toBeInTheDocument();
    expect(screen.getByText("Frühstück, 2 Nacht/Nächte × 32 €")).toBeInTheDocument();
    expect(screen.getByText("Parkplatz, 2 Nacht/Nächte × 12 €")).toBeInTheDocument();
    expect(screen.getByText("238,00 €")).toBeInTheDocument();
    expect(screen.getByText("64,00 €")).toBeInTheDocument();
    expect(screen.getByText("24,00 €")).toBeInTheDocument();
    expect(screen.getByText("326,00 €")).toBeInTheDocument();
    expect(screen.getByText(/läuft ab in/)).toBeInTheDocument();
  });

  it("zeigt ein abgelaufenes Angebot als abgelaufen, nicht mit einem Countdown", () => {
    renderView({ ...EMPTY_HOTEL_DATA, lastQuote: { ok: true, quoteId: "HT-Q2", category: "family", totalEur: 687, version: 1, expiresAt: new Date(Date.now() - 60_000).toISOString(), message: "…" } });
    expect(screen.getByText(/abgelaufen/)).toBeInTheDocument();
  });

  it("ein abgelehntes Angebot erscheint nie als Buchung, sondern mit der Ablehnungsnachricht", () => {
    renderView({ ...EMPTY_HOTEL_DATA, lastQuote: { ok: false, error: "no_availability", message: "Familienzimmer an diesem Tag vollständig belegt." } });
    expect(screen.getByText("Angebot nicht möglich")).toBeInTheDocument();
    expect(screen.getByText("Familienzimmer an diesem Tag vollständig belegt.")).toBeInTheDocument();
  });

  it("Buchungsstatus: bestätigt (Demo), storniert und eingecheckt erscheinen mit unterschiedlichem Badge-Text", () => {
    renderView({
      ...EMPTY_HOTEL_DATA,
      hotel: {
        ...emptyHotelState(),
        bookings: [
          { bookingId: "HT-B1", status: "confirmed", version: 1, category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", weekdayLabelArrival: "Samstag", weekdayLabelDeparture: "Montag", nights: 2, adults: 2, childrenAges: [], breakfast: true, parking: true, positions: [], totalEur: 326, arrivalNote: null },
          { bookingId: "HT-B2", status: "cancelled", version: 1, category: "family", arrivalDate: "2026-10-06", departureDate: "2026-10-09", weekdayLabelArrival: "Dienstag", weekdayLabelDeparture: "Freitag", nights: 3, adults: 2, childrenAges: [5, 9], breakfast: true, parking: false, positions: [], totalEur: 687, arrivalNote: null },
          { bookingId: "HT-B3", status: "checked_in", version: 1, category: "superior_double", arrivalDate: "2026-09-25", departureDate: "2026-09-27", weekdayLabelArrival: "Freitag", weekdayLabelDeparture: "Sonntag", nights: 2, adults: 1, childrenAges: [], breakfast: false, parking: false, positions: [], totalEur: 298, arrivalNote: null },
        ],
      },
    });
    expect(screen.getByText("bestätigt (Demo)")).toBeInTheDocument();
    expect(screen.getByText("storniert")).toBeInTheDocument();
    expect(screen.getByText("eingecheckt")).toBeInTheDocument();
  });

  it("Gästewünsche: 'vermerkt' und 'in Prüfung' sind sichtbar unterschieden", () => {
    renderView({
      ...EMPTY_HOTEL_DATA,
      hotel: {
        ...emptyHotelState(),
        guestRequests: [
          { requestId: "HT-R1", bookingId: "HT-B1", type: "late_arrival", status: "noted", description: "Ankunft gegen 23 Uhr", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" },
          { requestId: "HT-R2", bookingId: "HT-B3", type: "late_checkout", status: "pending_review", description: "Später Check-out bis 13 Uhr", priority: "normal", createdAt: "2026-09-26T09:00:00.000Z" },
        ],
      },
    });
    expect(screen.getByText("vermerkt")).toBeInTheDocument();
    expect(screen.getByText("in Prüfung")).toBeInTheDocument();
    expect(screen.getByText("Ankunft gegen 23 Uhr")).toBeInTheDocument();
    expect(screen.getByText("Später Check-out bis 13 Uhr")).toBeInTheDocument();
  });

  it("CommitResultCard zeigt gesichert/nicht gesichert je nach Ergebnis, nie beides zugleich", () => {
    renderView({ ...EMPTY_HOTEL_DATA, lastCommit: { ok: true, message: "Reservierung bestätigt (326 €)." } });
    expect(screen.getByText("Reservierung gesichert")).toBeInTheDocument();
    expect(screen.queryByText("Reservierung nicht gesichert")).not.toBeInTheDocument();
  });

  it("eine leere Gästekarte zeigt einen Hinweis statt erfundener Daten", () => {
    renderView(EMPTY_HOTEL_DATA);
    expect(screen.getByText("Noch keine Gästedaten geladen.")).toBeInTheDocument();
  });
});
