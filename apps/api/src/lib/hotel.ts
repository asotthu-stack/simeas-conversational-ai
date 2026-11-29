import { randomBytes } from "node:crypto";
import type {
  HotelBookingStatus,
  HotelBookingView,
  HotelCategory,
  HotelCategoryOption,
  HotelCustomerMood,
  HotelGuestRequestPriority,
  HotelGuestRequestType,
  HotelGuestRequestView,
  HotelNearbyPeriod,
  HotelPosition,
  Language,
} from "@simeas/shared";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { demoHotelBookings, demoHotelGuestRequests, demoHotelParkingBlocks, demoHotelQuotes, demoHotelRoomBlocks, demoHotelRooms, demoRoleInstances, demoRoles, sessions } from "../db/schema.js";
import { getSessionT0 } from "./calendar.js";
import { civilDateTimeToUtc, type CivilDate, formatCivilDate, nightsBetween, parseCivilDate, t0Offset } from "./demo-dates.js";
import { weekdayLabel } from "./i18n/dates.js";
import { roleSummaryText } from "./i18n/demo-content.js";
import {
  DEMO_CONFIRMATION_LABEL,
  HOTEL_ACCESSIBLE_NOTE,
  HOTEL_BREAKFAST_WORD,
  HOTEL_CATEGORY_LABEL,
  HOTEL_NIGHTS_WORD,
  HOTEL_PARKING_WORD,
  hotelOutboxBookingDetail,
  hotelOutboxGuestRequestDetail,
} from "./i18n/texts.js";
import { markSessionWriteAction } from "./roles.js";
import { HOTEL_CATEGORIES, HOTEL_CATEGORY_INFO, HOTEL_RULES } from "./scenario-rules.js";
import { withIdempotency } from "./shop.js";

/**
 * Geschäftslogik und Belegungsmodell der Hotelrezeption "Hotel Seebogen" (Auftrag E8-07 §1-§8,
 * Briefing §3). Baut auf den generischen E8-01-Bausteinen auf (`lib/roles.ts`), NICHT auf
 * `lib/calendar.ts` - dessen Slot-Modell (ein Team, ein Raster je Tag) passt nicht auf
 * "durchgehende Verfügbarkeit über mehrere Nächte hinweg für ein KONKRETES Zimmer" (Briefing
 * §3.4: "wechselnde freie Zimmer ergeben keine Buchbarkeit"); nur `getSessionT0` wird
 * wiederverwendet. Stattdessen ein eigenes, analoges Muster: geteilte, unveränderliche
 * Zimmer/Belegungs-Seeds (`demo_hotel_rooms`/`demo_hotel_room_blocks`/`demo_hotel_parking_blocks`,
 * wie `demo_calendar_resources`/`-blocks`) plus sitzungsisolierte Buchungen (`demo_hotel_bookings`,
 * wie `demo_appointments`) - eine Sitzung sieht nur ihre eigenen Buchungen als zusätzliche
 * Belegung, nie die einer fremden Sitzung (Briefing §4.3).
 */

// =================================================================================================
// Reine Funktionen (keine DB-Zugriffe) - Auftrag E8-07 §2
// =================================================================================================

export interface HotelBookingSeedData {
  bookingId: string;
  roomId: string;
  category: HotelCategory;
  arrivalDayOffset: number;
  departureDayOffset: number;
  adults: number;
  childrenAges: number[];
  breakfast: boolean;
  parking: boolean;
  status: HotelBookingStatus;
}

export interface HotelRoleSeedData {
  visibleIds?: string[];
  /** Bestehende Buchung dieser Rolle (Briefing §3.4) - fehlt bei Anna, die noch keine Buchung hat. */
  booking?: HotelBookingSeedData;
}

const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function randomRefSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += REF_ALPHABET[bytes[i] % REF_ALPHABET.length];
  }
  return out;
}

/**
 * Preisberechnung serverseitig (Auftrag E8-07 §2, Briefing §3.2/§3.7): Zimmer × Nächte,
 * Frühstück je Altersgruppe × Nächte (ab 12 Jahre voller Preis, 6-11 Jahre ermäßigt, unter 6
 * kostenfrei), Parkplatz × Nächte. Late Check-out ist NIE eine Position (Briefing §3.2: "nicht
 * berechnet oder als bestätigt behandelt").
 */
export function computeHotelPositions(
  input: { category: HotelCategory; nights: number; adults: number; childrenAges: number[]; breakfast: boolean; parking: boolean },
  lang: Language = "de",
): {
  positions: HotelPosition[];
  totalEur: number;
} {
  const info = HOTEL_CATEGORY_INFO[input.category];
  const categoryLabel = HOTEL_CATEGORY_LABEL[lang][input.category];
  const nightsWord = HOTEL_NIGHTS_WORD[lang];
  const positions: HotelPosition[] = [];

  positions.push({ label: `${categoryLabel}, ${input.nights} ${nightsWord} × ${info.priceEur} €`, totalEur: info.priceEur * input.nights });

  if (input.breakfast) {
    const perNight =
      input.adults * HOTEL_RULES.BREAKFAST_ADULT_EUR +
      input.childrenAges.reduce((sum, age) => sum + (age >= HOTEL_RULES.BREAKFAST_ADULT_MIN_AGE ? HOTEL_RULES.BREAKFAST_ADULT_EUR : age >= HOTEL_RULES.BREAKFAST_CHILD_MIN_AGE ? HOTEL_RULES.BREAKFAST_CHILD_EUR : 0), 0);
    positions.push({ label: `${HOTEL_BREAKFAST_WORD[lang]}, ${input.nights} ${nightsWord} × ${perNight} €`, totalEur: perNight * input.nights });
  }

  if (input.parking) {
    positions.push({ label: `${HOTEL_PARKING_WORD[lang]}, ${input.nights} ${nightsWord} × ${HOTEL_RULES.PARKING_EUR_PER_NIGHT} €`, totalEur: HOTEL_RULES.PARKING_EUR_PER_NIGHT * input.nights });
  }

  return { positions, totalEur: positions.reduce((sum, p) => sum + p.totalEur, 0) };
}

export type HotelDateValidationResult = { ok: true; arrivalDayOffset: number; departureDayOffset: number; nights: number } | { ok: false; error: "invalid_dates" | "too_many_nights" };

/** Anreise inklusive, Abreise exklusiv; Anreise muss ab T0 liegen; 1-7 Nächte (Briefing §3.2/§4.3). */
export function validateHotelStayDates(t0: CivilDate, arrivalDateStr: string, departureDateStr: string): HotelDateValidationResult {
  const arrivalDayOffset = nightsBetween(t0, parseCivilDate(arrivalDateStr));
  const departureDayOffset = nightsBetween(t0, parseCivilDate(departureDateStr));
  if (arrivalDayOffset < 0 || departureDayOffset <= arrivalDayOffset) {
    return { ok: false, error: "invalid_dates" };
  }
  const nights = departureDayOffset - arrivalDayOffset;
  if (nights > HOTEL_RULES.MAX_NIGHTS) {
    return { ok: false, error: "too_many_nights" };
  }
  return { ok: true, arrivalDayOffset, departureDayOffset, nights };
}

/**
 * Fristregel (Briefing §3.2): kostenfreie Stornierung/automatische Umbuchung nur bis 18:00 Uhr
 * (Europe/Budapest) am Vortag der Anreise der BESTEHENDEN Buchung (nicht des neu gewünschten
 * Zeitraums) - reine Funktion analog `civilDateTimeToUtc` aus `lib/demo-dates.ts`.
 */
export function isPastHotelChangeCutoff(t0: CivilDate, referenceArrivalDayOffset: number, now: Date): boolean {
  const cutoffDate = t0Offset(t0, referenceArrivalDayOffset - 1);
  const cutoff = civilDateTimeToUtc(cutoffDate, HOTEL_RULES.CHANGE_CUTOFF_HOUR, 0);
  return now.getTime() >= cutoff.getTime();
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function toCategoryOption(category: HotelCategory, available: boolean, recommended: boolean, lang: Language): HotelCategoryOption {
  const info = HOTEL_CATEGORY_INFO[category];
  return {
    category,
    available,
    priceEur: info.priceEur,
    maxOccupancy: info.maxOccupancy,
    accessibleNote: category === "superior_double" ? HOTEL_ACCESSIBLE_NOTE[lang] : null,
    recommended,
  };
}

/** Kategorien, deren Belegungsgrenze die Personenzahl zulässt und die zu einem optionalen Kategoriefilter passen (Briefing §3.5: "höchstens zwei ... alle prüfbaren Kategorien aber liefern"). */
function checkableCategories(totalPersons: number, categoryFilter?: HotelCategory): HotelCategory[] {
  return HOTEL_CATEGORIES.filter((cat) => (!categoryFilter || cat === categoryFilter) && totalPersons <= HOTEL_CATEGORY_INFO[cat].maxOccupancy);
}

// =================================================================================================
// Belegungsprüfung (DB-Zugriff, session-isoliert plus geteilte Seed-Belegung)
// =================================================================================================

async function findAvailableRoom(
  db: DbOrTx,
  params: { sessionId: string; category: HotelCategory; accessible: boolean; arrivalDayOffset: number; departureDayOffset: number; excludeBookingId?: string },
): Promise<string | null> {
  const roomConditions = params.accessible ? and(eq(demoHotelRooms.category, params.category), eq(demoHotelRooms.accessible, true)) : eq(demoHotelRooms.category, params.category);
  const rooms = await db.select({ roomId: demoHotelRooms.roomId }).from(demoHotelRooms).where(roomConditions).orderBy(asc(demoHotelRooms.roomId));
  if (rooms.length === 0) {
    return null;
  }
  const roomIds = rooms.map((r) => r.roomId);

  const blocks = await db
    .select({ roomId: demoHotelRoomBlocks.roomId })
    .from(demoHotelRoomBlocks)
    .where(and(inArray(demoHotelRoomBlocks.roomId, roomIds), gte(demoHotelRoomBlocks.dayOffset, params.arrivalDayOffset), lt(demoHotelRoomBlocks.dayOffset, params.departureDayOffset)));
  const blockedRoomIds = new Set(blocks.map((b) => b.roomId));

  const ownConditions = [eq(demoHotelBookings.sessionId, params.sessionId), inArray(demoHotelBookings.roomId, roomIds), inArray(demoHotelBookings.status, ["confirmed", "checked_in"])];
  if (params.excludeBookingId) {
    ownConditions.push(ne(demoHotelBookings.id, params.excludeBookingId));
  }
  const ownBookings = await db
    .select({ roomId: demoHotelBookings.roomId, arrivalDayOffset: demoHotelBookings.arrivalDayOffset, departureDayOffset: demoHotelBookings.departureDayOffset })
    .from(demoHotelBookings)
    .where(and(...ownConditions));

  for (const roomId of roomIds) {
    if (blockedRoomIds.has(roomId)) continue;
    const conflict = ownBookings.some((b) => b.roomId === roomId && overlaps(params.arrivalDayOffset, params.departureDayOffset, b.arrivalDayOffset, b.departureDayOffset));
    if (!conflict) return roomId;
  }
  return null;
}

async function isParkingAvailable(db: DbOrTx, params: { sessionId: string; arrivalDayOffset: number; departureDayOffset: number; excludeBookingId?: string }): Promise<boolean> {
  const blocks = await db
    .select()
    .from(demoHotelParkingBlocks)
    .where(and(gte(demoHotelParkingBlocks.dayOffset, params.arrivalDayOffset), lt(demoHotelParkingBlocks.dayOffset, params.departureDayOffset)));
  const blockMap = new Map(blocks.map((b) => [b.dayOffset, b.occupiedCount]));

  const ownConditions = [eq(demoHotelBookings.sessionId, params.sessionId), eq(demoHotelBookings.parking, true), inArray(demoHotelBookings.status, ["confirmed", "checked_in"])];
  if (params.excludeBookingId) {
    ownConditions.push(ne(demoHotelBookings.id, params.excludeBookingId));
  }
  const ownParkingBookings = await db
    .select({ arrivalDayOffset: demoHotelBookings.arrivalDayOffset, departureDayOffset: demoHotelBookings.departureDayOffset })
    .from(demoHotelBookings)
    .where(and(...ownConditions));

  for (let day = params.arrivalDayOffset; day < params.departureDayOffset; day++) {
    const baseline = blockMap.get(day) ?? 0;
    const own = ownParkingBookings.filter((b) => day >= b.arrivalDayOffset && day < b.departureDayOffset).length;
    if (baseline + own >= HOTEL_RULES.PARKING_TOTAL_SPOTS) return false;
  }
  return true;
}

export interface HotelAlternatives {
  otherCategories: HotelCategoryOption[];
  nearbyPeriod: HotelNearbyPeriod | null;
}

const NEARBY_PERIOD_SEARCH_DAYS = 21;

/**
 * Alternativen bei fehlender Verfügbarkeit (Auftrag E8-07 §3, Briefing §3.6): (a) andere
 * Kategorie im selben Zeitraum, (b) derselbe Wunsch in einem nahen Zeitraum - Tag für Tag bis zu
 * 21 Tage später, gleiche Nächtezahl, erste freie Kombination gewinnt.
 */
async function buildAlternatives(
  db: DbOrTx,
  params: { sessionId: string; category: HotelCategory; accessible: boolean; arrivalDayOffset: number; departureDayOffset: number; totalPersons: number; t0: CivilDate },
  lang: Language,
): Promise<HotelAlternatives> {
  const otherCandidates = HOTEL_CATEGORIES.filter((cat) => cat !== params.category && params.totalPersons <= HOTEL_CATEGORY_INFO[cat].maxOccupancy);
  const otherCategories: HotelCategoryOption[] = [];
  for (const cat of otherCandidates) {
    const roomId = await findAvailableRoom(db, { sessionId: params.sessionId, category: cat, accessible: params.accessible, arrivalDayOffset: params.arrivalDayOffset, departureDayOffset: params.departureDayOffset });
    if (roomId) otherCategories.push(toCategoryOption(cat, true, false, lang));
  }

  let nearbyPeriod: HotelNearbyPeriod | null = null;
  for (let shift = 1; shift <= NEARBY_PERIOD_SEARCH_DAYS; shift++) {
    const newArrival = params.arrivalDayOffset + shift;
    const newDeparture = params.departureDayOffset + shift;
    const roomId = await findAvailableRoom(db, { sessionId: params.sessionId, category: params.category, accessible: params.accessible, arrivalDayOffset: newArrival, departureDayOffset: newDeparture });
    if (roomId) {
      const arrivalDate = t0Offset(params.t0, newArrival);
      const departureDate = t0Offset(params.t0, newDeparture);
      nearbyPeriod = {
        arrivalDate: formatCivilDate(arrivalDate),
        departureDate: formatCivilDate(departureDate),
        weekdayLabelArrival: weekdayLabel(arrivalDate, lang),
        weekdayLabelDeparture: weekdayLabel(departureDate, lang),
        availableCategories: [params.category],
      };
      break;
    }
  }

  return { otherCategories, nearbyPeriod };
}

// =================================================================================================
// Ansichten (DB -> öffentlicher Vertrag)
// =================================================================================================

function toBookingView(row: typeof demoHotelBookings.$inferSelect, t0: CivilDate, lang: Language): HotelBookingView {
  const arrivalDate = t0Offset(t0, row.arrivalDayOffset);
  const departureDate = t0Offset(t0, row.departureDayOffset);
  return {
    bookingId: row.id,
    status: row.status as HotelBookingStatus,
    version: row.version,
    category: row.category as HotelCategory,
    arrivalDate: formatCivilDate(arrivalDate),
    departureDate: formatCivilDate(departureDate),
    weekdayLabelArrival: weekdayLabel(arrivalDate, lang),
    weekdayLabelDeparture: weekdayLabel(departureDate, lang),
    nights: row.departureDayOffset - row.arrivalDayOffset,
    adults: row.adults,
    childrenAges: row.childrenAges,
    breakfast: row.breakfast,
    parking: row.parking,
    positions: row.positions,
    totalEur: row.totalEur,
    arrivalNote: row.arrivalNote,
  };
}

function toGuestRequestView(row: typeof demoHotelGuestRequests.$inferSelect): HotelGuestRequestView {
  return {
    requestId: row.id,
    bookingId: row.bookingId,
    type: row.type as HotelGuestRequestType,
    status: row.status as "noted" | "pending_review",
    description: row.description,
    priority: row.priority as HotelGuestRequestPriority,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Serverseitige, deterministische Prioritätsregel (Auftrag E8-12 §6, B-07): `high`, wenn
 * `customerMood:"sehr_veraergert"` ODER bereits ein weiterer Gästewunsch derselben Sitzung
 * existiert (z. B. eine wiederholte Rezeptionsanfrage) - ohne `customerMood`-Angabe bleibt
 * `priority:"normal"`, sofern auch kein wiederholter Wunsch vorliegt (abwärtskompatibel).
 */
async function deriveGuestRequestPriority(tx: DbOrTx, sessionId: string, customerMood: HotelCustomerMood | undefined): Promise<HotelGuestRequestPriority> {
  if (customerMood === "sehr_veraergert") {
    return "high";
  }
  const [existing] = await tx.select({ id: demoHotelGuestRequests.id }).from(demoHotelGuestRequests).where(eq(demoHotelGuestRequests.sessionId, sessionId)).limit(1);
  return existing ? "high" : "normal";
}

async function getBookingRow(db: DbOrTx, sessionId: string, bookingId: string): Promise<typeof demoHotelBookings.$inferSelect | undefined> {
  const [row] = await db
    .select()
    .from(demoHotelBookings)
    .where(and(eq(demoHotelBookings.sessionId, sessionId), eq(demoHotelBookings.id, bookingId)))
    .limit(1);
  return row;
}

// =================================================================================================
// Bereinigung (Auftrag E8-07 §"Sitzungsisolation", analog `lib/roles.ts` demo_role_instances)
// =================================================================================================

const HOTEL_DATA_RETENTION_MS = 24 * 60 * 60 * 1000;

async function computeHotelDeleteAfter(db: DbOrTx, sessionId: string): Promise<Date> {
  const [row] = await db.select({ reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const budgetEnd = row?.reservedUntil ?? new Date(Date.now() + HOTEL_DATA_RETENTION_MS);
  return new Date(budgetEnd.getTime() + HOTEL_DATA_RETENTION_MS);
}

/** Verkürzt `deleteAfter` auf Sitzungsende + 24h (Auftrag E8-07, analog `lib/roles.ts` `tightenRoleInstanceRetention`), aufgerufen an denselben Stellen. */
export async function tightenHotelDataRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + HOTEL_DATA_RETENTION_MS);
  await db.update(demoHotelBookings).set({ deleteAfter }).where(and(eq(demoHotelBookings.sessionId, sessionId), gt(demoHotelBookings.deleteAfter, deleteAfter)));
  await db.update(demoHotelQuotes).set({ deleteAfter }).where(and(eq(demoHotelQuotes.sessionId, sessionId), gt(demoHotelQuotes.deleteAfter, deleteAfter)));
  await db.update(demoHotelGuestRequests).set({ deleteAfter }).where(and(eq(demoHotelGuestRequests.sessionId, sessionId), gt(demoHotelGuestRequests.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-07, analog `lib/roles.ts` `expireRoleInstances`): löscht abgelaufene Buchungen/Angebote/Gästewünsche. */
export async function expireHotelData(db: Db): Promise<number> {
  const now = new Date();
  const bookings = await db.delete(demoHotelBookings).where(lte(demoHotelBookings.deleteAfter, now)).returning({ id: demoHotelBookings.id });
  const quotes = await db.delete(demoHotelQuotes).where(lte(demoHotelQuotes.deleteAfter, now)).returning({ id: demoHotelQuotes.id });
  const requests = await db.delete(demoHotelGuestRequests).where(lte(demoHotelGuestRequests.deleteAfter, now)).returning({ id: demoHotelGuestRequests.id });
  return bookings.length + quotes.length + requests.length;
}

/**
 * Sofortige Löschung bei Einwilligungswiderruf/manuellem Admin-Löschauftrag (Auftrag E8-10 §2,
 * Befund A-02: vor diesem Auftrag löschte `purgeSessionData` die Hotel-Fachdaten der Sitzung
 * NICHT sofort mit, nur der 24h-Fristenlauf oben griff irgendwann) - aufgerufen aus
 * `lib/retention.ts` `purgeSessionData`, unabhängig von `deleteAfter`.
 */
export async function purgeHotelDataForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const bookings = await db.delete(demoHotelBookings).where(eq(demoHotelBookings.sessionId, sessionId)).returning({ id: demoHotelBookings.id });
  const quotes = await db.delete(demoHotelQuotes).where(eq(demoHotelQuotes.sessionId, sessionId)).returning({ id: demoHotelQuotes.id });
  const requests = await db.delete(demoHotelGuestRequests).where(eq(demoHotelGuestRequests.sessionId, sessionId)).returning({ id: demoHotelGuestRequests.id });
  return bookings.length + quotes.length + requests.length;
}

// =================================================================================================
// Seed-Materialisierung (Auftrag E8-07 §1, analog `lib/service.ts` ensureServiceOrdersMaterialized)
// =================================================================================================

/**
 * Materialisiert die bestehende Buchung einer Rolle für diese Sitzung (Auftrag E8-07 §1), lazy
 * beim ersten Werkzeugaufruf. Idempotent über `onConflictDoNothing` auf `(session_id, id)` -
 * Annas Rolle hat keine `booking`, bleibt also ein No-op.
 */
export async function ensureHotelBookingsMaterialized(db: Db, sessionId: string, roleId: string, lang: Language = "de"): Promise<void> {
  const [instance] = await db
    .select({ data: demoRoleInstances.data })
    .from(demoRoleInstances)
    .where(and(eq(demoRoleInstances.sessionId, sessionId), eq(demoRoleInstances.roleId, roleId)))
    .limit(1);
  const seed = instance?.data as HotelRoleSeedData | undefined;
  if (!seed?.booking) {
    return;
  }
  const b = seed.booking;
  const { positions, totalEur } = computeHotelPositions(
    {
      category: b.category,
      nights: b.departureDayOffset - b.arrivalDayOffset,
      adults: b.adults,
      childrenAges: b.childrenAges,
      breakfast: b.breakfast,
      parking: b.parking,
    },
    lang,
  );
  const deleteAfter = await computeHotelDeleteAfter(db, sessionId);
  await db
    .insert(demoHotelBookings)
    .values({
      sessionId,
      id: b.bookingId,
      status: b.status,
      version: 1,
      roomId: b.roomId,
      category: b.category,
      arrivalDayOffset: b.arrivalDayOffset,
      departureDayOffset: b.departureDayOffset,
      adults: b.adults,
      childrenAges: b.childrenAges,
      breakfast: b.breakfast,
      parking: b.parking,
      positions,
      totalEur,
      arrivalNote: null,
      deleteAfter,
    })
    .onConflictDoNothing({ target: [demoHotelBookings.sessionId, demoHotelBookings.id] });
}

// =================================================================================================
// hotel_get_context
// =================================================================================================

export type HotelContextResult =
  | { found: true; role: { id: string; displayName: string; summary: string }; bookings: HotelBookingView[]; guestRequests: HotelGuestRequestView[]; t0Date: string | null }
  | { found: false; error: "no_role_selected" };

export async function getHotelContext(db: Db, sessionId: string, lang: Language = "de"): Promise<HotelContextResult> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId) {
    return { found: false, error: "no_role_selected" };
  }
  await ensureHotelBookingsMaterialized(db, sessionId, session.selectedRoleId, lang);

  const [role] = await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
  if (!role) {
    return { found: false, error: "no_role_selected" };
  }
  const t0 = await getSessionT0(db, sessionId);
  const bookingRows = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, sessionId)).orderBy(asc(demoHotelBookings.createdAt));
  const guestRequestRows = await db.select().from(demoHotelGuestRequests).where(eq(demoHotelGuestRequests.sessionId, sessionId)).orderBy(asc(demoHotelGuestRequests.createdAt));

  return {
    found: true,
    role: { id: role.id, displayName: role.displayName, summary: roleSummaryText(role.id, role.summary, lang) },
    bookings: bookingRows.map((row) => toBookingView(row, t0, lang)),
    guestRequests: guestRequestRows.map(toGuestRequestView),
    t0Date: session.t0Date,
  };
}

// =================================================================================================
// hotel_find_availability
// =================================================================================================

export type FindHotelAvailabilityResult =
  | { found: true; categories: HotelCategoryOption[]; parkingAvailable: boolean | null }
  | { found: false; reason: "no_availability"; categories: HotelCategoryOption[]; parkingAvailable: boolean | null; alternatives: HotelAlternatives }
  | { found: false; error: "invalid_dates" | "too_many_nights" | "too_many_persons" | "occupancy_exceeded" };

export async function findHotelAvailability(
  db: Db,
  input: { sessionId: string; arrivalDate: string; departureDate: string; adults: number; childrenAges?: number[]; accessible?: boolean; parking?: boolean; category?: HotelCategory },
  lang: Language = "de",
): Promise<FindHotelAvailabilityResult> {
  const t0 = await getSessionT0(db, input.sessionId);
  const childrenAges = input.childrenAges ?? [];
  const totalPersons = input.adults + childrenAges.length;

  const dateResult = validateHotelStayDates(t0, input.arrivalDate, input.departureDate);
  if (!dateResult.ok) {
    return { found: false, error: dateResult.error };
  }
  if (totalPersons > HOTEL_RULES.MAX_PERSONS) {
    return { found: false, error: "too_many_persons" };
  }
  if (input.category && totalPersons > HOTEL_CATEGORY_INFO[input.category].maxOccupancy) {
    return { found: false, error: "occupancy_exceeded" };
  }

  const accessible = input.accessible ?? false;
  const categories = checkableCategories(totalPersons, input.category);
  const options: HotelCategoryOption[] = [];
  for (const cat of categories) {
    const roomId = await findAvailableRoom(db, { sessionId: input.sessionId, category: cat, accessible, arrivalDayOffset: dateResult.arrivalDayOffset, departureDayOffset: dateResult.departureDayOffset });
    options.push(toCategoryOption(cat, Boolean(roomId), false, lang));
  }
  const availableSorted = [...options].filter((o) => o.available).sort((a, b) => a.priceEur - b.priceEur);
  for (const opt of availableSorted.slice(0, 2)) {
    const index = options.findIndex((o) => o.category === opt.category);
    options[index] = { ...options[index], recommended: true };
  }

  let parkingAvailable: boolean | null = null;
  if (input.parking) {
    parkingAvailable = await isParkingAvailable(db, { sessionId: input.sessionId, arrivalDayOffset: dateResult.arrivalDayOffset, departureDayOffset: dateResult.departureDayOffset });
  }

  if (options.some((o) => o.available)) {
    return { found: true, categories: options, parkingAvailable };
  }

  const referenceCategory = input.category ?? "comfort_double";
  const alternatives = await buildAlternatives(
    db,
    {
      sessionId: input.sessionId,
      category: referenceCategory,
      accessible,
      arrivalDayOffset: dateResult.arrivalDayOffset,
      departureDayOffset: dateResult.departureDayOffset,
      totalPersons,
      t0,
    },
    lang,
  );
  return { found: false, reason: "no_availability", categories: options, parkingAvailable, alternatives };
}

// =================================================================================================
// hotel_quote_stay
// =================================================================================================

export type QuoteHotelStayResult =
  | { ok: true; quoteId: string; category: HotelCategory; positions: HotelPosition[]; totalEur: number; previousTotalEur?: number; differenceEur?: number; version: number; expiresAt: string }
  | { ok: false; error: "invalid_dates" | "too_many_nights" | "too_many_persons" | "occupancy_exceeded" }
  | { ok: false; error: "unknown_booking" }
  | { ok: false; error: "stale_version" | "too_late_to_change" | "booking_checked_in" }
  | { ok: false; error: "no_availability"; alternatives: HotelAlternatives }
  | { ok: false; error: "parking_unavailable" };

export async function quoteHotelStay(
  db: Db,
  input: {
    sessionId: string;
    category: HotelCategory;
    arrivalDate: string;
    departureDate: string;
    adults: number;
    childrenAges?: number[];
    breakfast: boolean;
    parking: boolean;
    accessible?: boolean;
    bookingId?: string;
    expectedVersion?: number;
    /** Nur für Tests: fester Zeitpunkt für die 18:00-Fristprüfung (Standard: echte Uhrzeit), analog `lib/calendar.ts`/`lib/service.ts`. */
    now?: Date;
  },
  lang: Language = "de",
): Promise<QuoteHotelStayResult> {
  const t0 = await getSessionT0(db, input.sessionId);
  const childrenAges = input.childrenAges ?? [];
  const totalPersons = input.adults + childrenAges.length;
  const accessible = input.accessible ?? false;

  const dateResult = validateHotelStayDates(t0, input.arrivalDate, input.departureDate);
  if (!dateResult.ok) {
    return { ok: false, error: dateResult.error };
  }
  if (totalPersons > HOTEL_RULES.MAX_PERSONS) {
    return { ok: false, error: "too_many_persons" };
  }
  if (totalPersons > HOTEL_CATEGORY_INFO[input.category].maxOccupancy) {
    return { ok: false, error: "occupancy_exceeded" };
  }

  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
  const roleId = session?.selectedRoleId ?? null;

  let existingBooking: typeof demoHotelBookings.$inferSelect | undefined;
  if (input.bookingId) {
    existingBooking = await getBookingRow(db, input.sessionId, input.bookingId);
    if (!existingBooking) {
      return { ok: false, error: "unknown_booking" };
    }
    if (existingBooking.status === "checked_in") {
      return { ok: false, error: "booking_checked_in" };
    }
    if (input.expectedVersion !== undefined && existingBooking.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }
    if (isPastHotelChangeCutoff(t0, existingBooking.arrivalDayOffset, input.now ?? new Date())) {
      return { ok: false, error: "too_late_to_change" };
    }
  }

  const excludeBookingId = input.bookingId;
  const roomId = await findAvailableRoom(db, {
    sessionId: input.sessionId,
    category: input.category,
    accessible,
    arrivalDayOffset: dateResult.arrivalDayOffset,
    departureDayOffset: dateResult.departureDayOffset,
    excludeBookingId,
  });
  if (!roomId) {
    const alternatives = await buildAlternatives(
      db,
      {
        sessionId: input.sessionId,
        category: input.category,
        accessible,
        arrivalDayOffset: dateResult.arrivalDayOffset,
        departureDayOffset: dateResult.departureDayOffset,
        totalPersons,
        t0,
      },
      lang,
    );
    return { ok: false, error: "no_availability", alternatives };
  }
  if (input.parking) {
    const parkingOk = await isParkingAvailable(db, { sessionId: input.sessionId, arrivalDayOffset: dateResult.arrivalDayOffset, departureDayOffset: dateResult.departureDayOffset, excludeBookingId });
    if (!parkingOk) {
      return { ok: false, error: "parking_unavailable" };
    }
  }

  const { positions, totalEur } = computeHotelPositions({ category: input.category, nights: dateResult.nights, adults: input.adults, childrenAges, breakfast: input.breakfast, parking: input.parking }, lang);
  const version = existingBooking ? existingBooking.version + 1 : 1;
  const quoteId = `HT-Q${randomRefSuffix(6)}`;
  const expiresAt = new Date(Date.now() + HOTEL_RULES.QUOTE_TTL_MINUTES * 60_000);
  const deleteAfter = await computeHotelDeleteAfter(db, input.sessionId);

  await db.insert(demoHotelQuotes).values({
    id: quoteId,
    sessionId: input.sessionId,
    roleId,
    category: input.category,
    arrivalDayOffset: dateResult.arrivalDayOffset,
    departureDayOffset: dateResult.departureDayOffset,
    adults: input.adults,
    childrenAges,
    breakfast: input.breakfast,
    parking: input.parking,
    accessible,
    bookingId: input.bookingId ?? null,
    expectedVersion: input.expectedVersion ?? null,
    positions,
    totalEur,
    previousTotalEur: existingBooking ? existingBooking.totalEur : null,
    expiresAt,
    deleteAfter,
  });

  return {
    ok: true,
    quoteId,
    category: input.category,
    positions,
    totalEur,
    previousTotalEur: existingBooking ? existingBooking.totalEur : undefined,
    differenceEur: existingBooking ? totalEur - existingBooking.totalEur : undefined,
    version,
    expiresAt: expiresAt.toISOString(),
  };
}

// =================================================================================================
// hotel_commit_booking
// =================================================================================================

export type CommitHotelBookingResult =
  | { ok: true; alreadyCommitted: boolean; booking: HotelBookingView }
  | { ok: false; error: "quote_not_found" | "quote_mismatch" | "quote_expired" | "not_confirmed" }
  | { ok: false; error: "unknown_booking" | "stale_version" | "too_late_to_change" | "booking_checked_in" }
  | { ok: false; error: "no_availability"; alternatives: HotelAlternatives }
  | { ok: false; error: "parking_unavailable" };

export async function commitHotelBooking(
  db: Db,
  input: { operationId: string; sessionId: string; quoteId: string; action: "create" | "modify"; consent: boolean; bookingId?: string; expectedVersion?: number },
  lang: Language = "de",
): Promise<CommitHotelBookingResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "hotel_booking_commit", async (tx) => {
    await tx.execute(sql`select id from ${demoHotelQuotes} where id = ${input.quoteId} for update`);
    const [quote] = await tx.select().from(demoHotelQuotes).where(eq(demoHotelQuotes.id, input.quoteId)).limit(1);
    if (!quote) {
      return { ok: false, error: "quote_not_found" };
    }
    if (quote.sessionId !== input.sessionId) {
      return { ok: false, error: "quote_mismatch" };
    }
    const [session] = await tx.select({ selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, input.sessionId)).limit(1);
    if (quote.roleId && session?.selectedRoleId !== quote.roleId) {
      return { ok: false, error: "quote_mismatch" };
    }

    const t0 = await getSessionT0(tx, input.sessionId);
    if (quote.consumedBookingId) {
      const existing = await getBookingRow(tx, input.sessionId, quote.consumedBookingId);
      if (existing) {
        return { ok: true, alreadyCommitted: true, booking: toBookingView(existing, t0, lang) };
      }
    }

    if (input.action === "modify") {
      if (quote.bookingId !== input.bookingId || quote.expectedVersion !== input.expectedVersion) {
        return { ok: false, error: "quote_mismatch" };
      }
    } else if (quote.bookingId) {
      return { ok: false, error: "quote_mismatch" };
    }

    if (quote.expiresAt.getTime() < Date.now()) {
      return { ok: false, error: "quote_expired" };
    }
    if (!input.consent) {
      return { ok: false, error: "not_confirmed" };
    }

    let existingBooking: typeof demoHotelBookings.$inferSelect | undefined;
    if (input.action === "modify") {
      await tx.execute(sql`select id from ${demoHotelBookings} where ${demoHotelBookings.sessionId} = ${input.sessionId} and ${demoHotelBookings.id} = ${input.bookingId} for update`);
      existingBooking = await getBookingRow(tx, input.sessionId, input.bookingId!);
      if (!existingBooking) {
        return { ok: false, error: "unknown_booking" };
      }
      if (existingBooking.status === "checked_in") {
        return { ok: false, error: "booking_checked_in" };
      }
      if (existingBooking.version !== input.expectedVersion) {
        return { ok: false, error: "stale_version" };
      }
      if (isPastHotelChangeCutoff(t0, existingBooking.arrivalDayOffset, new Date())) {
        return { ok: false, error: "too_late_to_change" };
      }
    }

    const excludeBookingId = input.action === "modify" ? input.bookingId : undefined;
    const roomId = await findAvailableRoom(tx, {
      sessionId: input.sessionId,
      category: quote.category as HotelCategory,
      accessible: quote.accessible,
      arrivalDayOffset: quote.arrivalDayOffset,
      departureDayOffset: quote.departureDayOffset,
      excludeBookingId,
    });
    if (!roomId) {
      const alternatives = await buildAlternatives(
        tx,
        {
          sessionId: input.sessionId,
          category: quote.category as HotelCategory,
          accessible: quote.accessible,
          arrivalDayOffset: quote.arrivalDayOffset,
          departureDayOffset: quote.departureDayOffset,
          totalPersons: quote.adults + quote.childrenAges.length,
          t0,
        },
        lang,
      );
      return { ok: false, error: "no_availability", alternatives };
    }
    if (quote.parking) {
      const parkingOk = await isParkingAvailable(tx, { sessionId: input.sessionId, arrivalDayOffset: quote.arrivalDayOffset, departureDayOffset: quote.departureDayOffset, excludeBookingId });
      if (!parkingOk) {
        return { ok: false, error: "parking_unavailable" };
      }
    }

    const deleteAfter = await computeHotelDeleteAfter(tx, input.sessionId);
    let bookingId: string;
    if (input.action === "create") {
      bookingId = `HT-B${randomRefSuffix(6)}`;
      await tx.insert(demoHotelBookings).values({
        sessionId: input.sessionId,
        id: bookingId,
        status: "confirmed",
        version: 1,
        roomId,
        category: quote.category,
        arrivalDayOffset: quote.arrivalDayOffset,
        departureDayOffset: quote.departureDayOffset,
        adults: quote.adults,
        childrenAges: quote.childrenAges,
        breakfast: quote.breakfast,
        parking: quote.parking,
        positions: quote.positions,
        totalEur: quote.totalEur,
        arrivalNote: null,
        deleteAfter,
      });
    } else {
      bookingId = input.bookingId!;
      await tx
        .update(demoHotelBookings)
        .set({
          roomId,
          category: quote.category,
          arrivalDayOffset: quote.arrivalDayOffset,
          departureDayOffset: quote.departureDayOffset,
          adults: quote.adults,
          childrenAges: quote.childrenAges,
          breakfast: quote.breakfast,
          parking: quote.parking,
          positions: quote.positions,
          totalEur: quote.totalEur,
          version: existingBooking!.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(demoHotelBookings.sessionId, input.sessionId), eq(demoHotelBookings.id, bookingId)));
    }
    await tx.update(demoHotelQuotes).set({ consumedBookingId: bookingId, consumedAt: new Date() }).where(eq(demoHotelQuotes.id, quote.id));
    await markSessionWriteAction(tx, input.sessionId);

    const row = await getBookingRow(tx, input.sessionId, bookingId);
    return { ok: true, alreadyCommitted: false, booking: toBookingView(row!, t0, lang) };
  });
}

// =================================================================================================
// hotel_cancel_booking
// =================================================================================================

export type CancelHotelBookingResult = { ok: true; booking: HotelBookingView } | { ok: false; error: "unknown_booking" | "stale_version" | "too_late_to_cancel" | "booking_checked_in" };

export async function cancelHotelBooking(
  db: Db,
  input: { operationId: string; sessionId: string; bookingId: string; expectedVersion: number; now?: Date },
  lang: Language = "de",
): Promise<CancelHotelBookingResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "hotel_booking_cancel", async (tx) => {
    await tx.execute(sql`select id from ${demoHotelBookings} where ${demoHotelBookings.sessionId} = ${input.sessionId} and ${demoHotelBookings.id} = ${input.bookingId} for update`);
    const existing = await getBookingRow(tx, input.sessionId, input.bookingId);
    if (!existing) {
      return { ok: false, error: "unknown_booking" };
    }
    if (existing.status === "checked_in") {
      return { ok: false, error: "booking_checked_in" };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, error: "stale_version" };
    }
    const t0 = await getSessionT0(tx, input.sessionId);
    const now = input.now ?? new Date();
    if (existing.status !== "cancelled" && isPastHotelChangeCutoff(t0, existing.arrivalDayOffset, now)) {
      return { ok: false, error: "too_late_to_cancel" };
    }
    const [updated] = await tx
      .update(demoHotelBookings)
      .set({ status: "cancelled", version: existing.version + 1, updatedAt: now })
      .where(and(eq(demoHotelBookings.sessionId, input.sessionId), eq(demoHotelBookings.id, input.bookingId)))
      .returning();
    await markSessionWriteAction(tx, input.sessionId);
    return { ok: true, booking: toBookingView(updated, t0, lang) };
  });
}

// =================================================================================================
// hotel_create_guest_request
// =================================================================================================

export type CreateHotelGuestRequestResult = { ok: true; request: HotelGuestRequestView } | { ok: false; error: "unknown_booking" };

export async function createHotelGuestRequest(
  db: Db,
  input: { operationId: string; sessionId: string; bookingId: string; type: HotelGuestRequestType; description: string; customerMood?: HotelCustomerMood },
): Promise<CreateHotelGuestRequestResult> {
  return withIdempotency(db, input.operationId, input.sessionId, "hotel_guest_request", async (tx) => {
    const booking = await getBookingRow(tx, input.sessionId, input.bookingId);
    if (!booking) {
      return { ok: false, error: "unknown_booking" };
    }
    const status = input.type === "late_arrival" ? "noted" : "pending_review";
    const priority = await deriveGuestRequestPriority(tx, input.sessionId, input.customerMood);
    const id = `HT-R${randomRefSuffix(6)}`;
    const deleteAfter = await computeHotelDeleteAfter(tx, input.sessionId);
    await tx.insert(demoHotelGuestRequests).values({ id, sessionId: input.sessionId, bookingId: input.bookingId, type: input.type, status, description: input.description, priority, deleteAfter });
    if (input.type === "late_arrival") {
      await tx.update(demoHotelBookings).set({ arrivalNote: input.description, updatedAt: new Date() }).where(and(eq(demoHotelBookings.sessionId, input.sessionId), eq(demoHotelBookings.id, input.bookingId)));
    }
    await markSessionWriteAction(tx, input.sessionId);
    const [row] = await tx.select().from(demoHotelGuestRequests).where(eq(demoHotelGuestRequests.id, id)).limit(1);
    return { ok: true, request: toGuestRequestView(row!) };
  });
}

// =================================================================================================
// GET /api/session/:id/hotel/state
// =================================================================================================

export interface HotelOccupancyNight {
  date: string;
  weekdayLabel: string;
  categories: Record<HotelCategory, { free: number; total: number }>;
  parking: { free: number; total: number };
}

const STATE_OCCUPANCY_WINDOW_DAYS = 21;

async function computeOccupancyWindow(db: Db, sessionId: string, t0: CivilDate, lang: Language): Promise<HotelOccupancyNight[]> {
  const rooms = await db.select().from(demoHotelRooms);
  const roomsByCategory = new Map<HotelCategory, string[]>();
  for (const cat of HOTEL_CATEGORIES) roomsByCategory.set(cat, []);
  for (const room of rooms) roomsByCategory.get(room.category as HotelCategory)?.push(room.roomId);

  const blocks = await db.select().from(demoHotelRoomBlocks).where(and(gte(demoHotelRoomBlocks.dayOffset, 0), lte(demoHotelRoomBlocks.dayOffset, STATE_OCCUPANCY_WINDOW_DAYS)));
  const blockSet = new Map<string, Set<number>>();
  for (const block of blocks) {
    if (!blockSet.has(block.roomId)) blockSet.set(block.roomId, new Set());
    blockSet.get(block.roomId)!.add(block.dayOffset);
  }

  const ownBookings = await db
    .select()
    .from(demoHotelBookings)
    .where(and(eq(demoHotelBookings.sessionId, sessionId), inArray(demoHotelBookings.status, ["confirmed", "checked_in"])));

  const parkingBlocks = await db.select().from(demoHotelParkingBlocks).where(and(gte(demoHotelParkingBlocks.dayOffset, 0), lte(demoHotelParkingBlocks.dayOffset, STATE_OCCUPANCY_WINDOW_DAYS)));
  const parkingBlockMap = new Map(parkingBlocks.map((b) => [b.dayOffset, b.occupiedCount]));
  const ownParkingBookings = ownBookings.filter((b) => b.parking);

  const nights: HotelOccupancyNight[] = [];
  for (let day = 0; day <= STATE_OCCUPANCY_WINDOW_DAYS; day++) {
    const date = t0Offset(t0, day);
    const categories = {} as Record<HotelCategory, { free: number; total: number }>;
    for (const cat of HOTEL_CATEGORIES) {
      const total = HOTEL_CATEGORY_INFO[cat].roomCount;
      let occupied = 0;
      for (const roomId of roomsByCategory.get(cat) ?? []) {
        const blockedThisNight = blockSet.get(roomId)?.has(day) ?? false;
        const ownBooked = ownBookings.some((b) => b.roomId === roomId && day >= b.arrivalDayOffset && day < b.departureDayOffset);
        if (blockedThisNight || ownBooked) occupied++;
      }
      categories[cat] = { free: total - occupied, total };
    }
    const parkingBaseline = parkingBlockMap.get(day) ?? 0;
    const parkingOwn = ownParkingBookings.filter((b) => day >= b.arrivalDayOffset && day < b.departureDayOffset).length;
    nights.push({
      date: formatCivilDate(date),
      weekdayLabel: weekdayLabel(date, lang),
      categories,
      parking: { free: Math.max(0, HOTEL_RULES.PARKING_TOTAL_SPOTS - (parkingBaseline + parkingOwn)), total: HOTEL_RULES.PARKING_TOTAL_SPOTS },
    });
  }
  return nights;
}

export interface HotelSessionState {
  role: { id: string; displayName: string; summary: string } | null;
  bookings: HotelBookingView[];
  activeQuote: { quoteId: string; category: HotelCategory; arrivalDate: string; departureDate: string; totalEur: number; expiresAt: string; bookingId: string | null; parking: boolean } | null;
  guestRequests: HotelGuestRequestView[];
  occupancy: HotelOccupancyNight[];
  outbox: Array<{ label: string; detail: string }>;
  t0Date: string | null;
}

export async function getHotelSessionState(db: Db, sessionId: string, lang: Language = "de"): Promise<HotelSessionState> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (session?.selectedRoleId) {
    await ensureHotelBookingsMaterialized(db, sessionId, session.selectedRoleId, lang);
  }
  if (!session?.t0Date) {
    return { role: null, bookings: [], activeQuote: null, guestRequests: [], occupancy: [], outbox: [], t0Date: null };
  }
  const t0 = parseCivilDate(session.t0Date);

  const [role] = session.selectedRoleId ? await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1) : [];
  const bookingRows = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, sessionId)).orderBy(asc(demoHotelBookings.createdAt));
  const bookings = bookingRows.map((row) => toBookingView(row, t0, lang));
  const guestRequestRows = await db.select().from(demoHotelGuestRequests).where(eq(demoHotelGuestRequests.sessionId, sessionId)).orderBy(asc(demoHotelGuestRequests.createdAt));
  const guestRequests = guestRequestRows.map(toGuestRequestView);

  const [quoteRow] = await db
    .select()
    .from(demoHotelQuotes)
    .where(and(eq(demoHotelQuotes.sessionId, sessionId), isNull(demoHotelQuotes.consumedBookingId), gt(demoHotelQuotes.expiresAt, new Date())))
    .orderBy(desc(demoHotelQuotes.createdAt))
    .limit(1);
  const activeQuote = quoteRow
    ? {
        quoteId: quoteRow.id,
        category: quoteRow.category as HotelCategory,
        arrivalDate: formatCivilDate(t0Offset(t0, quoteRow.arrivalDayOffset)),
        departureDate: formatCivilDate(t0Offset(t0, quoteRow.departureDayOffset)),
        totalEur: quoteRow.totalEur,
        expiresAt: quoteRow.expiresAt.toISOString(),
        bookingId: quoteRow.bookingId,
        // Auftrag E8-10 §8 (Befund K-06): damit der Kalender die Parkplatzzeile während einer
        // laufenden, noch nicht committeten Anfrage markieren kann (E8-08 §5.2 Restpunkt 1).
        parking: quoteRow.parking,
      }
    : null;

  const occupancy = await computeOccupancyWindow(db, sessionId, t0, lang);

  const outbox = [
    ...bookings.filter((b) => b.status !== "cancelled").map((b) => ({ label: DEMO_CONFIRMATION_LABEL[lang], detail: hotelOutboxBookingDetail(b.bookingId, b.totalEur, lang) })),
    ...guestRequests.map((r) => ({
      label: DEMO_CONFIRMATION_LABEL[lang],
      detail: hotelOutboxGuestRequestDetail(r.requestId, r.type, r.status === "noted", lang),
    })),
  ];

  return {
    role: role ? { id: role.id, displayName: role.displayName, summary: roleSummaryText(role.id, role.summary, lang) } : null,
    bookings,
    activeQuote,
    guestRequests,
    occupancy,
    outbox,
    t0Date: session.t0Date,
  };
}
