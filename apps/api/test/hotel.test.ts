import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Language, ReleasedWebLanguage } from "@simeas/shared";
import { createDbClient } from "../src/db/client.js";
import { demoHotelBookings, demoHotelQuotes, sessions } from "../src/db/schema.js";
import { getSessionT0 } from "../src/lib/calendar.js";
import { computeT0, formatCivilDate, parseCivilDate } from "../src/lib/demo-dates.js";
import {
  cancelHotelBooking,
  commitHotelBooking,
  computeHotelPositions,
  createHotelGuestRequest,
  expireHotelData,
  findHotelAvailability,
  isPastHotelChangeCutoff,
  quoteHotelStay,
  tightenHotelDataRetention,
  validateHotelStayDates,
} from "../src/lib/hotel.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { eq } from "drizzle-orm";
import { HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET, HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET } from "../src/seed-data/hotel.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Hotel-Backend-Tests (Auftrag E8-07 §2/§3) werden übersprungen.");
}

type TestDb = ReturnType<typeof createDbClient>["db"];

/**
 * Ein fernes, "sauberes" Zeitfenster (Auftrag E8-07 §1): weit genug von den geseedeten Blöcken
 * entfernt (Familienzimmer voll an T0+13, Parkplatz voll an T0+4, `seed-data/hotel.ts`), damit
 * die frisch-Verfügbarkeit-Tests unabhängig davon funktionieren.
 */
const CLEAN_ARRIVAL_OFFSET = 100;

// Auftrag E8-07 §2: anders als bei den geräte-/gerätezustandsbasierten Tests (z. B.
// test/tech-simulator.test.ts) braucht das Hotel-Backend ein T0 NAHE der echten Uhrzeit, weil
// `isPastHotelChangeCutoff` die 18-Uhr-Frist gegen die tatsächliche Systemzeit prüft - ein fest
// kodiertes historisches T0 (z. B. "2026-01-05") läge nach einigen Monaten in der Vergangenheit
// und würde jede Frist fälschlich als "bereits abgelaufen" auswerten.
const TODAY_T0 = formatCivilDate(computeT0());

/** `language` Standard "de" (Spaltenstandard); Auftrag E11-02a §1 erlaubt per Testaufruf auch "hu" (direkter Insert; seit Auftrag E11-01a akzeptiert `POST /api/session/start` `hu` auch regulär). */
async function insertSession(db: TestDb, language: Language = "de"): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "hotel",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
      t0Date: TODAY_T0,
      language: language as ReleasedWebLanguage,
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe("Reine Funktionen (Auftrag E8-07 §2, keine DB)", () => {
  it("computeHotelPositions matches Annas Beispiel: 2 Nächte Komfort + Frühstück 2 Erw. + Parkplatz = 326 EUR", () => {
    const { positions, totalEur } = computeHotelPositions({ category: "comfort_double", nights: 2, adults: 2, childrenAges: [], breakfast: true, parking: true });
    expect(totalEur).toBe(326);
    expect(positions).toHaveLength(3);
    expect(positions[0].totalEur).toBe(238);
    expect(positions[1].totalEur).toBe(64);
    expect(positions[2].totalEur).toBe(24);
  });

  it("computeHotelPositions matches das Familienbeispiel: 3 Nächte Familienzimmer + Frühstück (2 Erw., Kinder 5/9) = 687 EUR", () => {
    const { positions, totalEur } = computeHotelPositions({ category: "family", nights: 3, adults: 2, childrenAges: [5, 9], breakfast: true, parking: false });
    expect(totalEur).toBe(687);
    expect(positions[0].totalEur).toBe(567);
    expect(positions[1].totalEur).toBe(120);
  });

  it("computeHotelPositions never adds a position for late checkout", () => {
    const { positions } = computeHotelPositions({ category: "single", nights: 1, adults: 1, childrenAges: [], breakfast: false, parking: false });
    expect(positions).toHaveLength(1);
    expect(positions.some((p) => /checkout|check-out/i.test(p.label))).toBe(false);
  });

  it("validateHotelStayDates rejects arrival >= departure and a past arrival", () => {
    const t0 = parseCivilDate("2026-01-05");
    expect(validateHotelStayDates(t0, "2026-01-10", "2026-01-10")).toEqual({ ok: false, error: "invalid_dates" });
    expect(validateHotelStayDates(t0, "2026-01-01", "2026-01-03")).toEqual({ ok: false, error: "invalid_dates" });
  });

  it("validateHotelStayDates rejects more than 7 nights", () => {
    const t0 = parseCivilDate("2026-01-05");
    expect(validateHotelStayDates(t0, "2026-01-06", "2026-01-14")).toEqual({ ok: false, error: "too_many_nights" });
  });

  it("validateHotelStayDates accepts 1-7 nights starting at T0", () => {
    const t0 = parseCivilDate("2026-01-05");
    expect(validateHotelStayDates(t0, "2026-01-05", "2026-01-07")).toEqual({ ok: true, arrivalDayOffset: 0, departureDayOffset: 2, nights: 2 });
  });

  it("isPastHotelChangeCutoff compares against 18:00 Budapest the day before arrival", () => {
    const t0 = parseCivilDate("2026-01-05");
    const before = new Date("2026-01-09T15:00:00Z"); // vor 18:00 CET am 09.01. (Vortag von T0+5=10.01.)
    const after = new Date("2026-01-09T18:00:00Z"); // 19:00 CET, danach
    expect(isPastHotelChangeCutoff(t0, 5, before)).toBe(false);
    expect(isPastHotelChangeCutoff(t0, 5, after)).toBe(true);
  });
});

describe.skipIf(!realDatabaseUrl)("Belegungsprüfung/Angebot/Buchung (Auftrag E8-07 §2/§3, echte DB, benötigt `pnpm db:seed`)", () => {
  it("findHotelAvailability finds comfort_double and superior_double free in a clean window with parking available", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 2)).toISOString().slice(0, 10);

    const result = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 2, parking: true });
    expect("found" in result && result.found).toBe(true);
    if ("categories" in result) {
      expect(result.categories.find((c) => c.category === "comfort_double")?.available).toBe(true);
      expect(result.categories.find((c) => c.category === "superior_double")?.available).toBe(true);
      expect(result.parkingAvailable).toBe(true);
    }
    await close();
  });

  it("findHotelAvailability rejects too_many_persons and occupancy_exceeded", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 1)).toISOString().slice(0, 10);

    const tooMany = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 4, childrenAges: [3] });
    expect(tooMany).toEqual({ found: false, error: "too_many_persons" });

    const exceeded = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 3, category: "comfort_double" });
    expect(exceeded).toEqual({ found: false, error: "occupancy_exceeded" });
    await close();
  });

  it("findHotelAvailability reports the family category fully booked on the seeded night and offers alternatives", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + HOTEL_FAMILY_FULLY_BOOKED_DAY_OFFSET + 1)).toISOString().slice(0, 10);

    const result = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 2, childrenAges: [5, 9], category: "family" });
    expect(result.found).toBe(false);
    if (!result.found && "reason" in result) {
      expect(result.reason).toBe("no_availability");
      expect(result.categories.every((c) => !c.available)).toBe(true);
    }
    await close();
  });

  it("findHotelAvailability only offers accessible rooms within superior_double (Briefing §3.4)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 1)).toISOString().slice(0, 10);

    const superiorAccessible = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 2, category: "superior_double", accessible: true });
    expect(superiorAccessible.found).toBe(true);

    const familyAccessible = await findHotelAvailability(db, { sessionId: session.id, arrivalDate, departureDate, adults: 2, category: "family", accessible: true });
    expect(familyAccessible.found).toBe(false);
    await close();
  });

  it("quoteHotelStay + commitHotelBooking create exactly one booking, a repeat commit stays idempotent", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 10)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 12)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "comfort_double", arrivalDate, departureDate, adults: 2, breakfast: true, parking: true });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.totalEur).toBe(326);

    const commit1 = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    expect(commit1.ok).toBe(true);
    if (!commit1.ok) return;
    expect(commit1.alreadyCommitted).toBe(false);
    expect(commit1.booking.totalEur).toBe(326);

    const commit2 = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    expect(commit2.ok).toBe(true);
    if (!commit2.ok) return;
    expect(commit2.alreadyCommitted).toBe(true);
    expect(commit2.booking.bookingId).toBe(commit1.booking.bookingId);

    const rows = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, session.id));
    expect(rows).toHaveLength(1);
    await close();
  });

  it("Auftrag E10-02b/E10-02b2 §1: quoteHotelStay + commitHotelBooking liefern englische Positions-/Wochentagsbezeichnungen in einer en-Sitzung, Deutsch bleibt unberührt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 20)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 22)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "comfort_double", arrivalDate, departureDate, adults: 2, breakfast: true, parking: false }, "en");
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.positions[0].label).toMatch(/^Comfort double room, 2 night\(s\) ×/);
    expect(quote.positions.some((p) => p.label.startsWith("Breakfast,"))).toBe(true);

    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true }, "en");
    expect(commit.ok).toBe(true);
    if (!commit.ok) return;
    expect(commit.booking.weekdayLabelArrival).toMatch(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/);
    expect(commit.booking.weekdayLabelDeparture).toMatch(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/);
    await close();
  });

  it("Auftrag E11-02a §1: quoteHotelStay + commitHotelBooking liefern ungarische Positions-/Wochentagsbezeichnungen in einer hu-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db, "hu");
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 20)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 22)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "comfort_double", arrivalDate, departureDate, adults: 2, breakfast: true, parking: false }, "hu");
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.positions[0].label).toMatch(/^Komfort kétágyas szoba, 2 éjszaka ×/);
    expect(quote.positions.some((p) => p.label.startsWith("Reggeli,"))).toBe(true);

    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true }, "hu");
    expect(commit.ok).toBe(true);
    if (!commit.ok) return;
    const huWeekdays = /^(hétfő|kedd|szerda|csütörtök|péntek|szombat|vasárnap)$/;
    expect(commit.booking.weekdayLabelArrival).toMatch(huWeekdays);
    expect(commit.booking.weekdayLabelDeparture).toMatch(huWeekdays);
    await close();
  });

  it("commitHotelBooking rejects an expired quote without creating a booking", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 20)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 21)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    await db.update(demoHotelQuotes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(demoHotelQuotes.id, quote.quoteId));

    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    expect(commit).toEqual({ ok: false, error: "quote_expired" });

    const rows = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, session.id));
    expect(rows).toHaveLength(0);
    await close();
  });

  it("commitHotelBooking rejects without consent (not_confirmed)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 30)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 31)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: false });
    expect(commit).toEqual({ ok: false, error: "not_confirmed" });
    await close();
  });

  it("quoteHotelStay reports parking_unavailable on the seeded fully booked parking night, but finds the room", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + HOTEL_PARKING_FULLY_BOOKED_DAY_OFFSET + 1)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "comfort_double", arrivalDate, departureDate, adults: 1, breakfast: false, parking: true });
    expect(quote).toEqual({ ok: false, error: "parking_unavailable" });
    await close();
  });

  it("cancelHotelBooking cancels a confirmed booking and rejects an unknown booking id with 'unknown_booking'", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 40)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 41)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const cancel = await cancelHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, expectedVersion: commit.booking.version });
    expect(cancel.ok).toBe(true);
    if (cancel.ok) expect(cancel.booking.status).toBe("cancelled");

    const unknown = await cancelHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, bookingId: "HT-B-UNBEKANNT", expectedVersion: 1 });
    expect(unknown).toEqual({ ok: false, error: "unknown_booking" });
    await close();
  });

  it("cancelHotelBooking rejects a stale version", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 50)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 51)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const stale = await cancelHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, expectedVersion: commit.booking.version + 1 });
    expect(stale).toEqual({ ok: false, error: "stale_version" });
    await close();
  });

  it("createHotelGuestRequest notes a late arrival on the booking and keeps late_checkout in pending_review without a fee", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 60)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 61)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const lateArrival = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "late_arrival", description: "Ankunft gegen 23 Uhr" });
    expect(lateArrival.ok).toBe(true);
    if (lateArrival.ok) expect(lateArrival.request.status).toBe("noted");
    const [bookingRow] = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.id, commit.booking.bookingId));
    expect(bookingRow.arrivalNote).toBe("Ankunft gegen 23 Uhr");

    const lateCheckout = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "late_checkout", description: "Bis 13 Uhr bleiben" });
    expect(lateCheckout.ok).toBe(true);
    if (lateCheckout.ok) expect(lateCheckout.request.status).toBe("pending_review");

    const unknown = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: "HT-B-UNBEKANNT", type: "reception_callback", description: "x" });
    expect(unknown).toEqual({ ok: false, error: "unknown_booking" });
    await close();
  });

  it("Sitzungsisolation: eine fremde Sitzung sieht dieselbe Kategorie/denselben Zeitraum unverändert verfügbar", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionA = await insertSession(db);
    const sessionB = await insertSession(db);
    const t0 = await getSessionT0(db, sessionA.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 70)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 72)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: sessionA.id, category: "comfort_double", arrivalDate, departureDate, adults: 2, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: sessionA.id, quoteId: quote.quoteId, action: "create", consent: true });
    expect(commit.ok).toBe(true);

    const availabilityForB = await findHotelAvailability(db, { sessionId: sessionB.id, arrivalDate, departureDate, adults: 2, category: "comfort_double" });
    expect(availabilityForB.found).toBe(true);
    if (availabilityForB.found) expect(availabilityForB.categories[0].available).toBe(true);
    await close();
  });

  it("Bereinigung (Auftrag E8-07 §Sitzungsisolation): tightenHotelDataRetention verkürzt, expireHotelData löscht abgelaufene Buchungen/Angebote/Gästewünsche", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 80)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 81)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");
    await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "reception_callback", description: "Testwunsch" });

    // Verkürzen auf die Vergangenheit (wie ein Sitzungsende vor langer Zeit), dann den Reaper laufen lassen.
    await tightenHotelDataRetention(db, session.id, new Date(Date.now() - 48 * 60 * 60 * 1000));
    const purged = await expireHotelData(db);
    expect(purged).toBeGreaterThanOrEqual(3); // Buchung + Angebot + Gästewunsch

    const remainingBookings = await db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, session.id));
    expect(remainingBookings).toHaveLength(0);
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("createHotelGuestRequest – Priorität (Auftrag E8-12 §6, B-07)", () => {
  it("stays normal without customerMood and for the first request of a session", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 90)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 91)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const result = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "late_checkout", description: "Bis 13 Uhr bleiben" });
    expect(result.ok && result.request.priority).toBe("normal");
    await close();
  });

  it("escalates to high when customerMood is sehr_veraergert, even for the first request", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 100)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 101)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const result = await createHotelGuestRequest(db, {
      operationId: randomUUID(),
      sessionId: session.id,
      bookingId: commit.booking.bookingId,
      type: "reception_callback",
      description: "Verärgerter Gast.",
      customerMood: "sehr_veraergert",
    });
    expect(result.ok && result.request.priority).toBe("high");
    await close();
  });

  it("escalates a second guest request of the same session to high even without customerMood", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await insertSession(db);
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 110)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 111)).toISOString().slice(0, 10);
    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "single", arrivalDate, departureDate, adults: 1, breakfast: false, parking: false });
    if (!quote.ok) throw new Error("quote failed");
    const commit = await commitHotelBooking(db, { operationId: randomUUID(), sessionId: session.id, quoteId: quote.quoteId, action: "create", consent: true });
    if (!commit.ok) throw new Error("commit failed");

    const first = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "late_arrival", description: "Ankunft spät." });
    expect(first.ok && first.request.priority).toBe("normal");
    const second = await createHotelGuestRequest(db, { operationId: randomUUID(), sessionId: session.id, bookingId: commit.booking.bookingId, type: "reception_callback", description: "Nochmal etwas." });
    expect(second.ok && second.request.priority).toBe("high");
    await close();
  });
});
