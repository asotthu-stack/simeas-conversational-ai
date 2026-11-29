import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoles, sessions } from "../src/db/schema.js";
import { getSessionT0 } from "../src/lib/calendar.js";
import { computeT0, formatCivilDate } from "../src/lib/demo-dates.js";
import { quoteHotelStay } from "../src/lib/hotel.js";
import { selectRoleForSession } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

// Weit genug von den geseedeten Blöcken entfernt (siehe test/hotel.test.ts CLEAN_ARRIVAL_OFFSET).
const CLEAN_ARRIVAL_OFFSET = 100;
const TODAY_T0 = formatCivilDate(computeT0());

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Hotel-Sitzungsrouten-Tests (Auftrag E8-07 §6) werden übersprungen.");
}

type TestDb = ReturnType<typeof createDbClient>["db"];

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
}

async function insertRole(db: TestDb): Promise<string> {
  const id = `HT-VITEST-${randomUUID()}`;
  await db.insert(demoRoles).values({ id, scenario: "hotel", displayName: "Test-Rolle", summary: "Testfall", contact: "vitest@example.com", seed: { visibleIds: [id] } });
  return id;
}

async function insertSession(db: TestDb, overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<{ id: string; token: string }> {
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
      t0Date: "2026-01-05",
      ...overrides,
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("GET /api/session/:id/hotel/state (Auftrag E8-07 §6)", () => {
  it("returns an empty state before a role is selected", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { role: unknown; bookings: unknown[]; activeQuote: unknown; guestRequests: unknown[]; occupancy: unknown[] };
    expect(body).toMatchObject({ role: null, bookings: [], activeQuote: null, guestRequests: [] });
    // Auftrag E8-07 §6: die Belegungsübersicht ist unabhängig von einer gewählten Rolle -
    // schon vor der Rollenwahl das volle T0..T0+21-Fenster (48 Zimmer, 12 Parkplätze).
    expect(body.occupancy).toHaveLength(22);

    await app.close();
    await close();
  });

  it("returns the role and a 22-night occupancy window once a role is selected", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const roleId = await insertRole(db);
    const session = await insertSession(db);
    const roleResult = await selectRoleForSession(db, session.id, "hotel", roleId);
    if (!roleResult.ok) throw new Error("Rollenwahl fehlgeschlagen");

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { role: { id: string } | null; occupancy: unknown[]; bookings: unknown[] };
    expect(body.role?.id).toBe(roleId);
    expect(body.bookings).toEqual([]);
    expect(body.occupancy).toHaveLength(22);

    await app.close();
    await close();
  });

  it("stays readable after the session has ended (Auftrag E8-07 §6: im Nachgespräch weiterhin lesbar)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    await db.update(sessions).set({ state: "ended", endedAt: new Date() }).where(eq(sessions.id, session.id));

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });

  it("activeQuote.parking reflects the requested parking flag (Auftrag E8-10 §8, Befund K-06)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db, { t0Date: TODAY_T0 });
    const t0 = await getSessionT0(db, session.id);
    const arrivalDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 30)).toISOString().slice(0, 10);
    const departureDate = new Date(Date.UTC(t0.year, t0.month - 1, t0.day + CLEAN_ARRIVAL_OFFSET + 32)).toISOString().slice(0, 10);

    const quote = await quoteHotelStay(db, { sessionId: session.id, category: "comfort_double", arrivalDate, departureDate, adults: 2, breakfast: true, parking: true });
    expect(quote.ok).toBe(true);

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { activeQuote: { parking: boolean } | null };
    expect(body.activeQuote).toMatchObject({ parking: true });

    await app.close();
    await close();
  });

  it("rejects an unknown or mismatched token with 401", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: "Bearer wrong-token" } });
    expect(response.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("rejects a token from a session of another scenario", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db, { scenario: "techsupport" });

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/hotel/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(401);

    await app.close();
    await close();
  });
});
