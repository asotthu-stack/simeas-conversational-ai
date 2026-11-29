import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HotelRoomsView } from "../../../../src/demo/real-scenario/views/HotelRoomsView";
import { EMPTY_HOTEL_DATA, type HotelScenarioData } from "../../../../src/demo/real-scenario/hotel/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

function renderView(scenarioData: HotelScenarioData) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenarioData }}>
      <HotelRoomsView />
    </RealScenarioSessionContextForTest>,
  );
}

describe("HotelRoomsView (Auftrag E8-08 §2)", () => {
  it("zeigt alle vier Zimmerkategorien als 'noch nicht geprüft', solange keine Prüfung stattgefunden hat", () => {
    renderView(EMPTY_HOTEL_DATA);
    expect(screen.getByText("Einzelzimmer")).toBeInTheDocument();
    expect(screen.getByText("Komfort-Doppelzimmer")).toBeInTheDocument();
    expect(screen.getByText("Superior-Doppelzimmer")).toBeInTheDocument();
    expect(screen.getByText("Familienzimmer")).toBeInTheDocument();
    expect(screen.getAllByText("noch nicht geprüft").length).toBeGreaterThanOrEqual(4);
  });

  it("nach einer Prüfung zeigen die geprüften Kategorien verfügbar/nicht verfügbar, die Empfehlung hervorgehoben", () => {
    renderView({
      ...EMPTY_HOTEL_DATA,
      knownCategories: {
        comfort_double: { category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: true },
        superior_double: { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false },
      },
      lastAvailability: {
        found: true,
        categories: [
          { category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: true },
          { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false },
        ],
        parkingAvailable: true,
        alternatives: null,
        message: "Komfort- und Superior-Doppelzimmer verfügbar, Parkplatz frei.",
      },
    });
    expect(screen.getAllByText("verfügbar").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Empfehlung")).toBeInTheDocument();
    expect(screen.getByText(/Grundpreis: 119,00 €/)).toBeInTheDocument();
    // Einzelzimmer/Familienzimmer wurden nicht mitgeprüft - bleiben "noch nicht geprüft".
    expect(screen.getAllByText("noch nicht geprüft").length).toBeGreaterThanOrEqual(2);
  });

  it("Parkplatzergebnis steht getrennt vom Zimmerergebnis (parking_unavailable)", () => {
    renderView({ ...EMPTY_HOTEL_DATA, lastAvailability: { found: false, categories: [], parkingAvailable: null, alternatives: null, message: "Parkplatz an dieser Nacht vollständig belegt." } });
    expect(screen.getByText(/Parkplatz an dieser Nacht vollständig belegt\./)).toBeInTheDocument();
  });

  it("zeigt den Belegungskalender mit Kategorien und Parkplatzzeile für Annas Zeitraum", () => {
    const t0 = "2026-09-26";
    renderView({
      ...EMPTY_HOTEL_DATA,
      hotel: {
        role: null,
        bookings: [],
        activeQuote: null,
        guestRequests: [],
        occupancy: [{ date: t0, weekdayLabel: "Samstag", categories: { single: { free: 12, total: 12 }, comfort_double: { free: 18, total: 18 }, superior_double: { free: 12, total: 12 }, family: { free: 6, total: 6 } }, parking: { free: 12, total: 12 } }],
        outbox: [],
        t0Date: t0,
      },
    });
    expect(screen.getByLabelText("Samstag, 26. September, Komfort-Doppelzimmer: 18 von 18 frei")).toBeInTheDocument();
    expect(screen.getByLabelText("Samstag, 26. September, Parkplatz: 12 von 12 frei")).toBeInTheDocument();
  });

  it("markiert die Parkplatzzeile als 'laufende Anfrage', solange ein Angebot mit Parkplatz noch nicht committet ist (Auftrag E8-10 §8, Befund K-06)", () => {
    const t0 = "2026-09-26";
    renderView({
      ...EMPTY_HOTEL_DATA,
      hotel: {
        role: null,
        bookings: [],
        activeQuote: { quoteId: "HT-Q1", category: "comfort_double", arrivalDate: t0, departureDate: "2026-09-28", totalEur: 326, expiresAt: "2026-09-26T18:05:00.000Z", bookingId: null, parking: true },
        guestRequests: [],
        occupancy: [{ date: t0, weekdayLabel: "Samstag", categories: { single: { free: 12, total: 12 }, comfort_double: { free: 18, total: 18 }, superior_double: { free: 12, total: 12 }, family: { free: 6, total: 6 } }, parking: { free: 12, total: 12 } }],
        outbox: [],
        t0Date: t0,
      },
    });
    const parkingCell = screen.getByLabelText("Samstag, 26. September, Parkplatz: 12 von 12 frei");
    expect(parkingCell.className).toMatch(/occupancyCellRequested/);
  });
});
