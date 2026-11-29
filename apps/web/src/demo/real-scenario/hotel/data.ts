import {
  HotelCancelBookingResultSchema,
  HotelCommitBookingResultSchema,
  HotelCreateGuestRequestResultSchema,
  HotelFindAvailabilityResultSchema,
  HotelGetContextResultSchema,
  HotelQuoteStayResultSchema,
  HotelSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { HotelBookingStatus, HotelCategory, HotelCategoryOption, HotelGuestRequestStatus, HotelGuestRequestType } from "@simeas/shared";
import { getActiveLocale, t, tf, type TranslationKey } from "../../../i18n";
import { formatCurrencyEur, localeTag } from "../../../i18n/format";
import * as sessionApi from "../../session/api";
import type { OutboxCardData, RealScenarioSessionState, ScenarioResultData, ScenarioResultLine, ScenarioToolResponseProps, SessionRef } from "../types";
import { asHotelData, type HotelKnownCategories, type HotelScenarioData } from "./types";

export { asHotelData };

/** Zusätzliche Ablauf-Schritt-Labels der Hotelrezeption (Auftrag E8-08 §1, E8-07 §8) - `request_check` nutzt bewusst das bereits vorhandene generische Label. */
export const HOTEL_STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  hotel_guest_lookup: "realScenario.hotel.step.guestLookup",
  hotel_knowledge_search: "realScenario.hotel.step.knowledgeSearch",
  hotel_availability_check: "realScenario.hotel.step.availabilityCheck",
  hotel_quote_create: "realScenario.hotel.step.quoteCreate",
  hotel_booking_commit: "realScenario.hotel.step.bookingCommit",
  hotel_confirmation_prepare: "realScenario.hotel.step.confirmationPrepare",
  hotel_booking_cancel: "realScenario.hotel.step.bookingCancel",
  hotel_guest_request: "realScenario.hotel.step.guestRequest",
};

/**
 * Schritte, deren bestätigtes (`succeeded`/`failed`) Eintreffen einen `GET .../hotel/state`-Refresh
 * auslösen (Auftrag E8-08 §1) - `hotel_availability_check`/`hotel_knowledge_search` lösen bewusst
 * **kein** Nachladen aus, ihre Antworten kommen ausschließlich aus der Werkzeugantwort selbst.
 */
export const HOTEL_DATA_REFRESH_STEP_IDS = new Set([
  "hotel_guest_lookup",
  "hotel_quote_create",
  "hotel_booking_commit",
  "hotel_confirmation_prepare",
  "hotel_booking_cancel",
  "hotel_guest_request",
]);

/** Feste Reihenfolge der vier Zimmerkategorien (Auftrag E8-08 §2, Briefing §3.2) - immer alle vier Karten, unabhängig davon, welche Kategorie zuletzt geprüft wurde. */
export const HOTEL_CATEGORY_ORDER: HotelCategory[] = ["single", "comfort_double", "superior_double", "family"];

export const HOTEL_CATEGORY_LABEL_KEYS: Record<HotelCategory, TranslationKey> = {
  single: "realScenario.hotel.category.single",
  comfort_double: "realScenario.hotel.category.comfortDouble",
  superior_double: "realScenario.hotel.category.superiorDouble",
  family: "realScenario.hotel.category.family",
};

export const HOTEL_BOOKING_STATUS_LABEL_KEYS: Record<HotelBookingStatus, TranslationKey> = {
  confirmed: "realScenario.hotel.bookingStatus.confirmed",
  cancelled: "realScenario.hotel.bookingStatus.cancelled",
  checked_in: "realScenario.hotel.bookingStatus.checkedIn",
};

export const HOTEL_GUEST_REQUEST_TYPE_LABEL_KEYS: Record<HotelGuestRequestType, TranslationKey> = {
  late_arrival: "realScenario.hotel.requestType.lateArrival",
  late_checkout: "realScenario.hotel.requestType.lateCheckout",
  reception_callback: "realScenario.hotel.requestType.receptionCallback",
};

export const HOTEL_GUEST_REQUEST_STATUS_LABEL_KEYS: Record<HotelGuestRequestStatus, TranslationKey> = {
  noted: "realScenario.hotel.requestStatus.noted",
  pending_review: "realScenario.hotel.requestStatus.pendingReview",
};

/** Wie `support/data.ts`/`RealCartView` - dieselbe sprachabhängige EUR-Formatierung (Auftrag E10-01 §A4). */
export function formatEur(value: number): string {
  return formatCurrencyEur(getActiveLocale(), value);
}

/** "2026-09-29" -> "29.09.2026" wie `support/data.ts`/`techsupport/data.ts`. */
export function formatCivilDateDisplay(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

/** "2026-10-03" -> "3. Oktober" (de) bzw. "3 October" (en) (ohne Jahr, Auftrag E8-08 §2: Kalenderzellen-Beschriftung "Samstag, 3. Oktober, …"). */
export function formatOccupancyDayMonth(value: string): string {
  const formatter = new Intl.DateTimeFormat(localeTag(getActiveLocale()), { day: "numeric", month: "long", timeZone: "UTC" });
  return formatter.format(new Date(`${value}T12:00:00Z`));
}

export type OccupancyStatus = "free" | "tight" | "full";

/**
 * Auslastungsfarbregel (Auftrag E8-08 §2, Bericht §Auslastungsfarbregel als Tabelle): "voll" ist
 * durch den Auftrag fest auf `free:0` gelegt; "knapp" beginnt darunter bei höchstens 20 % der
 * Kapazität (mindestens 1 Einheit), alles darüber ist "frei".
 */
export function occupancyCellStatus(free: number, total: number): OccupancyStatus {
  if (free <= 0) return "full";
  if (free <= Math.max(1, Math.ceil(total * 0.2))) return "tight";
  return "free";
}

/** Anreise inklusive, Abreise exklusiv (Auftrag E8-08 §2/§5, Briefing §3.2) - Datumsstrings im Format `YYYY-MM-DD` sortieren lexikografisch wie chronologisch. */
export function isNightInRange(date: string, arrivalDate: string, departureDate: string): boolean {
  return date >= arrivalDate && date < departureDate;
}

/** Restsekunden bis zum Ablauf eines Angebots (Auftrag E8-08 §1/§5: "Ablauf-Countdown"), nie negativ. */
export function remainingSecondsUntil(expiresAt: string, now: number = Date.now()): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000));
}

/** Restsekunden -> "4:32". */
export function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/** `ScenarioDefinition.loadScenarioData` (Auftrag E8-08 §1): maßgebliche Quelle für "Zimmer"/"Aufenthalt", ergänzt die ephemeren Werkzeugkarten statt sie zu überschreiben. */
export async function loadHotelScenarioData(session: SessionRef, previous: unknown): Promise<HotelScenarioData> {
  const data = asHotelData(previous);
  const hotel = await sessionApi.getHotelState(session.sessionId, session.sessionToken);
  return { ...data, hotel };
}

function parseFullResult(fullResult: string | undefined): unknown {
  if (!fullResult) return undefined;
  try {
    return JSON.parse(fullResult);
  } catch {
    return undefined;
  }
}

function mergeKnownCategories(known: HotelKnownCategories, options: HotelCategoryOption[]): HotelKnownCategories {
  if (options.length === 0) return known;
  const next = { ...known };
  for (const option of options) next[option.category] = option;
  return next;
}

/**
 * `ScenarioDefinition.onToolResponse` (Auftrag E8-08 §1): wertet alle sieben Hotel-Werkzeuge aus.
 * `hotel_get_context` baut wie `service_get_context`/`tech_get_context` keine eigene Karte - der
 * amtliche Gästekontext kommt aus `state.hotel` (aktuell gehalten über den SSE-ausgelösten Refresh
 * oben).
 */
export function onHotelToolResponse(previous: unknown, response: ScenarioToolResponseProps): unknown {
  const data = asHotelData(previous);
  const raw = parseFullResult(response.fullResult);
  if (raw === undefined) return undefined;

  switch (response.toolName) {
    case "hotel_get_context": {
      const parsed = HotelGetContextResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return undefined;
    }

    case "hotel_search_knowledge": {
      const parsed = HotelSearchKnowledgeResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, knowledgeResult: parsed.data.found && parsed.data.results.length > 0 ? parsed.data.results[0] : null };
    }

    case "hotel_find_availability": {
      const parsed = HotelFindAvailabilityResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;

      if (result.found) {
        return {
          ...data,
          knownCategories: mergeKnownCategories(data.knownCategories, result.categories),
          lastAvailability: { found: true, categories: result.categories, parkingAvailable: result.parkingAvailable, alternatives: null, message: result.message },
        };
      }
      if ("reason" in result) {
        const knownCategories = mergeKnownCategories(mergeKnownCategories(data.knownCategories, result.categories), result.alternatives.otherCategories);
        return {
          ...data,
          knownCategories,
          lastAvailability: { found: false, categories: result.categories, parkingAvailable: result.parkingAvailable, alternatives: result.alternatives, message: result.message },
        };
      }
      // Eine fachliche/technische Ablehnung ohne Kategorienliste (invalid_dates, occupancy_exceeded, tool_unavailable, …) - vorherige Zimmerkarten bleiben über `knownCategories` sichtbar, nur der Hinweistext wechselt.
      return { ...data, lastAvailability: { found: false, categories: [], parkingAvailable: null, alternatives: null, message: result.message } };
    }

    case "hotel_quote_stay": {
      const parsed = HotelQuoteStayResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      return {
        ...data,
        lastQuote: {
          ok: result.ok,
          error: result.error,
          quoteId: result.quoteId,
          category: result.category,
          positions: result.positions,
          totalEur: result.totalEur,
          previousTotalEur: result.previousTotalEur,
          differenceEur: result.differenceEur,
          version: result.version,
          expiresAt: result.expiresAt,
          alternatives: result.alternatives ?? null,
          message: result.message,
        },
      };
    }

    case "hotel_commit_booking": {
      const parsed = HotelCommitBookingResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      return { ...data, lastCommit: { ok: result.ok, message: result.message, alreadyCommitted: result.alreadyCommitted, booking: result.booking, alternatives: result.alternatives ?? null } };
    }

    case "hotel_cancel_booking": {
      const parsed = HotelCancelBookingResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, lastCancel: { ok: parsed.data.ok, message: parsed.data.message } };
    }

    case "hotel_create_guest_request": {
      const parsed = HotelCreateGuestRequestResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      return { ...data, lastGuestRequest: { ok: result.ok, message: result.message, request: result.request } };
    }

    default:
      return undefined;
  }
}

/**
 * `ScenarioDefinition.resultMapper` (Auftrag E8-08 §4): **gesichert** = Buchungen `confirmed`/
 * `checked_in` (mit Zeitraum, Kategorie, Gesamtpreis; ab Version 2 als "geändert" markiert) und
 * Gästewünsche `noted`; **offen** = ein noch nicht committetes Angebot ("Angebot, noch nicht
 * reserviert") und Gästewünsche `pending_review`; **fehlgeschlagen** = `WorkflowEvent`s `failed`.
 * `cancelled` erscheint als eigene Zeile ("storniert") unter "offen", nie unter "gesichert" (Briefing
 * §3.8/§4.4) - ein Angebot erscheint nie als Buchung, ein `pending_review` nie als bestätigt.
 */
export function hotelResultMapper(state: RealScenarioSessionState): ScenarioResultData {
  const data = asHotelData(state.scenarioData);
  const confirmed: ScenarioResultLine[] = [];
  const pending: ScenarioResultLine[] = [];
  const failed: ScenarioResultLine[] = [];
  const hotel = data.hotel;

  if (hotel) {
    for (const booking of hotel.bookings) {
      if (booking.status === "cancelled") {
        pending.push({ id: `booking-${booking.bookingId}`, label: tf("realScenario.hotel.result.bookingCancelled", { bookingId: booking.bookingId }) });
        continue;
      }
      const label = tf("realScenario.hotel.result.bookingConfirmed", {
        bookingId: booking.bookingId,
        category: t(HOTEL_CATEGORY_LABEL_KEYS[booking.category]),
        weekday: booking.weekdayLabelArrival,
        total: formatEur(booking.totalEur),
      });
      confirmed.push({ id: `booking-${booking.bookingId}`, label: booking.version > 1 ? `${label} ${t("realScenario.hotel.result.changedSuffix")}` : label });
    }

    if (hotel.activeQuote) {
      pending.push({ id: `quote-${hotel.activeQuote.quoteId}`, label: tf("realScenario.hotel.result.quoteOpen", { total: formatEur(hotel.activeQuote.totalEur) }) });
    }

    for (const request of hotel.guestRequests) {
      const typeLabel = t(HOTEL_GUEST_REQUEST_TYPE_LABEL_KEYS[request.type]);
      if (request.status === "noted") {
        confirmed.push({ id: `request-${request.requestId}`, label: tf("realScenario.hotel.result.requestNoted", { type: typeLabel }) });
      } else {
        pending.push({ id: `request-${request.requestId}`, label: tf("realScenario.hotel.result.requestPending", { type: typeLabel }) });
      }
    }
  }

  for (const event of state.events) {
    if (event.status === "failed") {
      failed.push({ id: event.eventId, label: t(HOTEL_STEP_LABEL_KEYS[event.stepId] ?? "shop.flow.step.unknown") });
    }
  }

  return { confirmed, pending, failed };
}

/** `ScenarioDefinition.outboxMapper` (Auftrag E8-08 §3, Briefing §0.3). */
export function hotelOutboxMapper(state: RealScenarioSessionState): OutboxCardData | null {
  const data = asHotelData(state.scenarioData);
  const entries = data.hotel?.outbox ?? [];
  if (entries.length === 0 || !state.role) return null;
  return {
    subject: t("realScenario.hotel.outbox.subject"),
    recipient: state.role.contact,
    body: entries.map((entry) => entry.detail).join("\n"),
  };
}

/**
 * `ScenarioDefinition.hasOpenBusiness` (Auftrag E8-10 §8, Befund K-05; Muster support/techsupport,
 * `../support/data.ts`/`../techsupport/data.ts`): ein offener Gästewunsch (`pending_review`) oder
 * ein noch nicht committetes Angebot hält die Sitzung im Nachgespräch offen. `getHotelSessionState`
 * liefert `activeQuote` ohnehin nur für noch nicht committete, nicht abgelaufene Angebote
 * (`consumedBookingId is null`) - eine bestätigte Buchung ohne offenen Wunsch löst deshalb nie
 * einen Hinweis aus.
 */
export function hotelHasOpenBusiness(state: RealScenarioSessionState): boolean {
  const data = asHotelData(state.scenarioData);
  const hotel = data.hotel;
  if (!hotel) return false;
  return hotel.guestRequests.some((request) => request.status === "pending_review") || hotel.activeQuote !== null;
}

/** `ScenarioDefinition.afterCallMessage` (Auftrag E8-10 §8, Befund K-05): Gästewunsch vor Angebot, wird nur aufgerufen, wenn `hotelHasOpenBusiness` bereits true war. */
export function hotelAfterCallMessage(state: RealScenarioSessionState): string {
  const data = asHotelData(state.scenarioData);
  const hasPendingRequest = data.hotel?.guestRequests.some((request) => request.status === "pending_review") ?? false;
  return t(hasPendingRequest ? "realScenario.hotel.afterCall.pendingRequest" : "realScenario.hotel.afterCall.activeQuote");
}
