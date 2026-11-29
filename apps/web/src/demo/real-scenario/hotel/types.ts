import type { HotelBookingView, HotelCategory, HotelCategoryOption, HotelGuestRequestView, HotelNearbyPeriod, HotelPosition, HotelRejection } from "@simeas/shared";
import type { HotelSessionState } from "../../session/types";

/** Ein Wissensfund von `hotel_search_knowledge` (Auftrag E8-08 §1) - dieselbe Form wie `KnowledgeSearchResult` bei Service/Technik. */
export interface HotelKnowledgeResultItem {
  documentId: string;
  version: string;
  title: string;
  excerpt: string;
}

/** Ausweichvorschläge einer abgelehnten Verfügbarkeits-/Angebotsanfrage (Briefing §3.3/§3.4, Auftrag E8-07 §7.3/§7.4). */
export interface HotelAlternatives {
  otherCategories: HotelCategoryOption[];
  nearbyPeriod: HotelNearbyPeriod | null;
}

/** Letzte Antwort von `hotel_find_availability` (Auftrag E8-08 §1) - ephemere Werkzeugkarte, nicht Teil von `state`; `parkingAvailable`/`categories` gelten nur für den zuletzt geprüften Zeitraum. */
export interface HotelLastAvailability {
  found: boolean;
  categories: HotelCategoryOption[];
  parkingAvailable: boolean | null;
  alternatives: HotelAlternatives | null;
  message: string;
}

/** Letzte Antwort von `hotel_quote_stay` (Auftrag E8-08 §1) - Positionen und ein Vorher/Nachher-Vergleich stehen nur hier, `state.activeQuote` trägt keine Positionsliste. */
export interface HotelLastQuote {
  ok: boolean;
  error?: HotelRejection | "tool_unavailable";
  quoteId?: string;
  category?: HotelCategory;
  positions?: HotelPosition[];
  totalEur?: number;
  previousTotalEur?: number;
  differenceEur?: number;
  version?: number;
  expiresAt?: string;
  alternatives?: HotelAlternatives | null;
  message: string;
}

export interface HotelActionResult {
  ok: boolean;
  message: string;
}

/** Letzte Antwort von `hotel_commit_booking` (Auftrag E8-08 §1) - `CommitResultCard`-Muster wie beim Service. */
export interface HotelLastCommit extends HotelActionResult {
  alreadyCommitted?: boolean;
  booking?: HotelBookingView;
  alternatives?: HotelAlternatives | null;
}

/** Letzte Antwort von `hotel_create_guest_request` (Auftrag E8-08 §1). */
export interface HotelLastGuestRequest extends HotelActionResult {
  request?: HotelGuestRequestView;
}

/** Über mehrere Prüfungen hinweg bekannte Katalogdaten je Kategorie (Auftrag E8-08 §2, wie `SupportScenarioData.knownAppointments`): `hotel_find_availability` prüft meist nur die angefragten Kategorien - Grundpreis/Belegungsgrenze/Zugänglichkeitshinweis einer zuvor bereits geprüften, aber diesmal nicht erneut angefragten Kategorie bleiben so für die Zimmerkarten sichtbar, statt bei jeder neuen Prüfung verloren zu gehen. Nie eine erfundene, ungeprüfte Kategorie - vor der ersten Prüfung bleibt eine Karte "noch nicht geprüft". */
export type HotelKnownCategories = Partial<Record<HotelCategory, HotelCategoryOption>>;

/**
 * `RealScenarioSessionState.scenarioData` für `hotel` (Auftrag E8-08 §1). `hotel` ist die
 * maßgebliche, über `GET .../hotel/state` geladene Quelle für "Zimmer"/"Aufenthalt" (Autorität
 * bleibt das Backend, Briefing §0.3) - die übrigen Felder sind ephemere Werkzeugantwort-Karten,
 * analog `TechScenarioData`/`SupportScenarioData`.
 */
export interface HotelScenarioData {
  hotel: HotelSessionState | null;
  knownCategories: HotelKnownCategories;
  knowledgeResult: HotelKnowledgeResultItem | null;
  lastAvailability: HotelLastAvailability | null;
  lastQuote: HotelLastQuote | null;
  lastCommit: HotelLastCommit | null;
  lastCancel: HotelActionResult | null;
  lastGuestRequest: HotelLastGuestRequest | null;
}

export const EMPTY_HOTEL_DATA: HotelScenarioData = {
  hotel: null,
  knownCategories: {},
  knowledgeResult: null,
  lastAvailability: null,
  lastQuote: null,
  lastCommit: null,
  lastCancel: null,
  lastGuestRequest: null,
};

/** `state.scenarioData` ist bewusst `unknown` im generischen Rahmen (Auftrag E8-08 §1) - dieser Cast lebt ausschließlich in den `hotel`-eigenen Dateien. */
export function asHotelData(data: unknown): HotelScenarioData {
  return (data as HotelScenarioData | null) ?? EMPTY_HOTEL_DATA;
}
