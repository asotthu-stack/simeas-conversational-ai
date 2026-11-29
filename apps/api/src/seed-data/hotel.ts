import type { HotelBookingSeedData, HotelRoleSeedData } from "../lib/hotel.js";

/**
 * Seed-Daten der Hotelrezeption "Hotel Seebogen" (Auftrag E8-07 §1, Briefing §3.1/§3.4),
 * ausgelagert aus `seed.ts` (dessen `main()` beim Modulimport sofort läuft und eine
 * DB-Verbindung erwartet) - dieses Modul hat keine Seiteneffekte und lässt sich deshalb
 * gefahrlos in Tests importieren, analog `seed-data/techsupport.ts`.
 */

interface RoomSeed {
  roomId: string;
  category: "single" | "comfort_double" | "superior_double" | "family";
  accessible: boolean;
}

function buildRooms(prefix: string, category: RoomSeed["category"], count: number, accessibleIds: string[] = []): RoomSeed[] {
  return Array.from({ length: count }, (_, i) => {
    const roomId = `${prefix}-${String(i + 1).padStart(2, "0")}`;
    return { roomId, category, accessible: accessibleIds.includes(roomId) };
  });
}

/** 48 Zimmer in vier Kategorien (Briefing §3.1): 12 Einzel-, 18 Komfort-, 12 Superior- (davon 2 zugänglich, `HOTEL_RULES.ACCESSIBLE_ROOM_IDS`), 6 Familienzimmer. */
export const HOTEL_ROOMS: RoomSeed[] = [
  ...buildRooms("SGL", "single", 12),
  ...buildRooms("CMF", "comfort_double", 18),
  ...buildRooms("SUP", "superior_double", 12, ["SUP-01", "SUP-02"]),
  ...buildRooms("FAM", "family", 6),
];

/**
 * Die Verlängerungsnacht der Familie Kovács (T0+13, Briefing §3.4: "für die
 * Verlängerungsnacht ... Familienzimmer vollständig belegt") - alle sechs Familienzimmer.
 */
export const HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET = 13;

/** Eine Nacht mit voll belegtem Parkplatzkontingent (Auftrag E8-07 §8: Abnahmefall `parking_unavailable`). */
export const HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET = 4;

/** Klar benannte Alternative für die Familie (Briefing §3.4): dieselbe Aufenthaltsdauer (3 Nächte), Familienzimmer frei. */
export const HOTEL_ALTERNATIVE_ARRIVAL_OFFSET = 17;
export const HOTEL_ALTERNATIVE_DEPARTURE_OFFSET = 20;

/** Rollen (`HOTEL_ROLES`, Briefing §3.4). Anna hat noch keine Buchung; Kovács/Michael werden aus `booking` lazy materialisiert (`lib/hotel.ts` `ensureHotelBookingsMaterialized`). */
export const HOTEL_ROLES: Array<{ id: string; scenario: "hotel"; displayName: string; summary: string; contact: string; seed: HotelRoleSeedData }> = [
  {
    id: "HT-G301",
    scenario: "hotel",
    displayName: "Anna Seidel",
    summary: "Sucht ein Doppelzimmer für zwei Personen",
    contact: "anna.seidel@example.com",
    seed: { visibleIds: ["HT-G301"] },
  },
  {
    id: "HT-G302",
    scenario: "hotel",
    displayName: "Familie Kovács",
    summary: "Möchte den Aufenthalt um eine Nacht verlängern oder umbuchen",
    contact: "familie.kovacs@example.com",
    seed: {
      visibleIds: ["HT-G302", "HT-B302"],
      booking: {
        bookingId: "HT-B302",
        roomId: "FAM-01",
        category: "family",
        arrivalDayOffset: 10,
        departureDayOffset: 13,
        adults: 2,
        childrenAges: [5, 9],
        breakfast: true,
        parking: false,
        status: "confirmed",
      } satisfies HotelBookingSeedData,
    },
  },
  {
    id: "HT-G303",
    scenario: "hotel",
    displayName: "Michael Brandt",
    summary: "Eingecheckt, möchte Late Check-out anfragen",
    contact: "michael.brandt@example.com",
    seed: {
      visibleIds: ["HT-G303", "HT-B303"],
      booking: {
        bookingId: "HT-B303",
        // Bewusst kein zugängliches Zimmer (HOTEL_RULES.ACCESSIBLE_ROOM_IDS bleibt für den
        // Zugänglichkeits-Testfall frei, Briefing §3.4).
        roomId: "SUP-05",
        category: "superior_double",
        arrivalDayOffset: -1,
        departureDayOffset: 1,
        adults: 1,
        childrenAges: [],
        breakfast: false,
        parking: false,
        status: "checked_in",
      } satisfies HotelBookingSeedData,
    },
  },
];
