import type { HotelSessionStateResponse } from "@simeas/shared";
import { describe, expect, it } from "vitest";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import {
  formatCountdown,
  hotelAfterCallMessage,
  hotelHasOpenBusiness,
  hotelOutboxMapper,
  hotelResultMapper,
  isNightInRange,
  occupancyCellStatus,
  onHotelToolResponse,
  remainingSecondsUntil,
} from "../../../../src/demo/real-scenario/hotel/data";
import { asHotelData, EMPTY_HOTEL_DATA, type HotelScenarioData } from "../../../../src/demo/real-scenario/hotel/types";
import type { RealScenarioSessionState } from "../../../../src/demo/real-scenario/types";

function toolResponse(toolName: string, body: unknown, isError = false) {
  return { toolName, isError, fullResult: JSON.stringify(body) };
}

function emptyState(): HotelSessionStateResponse {
  return { role: null, bookings: [], activeQuote: null, guestRequests: [], occupancy: [], outbox: [], t0Date: null };
}

describe("occupancyCellStatus (Auftrag E8-08 §2)", () => {
  it("voll bei free:0, unabhängig von der Gesamtkapazität", () => {
    expect(occupancyCellStatus(0, 18)).toBe("full");
    expect(occupancyCellStatus(0, 6)).toBe("full");
  });

  it("knapp bei höchstens 20% der Kapazität (mindestens 1 Einheit), aber mehr als 0", () => {
    expect(occupancyCellStatus(1, 6)).toBe("tight"); // 20% von 6 = 1.2 -> aufgerundet auf 2, 1 liegt darunter
    expect(occupancyCellStatus(2, 6)).toBe("tight");
    expect(occupancyCellStatus(4, 18)).toBe("tight");
    expect(occupancyCellStatus(1, 12)).toBe("tight");
  });

  it("frei oberhalb der Knapp-Schwelle", () => {
    expect(occupancyCellStatus(3, 6)).toBe("free");
    expect(occupancyCellStatus(18, 18)).toBe("free");
    expect(occupancyCellStatus(5, 18)).toBe("free");
  });
});

describe("isNightInRange (Auftrag E8-08 §2/§5): Anreise inklusive, Abreise exklusiv", () => {
  it("die Anreisenacht zählt, die Abreisenacht nicht mehr", () => {
    expect(isNightInRange("2026-10-03", "2026-10-03", "2026-10-05")).toBe(true);
    expect(isNightInRange("2026-10-04", "2026-10-03", "2026-10-05")).toBe(true);
    expect(isNightInRange("2026-10-05", "2026-10-03", "2026-10-05")).toBe(false);
  });

  it("Nächte außerhalb des Zeitraums zählen nicht", () => {
    expect(isNightInRange("2026-10-02", "2026-10-03", "2026-10-05")).toBe(false);
    expect(isNightInRange("2026-10-10", "2026-10-03", "2026-10-05")).toBe(false);
  });
});

describe("remainingSecondsUntil/formatCountdown (Auftrag E8-08 §5)", () => {
  it("zählt bis 0 herunter, nie negativ", () => {
    const now = Date.parse("2026-09-26T18:00:00.000Z");
    expect(remainingSecondsUntil("2026-09-26T18:04:32.000Z", now)).toBe(272);
    expect(remainingSecondsUntil("2026-09-26T17:59:00.000Z", now)).toBe(0);
  });

  it("formatiert mm:ss", () => {
    expect(formatCountdown(272)).toBe("4:32");
    expect(formatCountdown(5)).toBe("0:05");
    expect(formatCountdown(0)).toBe("0:00");
  });
});

describe("onHotelToolResponse (Auftrag E8-08 §1)", () => {
  it("hotel_get_context: baut keine eigene Karte (wie service_get_context/tech_get_context)", () => {
    const result = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_get_context", { found: true, role: { id: "HT-G301", displayName: "Anna Seidel", summary: "…" }, bookings: [], guestRequests: [], t0Date: "2026-09-26", message: "ok" }));
    expect(result).toBeUndefined();
  });

  it("hotel_search_knowledge: Quellenkarte nur bei echtem Treffer, geleert bei Fehlschlag", () => {
    const found = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_search_knowledge", { found: true, results: [{ documentId: "HT-05", version: "1", title: "Frühstück", excerpt: "…" }], message: "1 Treffer" })) as HotelScenarioData;
    expect(found.knowledgeResult?.documentId).toBe("HT-05");

    const notFound = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_search_knowledge", { found: false, results: [], message: "Keine passende Antwort gefunden." })) as HotelScenarioData;
    expect(notFound.knowledgeResult).toBeNull();
  });

  it("hotel_find_availability: bei Erfolg Kategorien + Parkplatz, Katalogdaten bleiben kumulativ bekannt", () => {
    const comfort = { category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: true };
    const superior = { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false };
    const first = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_find_availability", { found: true, categories: [comfort, superior], parkingAvailable: true, message: "Komfort und Superior verfügbar." })) as HotelScenarioData;
    expect(first.lastAvailability?.found).toBe(true);
    expect(first.lastAvailability?.categories).toHaveLength(2);
    expect(first.knownCategories.comfort_double?.priceEur).toBe(119);
    expect(first.knownCategories.superior_double?.priceEur).toBe(149);

    // Eine zweite Prüfung nur für "family" darf das zuvor bekannte Komfort/Superior nicht vergessen.
    const family = { category: "family", available: true, priceEur: 189, maxOccupancy: 4, accessibleNote: null, recommended: false };
    const second = onHotelToolResponse(first, toolResponse("hotel_find_availability", { found: true, categories: [family], parkingAvailable: null, message: "Familienzimmer verfügbar." })) as HotelScenarioData;
    expect(second.knownCategories.comfort_double?.priceEur).toBe(119);
    expect(second.knownCategories.family?.priceEur).toBe(189);
    expect(second.lastAvailability?.categories).toEqual([family]);
  });

  it("hotel_find_availability: no_availability liefert Hinweis und Alternativen getrennt vom Zimmerergebnis", () => {
    const rejected = onHotelToolResponse(
      EMPTY_HOTEL_DATA,
      toolResponse("hotel_find_availability", {
        found: false,
        reason: "no_availability",
        categories: [{ category: "family", available: false, priceEur: 189, maxOccupancy: 4, accessibleNote: null, recommended: false }],
        parkingAvailable: null,
        alternatives: { otherCategories: [{ category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: false }], nearbyPeriod: null },
        message: "Familienzimmer an diesem Tag vollständig belegt.",
      }),
    ) as HotelScenarioData;
    expect(rejected.lastAvailability?.found).toBe(false);
    expect(rejected.lastAvailability?.alternatives?.otherCategories).toHaveLength(1);
    expect(rejected.knownCategories.comfort_double?.priceEur).toBe(119);
  });

  it("hotel_find_availability: parking_unavailable bleibt vom Zimmerergebnis getrennt (eigener Fehlercode, keine Kategorienliste)", () => {
    const rejected = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_find_availability", { found: false, error: "parking_unavailable", message: "Parkplatz an dieser Nacht vollständig belegt." })) as HotelScenarioData;
    expect(rejected.lastAvailability?.found).toBe(false);
    expect(rejected.lastAvailability?.categories).toEqual([]);
    expect(rejected.lastAvailability?.message).toContain("Parkplatz");
  });

  it("hotel_quote_stay: Positionen/Vorher-Nachher aus der Werkzeugantwort, Ablehnung behält die Nachricht", () => {
    const ok = onHotelToolResponse(
      EMPTY_HOTEL_DATA,
      toolResponse("hotel_quote_stay", {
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
        expiresAt: "2026-09-26T18:05:00.000Z",
        message: "Angebot erstellt: 326 €.",
      }),
    ) as HotelScenarioData;
    expect(ok.lastQuote?.totalEur).toBe(326);
    expect(ok.lastQuote?.positions).toHaveLength(3);
    expect(ok.lastQuote?.positions?.reduce((sum, position) => sum + position.totalEur, 0)).toBe(326);

    const rejected = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_quote_stay", { ok: false, error: "occupancy_exceeded", message: "Zu viele Personen für diese Kategorie." })) as HotelScenarioData;
    expect(rejected.lastQuote?.ok).toBe(false);
    expect(rejected.lastQuote?.error).toBe("occupancy_exceeded");
  });

  it("hotel_commit_booking: übernimmt Buchung/Nachricht unverändert, gesichert und abgelehnt", () => {
    const booking = {
      bookingId: "HT-B302",
      status: "confirmed",
      version: 2,
      category: "family",
      arrivalDate: "2026-10-13",
      departureDate: "2026-10-16",
      weekdayLabelArrival: "Dienstag",
      weekdayLabelDeparture: "Freitag",
      nights: 3,
      adults: 2,
      childrenAges: [5, 9],
      breakfast: true,
      parking: false,
      positions: [],
      totalEur: 687,
      arrivalNote: null,
    };
    const ok = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_commit_booking", { ok: true, alreadyCommitted: false, booking, message: "Buchung geändert (Version 2)." })) as HotelScenarioData;
    expect(ok.lastCommit?.ok).toBe(true);
    expect(ok.lastCommit?.booking?.bookingId).toBe("HT-B302");

    const rejected = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_commit_booking", { ok: false, error: "parking_unavailable", message: "Parkplatz nicht mehr verfügbar." })) as HotelScenarioData;
    expect(rejected.lastCommit?.ok).toBe(false);
    expect(rejected.lastCommit?.booking).toBeUndefined();
  });

  it("hotel_cancel_booking: übernimmt ok/message unverändert", () => {
    const rejected = onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("hotel_cancel_booking", { ok: false, error: "too_late_to_cancel", message: "Stornofrist bereits abgelaufen." })) as HotelScenarioData;
    expect(rejected.lastCancel?.ok).toBe(false);
    expect(rejected.lastCancel?.message).toContain("Stornofrist");
  });

  it("hotel_create_guest_request: unterscheidet noted von pending_review", () => {
    const noted = onHotelToolResponse(
      EMPTY_HOTEL_DATA,
      toolResponse("hotel_create_guest_request", { ok: true, requestId: "HT-R1", request: { requestId: "HT-R1", bookingId: "HT-B1", type: "late_arrival", status: "noted", description: "…", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" }, message: "Anreisehinweis vermerkt." }),
    ) as HotelScenarioData;
    expect(noted.lastGuestRequest?.request?.status).toBe("noted");

    const pending = onHotelToolResponse(
      EMPTY_HOTEL_DATA,
      toolResponse("hotel_create_guest_request", { ok: true, requestId: "HT-R2", request: { requestId: "HT-R2", bookingId: "HT-B1", type: "late_checkout", status: "pending_review", description: "…", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" }, message: "Wird geprüft." }),
    ) as HotelScenarioData;
    expect(pending.lastGuestRequest?.request?.status).toBe("pending_review");
  });

  it("liefert undefined bei unbekanntem Werkzeugnamen oder nicht parsbarer Nutzlast", () => {
    expect(onHotelToolResponse(EMPTY_HOTEL_DATA, toolResponse("some_other_tool", { anything: true }))).toBeUndefined();
    expect(onHotelToolResponse(EMPTY_HOTEL_DATA, { toolName: "hotel_get_context", isError: false, fullResult: "{not json" })).toBeUndefined();
  });
});

describe("hotelResultMapper/hotelOutboxMapper (Auftrag E8-08 §4)", () => {
  function stateWith(data: HotelScenarioData, contact = "anna.seidel@example.com"): RealScenarioSessionState {
    return { ...createInitialRealScenarioSessionState("hotel", "rooms"), scenarioData: data, role: { id: "HT-G301", scenario: "hotel", displayName: "Anna Seidel", summary: "…", contact } };
  }

  it("eine bestätigte Buchung erscheint unter gesichert, mit 'geändert' ab Version 2", () => {
    const confirmedOnce: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), bookings: [{ bookingId: "HT-B1", status: "confirmed", version: 1, category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", weekdayLabelArrival: "Samstag", weekdayLabelDeparture: "Montag", nights: 2, adults: 2, childrenAges: [], breakfast: true, parking: true, positions: [], totalEur: 326, arrivalNote: null }] } };
    const result = hotelResultMapper(stateWith(confirmedOnce));
    expect(result.confirmed).toHaveLength(1);
    expect(result.confirmed[0].label).not.toContain("geändert");

    const changed: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), bookings: [{ ...confirmedOnce.hotel!.bookings[0], version: 2 }] } };
    const changedResult = hotelResultMapper(stateWith(changed));
    expect(changedResult.confirmed[0].label).toContain("geändert");
  });

  it("eine stornierte Buchung erscheint als eigene Zeile 'storniert', nie unter gesichert", () => {
    const cancelled: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), bookings: [{ bookingId: "HT-B2", status: "cancelled", version: 1, category: "family", arrivalDate: "2026-10-06", departureDate: "2026-10-09", weekdayLabelArrival: "Dienstag", weekdayLabelDeparture: "Freitag", nights: 3, adults: 2, childrenAges: [5, 9], breakfast: true, parking: false, positions: [], totalEur: 687, arrivalNote: null }] } };
    const result = hotelResultMapper(stateWith(cancelled));
    expect(result.confirmed).toHaveLength(0);
    expect(result.pending.map((line) => line.label).join()).toContain("storniert");
  });

  it("ein aktives Angebot ohne Buchung erscheint unter offen, nie unter gesichert", () => {
    const withQuote: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), activeQuote: { quoteId: "HT-Q1", category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", totalEur: 326, expiresAt: "2026-09-26T18:05:00.000Z", bookingId: null, parking: true } } };
    const result = hotelResultMapper(stateWith(withQuote));
    expect(result.confirmed).toHaveLength(0);
    expect(result.pending.map((line) => line.label).join()).toContain("326");
  });

  it("Gästewünsche: noted zählt als gesichert, pending_review als offen", () => {
    const data: HotelScenarioData = {
      ...EMPTY_HOTEL_DATA,
      hotel: {
        ...emptyState(),
        guestRequests: [
          { requestId: "HT-R1", bookingId: "HT-B1", type: "late_arrival", status: "noted", description: "…", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" },
          { requestId: "HT-R2", bookingId: "HT-B1", type: "late_checkout", status: "pending_review", description: "…", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" },
        ],
      },
    };
    const result = hotelResultMapper(stateWith(data));
    expect(result.confirmed.map((line) => line.id)).toEqual(["request-HT-R1"]);
    expect(result.pending.map((line) => line.id)).toEqual(["request-HT-R2"]);
  });

  it("fehlgeschlagene Ereignisse erscheinen getrennt unter fehlgeschlagen", () => {
    const state = { ...stateWith(EMPTY_HOTEL_DATA), events: [{ sessionId: "s1", toolCallId: "tc1", executionId: "ex1", workflowVersion: "v1", eventId: "e1", stepId: "hotel_booking_commit", attempt: 0, sequence: 1, timestamp: "2026-09-26T18:00:00.000Z", status: "failed" as const, display: {} }] };
    const result = hotelResultMapper(state);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].label).toBe("Reservierung bestätigt");
  });

  it("outboxMapper bündelt alle Einträge zu einer Karte an die Demo-Adresse der Rolle", () => {
    const data: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "HT-B1: …" }] } };
    const card = hotelOutboxMapper(stateWith(data, "anna.seidel@example.com"));
    expect(card?.recipient).toBe("anna.seidel@example.com");
    expect(card?.body).toContain("HT-B1");
  });

  it("outboxMapper liefert null ohne Postausgang", () => {
    expect(hotelOutboxMapper(stateWith(EMPTY_HOTEL_DATA))).toBeNull();
  });

  it("asHotelData fällt für null/undefined auf die leere Fixtur zurück", () => {
    expect(asHotelData(null)).toEqual(EMPTY_HOTEL_DATA);
    expect(asHotelData(undefined)).toEqual(EMPTY_HOTEL_DATA);
  });

  it("hasOpenBusiness/afterCallMessage: kein Hinweis ohne offenen Wunsch/Angebot (Auftrag E8-10 §8, Befund K-05)", () => {
    expect(hotelHasOpenBusiness(stateWith(EMPTY_HOTEL_DATA))).toBe(false);

    const confirmedOnly: HotelScenarioData = {
      ...EMPTY_HOTEL_DATA,
      hotel: { ...emptyState(), bookings: [{ bookingId: "HT-B1", status: "confirmed", version: 1, category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", weekdayLabelArrival: "Samstag", weekdayLabelDeparture: "Montag", nights: 2, adults: 2, childrenAges: [], breakfast: true, parking: true, positions: [], totalEur: 326, arrivalNote: null }] },
    };
    expect(hotelHasOpenBusiness(stateWith(confirmedOnly))).toBe(false);
  });

  it("hasOpenBusiness/afterCallMessage: offenes Angebot ohne Buchung -> 'noch 5 Minuten gültig'", () => {
    const withQuote: HotelScenarioData = { ...EMPTY_HOTEL_DATA, hotel: { ...emptyState(), activeQuote: { quoteId: "HT-Q1", category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", totalEur: 326, expiresAt: "2026-09-26T18:05:00.000Z", bookingId: null, parking: true } } };
    expect(hotelHasOpenBusiness(stateWith(withQuote))).toBe(true);
    expect(hotelAfterCallMessage(stateWith(withQuote))).toBe("Ihr Angebot ist noch 5 Minuten gültig.");
  });

  it("hasOpenBusiness/afterCallMessage: offener Gästewunsch (pending_review) -> 'liegt der Rezeption vor', geht vor einem offenen Angebot", () => {
    const withPendingRequest: HotelScenarioData = {
      ...EMPTY_HOTEL_DATA,
      hotel: {
        ...emptyState(),
        activeQuote: { quoteId: "HT-Q1", category: "comfort_double", arrivalDate: "2026-10-03", departureDate: "2026-10-05", totalEur: 326, expiresAt: "2026-09-26T18:05:00.000Z", bookingId: null, parking: true },
        guestRequests: [{ requestId: "HT-R1", bookingId: "HT-B1", type: "late_checkout", status: "pending_review", description: "…", priority: "normal", createdAt: "2026-09-26T18:00:00.000Z" }],
      },
    };
    expect(hotelHasOpenBusiness(stateWith(withPendingRequest))).toBe(true);
    expect(hotelAfterCallMessage(stateWith(withPendingRequest))).toBe("Ihr Wunsch liegt der Rezeption vor.");
  });
});
