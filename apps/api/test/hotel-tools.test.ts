import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { resetRuntimeSettings, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Hotel-Werkzeugrouten-Tests (Auftrag E8-07 §3) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-hotel-tests";

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET });
}

/** Fängt genau einen `simeas/hotel/<key>`-Webhookaufruf ab (Muster: test/techsupport-tools.test.ts). */
function stubHotelWebhook(key: string, body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes(`/webhook/simeas/hotel/${key}`)) {
        return new Response(JSON.stringify(body), { status });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

type TestDb = ReturnType<typeof createDbClient>["db"];

async function insertSession(db: TestDb, scenario = "hotel"): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario,
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
      t0Date: "2026-01-05",
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/tools/hotel/* (Auftrag E8-07 §3, generischer Rahmen Auftrag E8-01 §6)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hotel_get_context forwards the n8n result unchanged with HTTP 200", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubHotelWebhook("context", { found: false, error: "no_role_selected", message: "Bitte zuerst eine Gästerolle wählen." });

    const response = await app.inject({ method: "POST", url: "/api/tools/hotel/hotel_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "no_role_selected", message: "Bitte zuerst eine Gästerolle wählen." });

    await app.close();
    await close();
  });

  it("hotel_search_knowledge runs directly (no n8n) and finds a real HT-0x document", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "POST", url: "/api/tools/hotel/hotel_search_knowledge", payload: { session_token: session.token, query: "Pool" } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { found: boolean; results: Array<{ documentId: string }> };
    expect(body.found).toBe(true);
    expect(body.results.some((r) => r.documentId === "HT-03")).toBe(true);

    await app.close();
    await close();
  });

  it("hotel_quote_stay answers HTTP 404 for an unknown booking id (nie Datenfreigabe)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubHotelWebhook("quote", { ok: false, error: "unknown_booking", message: "Unbekannte Buchung." }, 404);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/hotel/hotel_quote_stay",
      payload: { session_token: session.token, category: "single", arrivalDate: "2026-02-01", departureDate: "2026-02-02", adults: 1, breakfast: false, parking: false, bookingId: "HT-B-FAKE" },
    });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("hotel_cancel_booking answers HTTP 404 for an unknown booking id", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubHotelWebhook("cancel", { ok: false, error: "unknown_booking", message: "Unbekannte Buchung." }, 404);

    const response = await app.inject({ method: "POST", url: "/api/tools/hotel/hotel_cancel_booking", payload: { session_token: session.token, bookingId: "HT-B-FAKE", expectedVersion: 1, confirmed: true } });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("hotel_commit_booking forwards a successful n8n result with HTTP 200", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    const booking = {
      bookingId: "HT-BTEST1",
      status: "confirmed",
      version: 1,
      category: "single",
      arrivalDate: "2026-02-01",
      departureDate: "2026-02-02",
      weekdayLabelArrival: "Sonntag",
      weekdayLabelDeparture: "Montag",
      nights: 1,
      adults: 1,
      childrenAges: [],
      breakfast: false,
      parking: false,
      positions: [{ label: "Einzelzimmer, 1 Nacht × 89 €", totalEur: 89 }],
      totalEur: 89,
      arrivalNote: null,
    };
    stubHotelWebhook("commit", { ok: true, alreadyCommitted: false, booking, message: "Demo-Reservierung HT-BTEST1 bestätigt." });

    const response = await app.inject({ method: "POST", url: "/api/tools/hotel/hotel_commit_booking", payload: { session_token: session.token, quoteId: "HT-QTEST1", action: "create", consent: true } });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { ok: boolean }).ok).toBe(true);

    await app.close();
    await close();
  });

  it("rejects a hotel tool call with a techsupport session token (scenario_mismatch)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { hotel: true, techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db, "techsupport");

    const response = await app.inject({ method: "POST", url: "/api/tools/hotel/hotel_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(403);

    await app.close();
    await close();
  });
});
