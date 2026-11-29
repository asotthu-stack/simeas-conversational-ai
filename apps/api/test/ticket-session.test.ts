import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { requestTicket } from "../src/lib/tickets.js";
import { randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ticket-Sitzungsstart-Tests (Auftrag E6-01 §5/§7) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ...overrides,
  });
}

function uniqueEmail(): string {
  return `visitor-${randomUUID()}@example.org`;
}

function stubElevenLabsSuccess(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: `conv_${randomUUID()}` }), { status: 200 });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

/**
 * Die Testdatenbank wird zwischen Läufen nicht zurückgesetzt (siehe helpers.ts):
 * Sitzungen aus früheren Testläufen bleiben bis zum Ablauf ihres eigenen Budgets
 * (bis zu 15 Minuten) "aktiv" und zählen für den globalen Kapazitätscheck mit.
 * Ein absoluter MAX_CONCURRENT_SESSIONS-Wert wäre deshalb flaky - die Grenze wird
 * relativ zum aktuellen Bestand gesetzt (Basiswert + Marge).
 */
async function concurrentSessionLimit(db: ReturnType<typeof createDbClient>["db"], margin: number): Promise<number> {
  const [{ count: baseline }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(sessions)
    .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
  return Number(baseline) + margin;
}

async function issueAndRedeem(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>, db: ReturnType<typeof createDbClient>["db"]) {
  const email = uniqueEmail();
  const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
  if (requested.kind !== "issued") throw new Error(`unexpected outcome: ${requested.kind}`);
  const redeemResponse = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
  expect(redeemResponse.statusCode).toBe(200);
  const body = redeemResponse.json() as { ticketToken: string; budgetRemainingSeconds: number };
  return { ticketId: requested.ticketId, ticketToken: body.ticketToken, budgetRemainingSeconds: body.budgetRemainingSeconds };
}

describe.skipIf(!realDatabaseUrl)("POST /api/session/start mit ticketToken (Auftrag E6-01 §5)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts a session with budgetSeconds = min(remaining, TICKET_BUDGET_SECONDS)", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const maxConcurrent = await concurrentSessionLimit(db, 50);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900, MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", ticketToken },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as { sessionId: string; sessionToken: string };
    expect(body).toMatchObject({ budgetSeconds: 900 });
    // Sitzung sauber beenden (kein globaler Kapazitätsslot bleibt unnötig belegt).
    await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });

    await close();
    await app.close();
  });

  it("rejects an unknown ticketToken with 401 ticket_invalid", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", ticketToken: "a".repeat(64) },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("ticket_invalid");
    await app.close();
  });

  it("carries the remaining budget across two scenario starts (600s consumed, ~300s left, third start rejected)", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const maxConcurrent = await concurrentSessionLimit(db, 50);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900, MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    // Sitzung 1: startet, wird künstlich auf "600s verbraucht" zurückdatiert, dann beendet.
    const start1 = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start1.statusCode).toBe(201);
    const session1 = start1.json() as { sessionId: string; sessionToken: string };
    await db.update(sessions).set({ startedAt: new Date(Date.now() - 600_000) }).where(eq(sessions.id, session1.sessionId));
    const end1 = await app.inject({ method: "POST", url: `/api/session/${session1.sessionId}/end`, headers: { authorization: `Bearer ${session1.sessionToken}` } });
    expect(end1.statusCode).toBe(200);

    // Sitzung 2 (Szenariowechsel): bekommt das Restbudget (~300s, nie mehr als das Budget).
    const start2 = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start2.statusCode).toBe(201);
    const body2 = start2.json() as { sessionId: string; sessionToken: string; budgetSeconds: number };
    expect(body2.budgetSeconds).toBeGreaterThan(280);
    expect(body2.budgetSeconds).toBeLessThanOrEqual(300);

    // Sitzung 2 verbraucht ebenfalls (künstlich) den Rest fast vollständig -> Ticket wird exhausted.
    await db.update(sessions).set({ startedAt: new Date(Date.now() - body2.budgetSeconds * 1000) }).where(eq(sessions.id, body2.sessionId));
    const end2 = await app.inject({ method: "POST", url: `/api/session/${body2.sessionId}/end`, headers: { authorization: `Bearer ${body2.sessionToken}` } });
    expect(end2.statusCode).toBe(200);

    const start3 = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start3.statusCode).toBe(410);
    expect(start3.json().error.code).toBe("ticket_exhausted");

    await close();
    await app.close();
  });

  it("rejects a second concurrent start for the same ticket with 409 session_active", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const maxConcurrent = await concurrentSessionLimit(db, 50);
    const cfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as { sessionId: string; sessionToken: string; expiresAt: string };

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("session_active");
    expect(second.json().error.expiresAt).toBe(firstBody.expiresAt);

    await app.inject({ method: "POST", url: `/api/session/${firstBody.sessionId}/end`, headers: { authorization: `Bearer ${firstBody.sessionToken}` } });

    await close();
    await app.close();
  });

  it("under a parallel double start with the same ticket, exactly one wins (Promise.all)", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const maxConcurrent = await concurrentSessionLimit(db, 50);
    const cfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const [a, b] = await Promise.all([
      app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() }),
      app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() }),
    ]);

    const statusCodes = [a.statusCode, b.statusCode].sort();
    expect(statusCodes).toEqual([201, 409]);

    const winner = a.statusCode === 201 ? a : b;
    const winnerBody = winner.json() as { sessionId: string; sessionToken: string };
    await app.inject({ method: "POST", url: `/api/session/${winnerBody.sessionId}/end`, headers: { authorization: `Bearer ${winnerBody.sessionToken}` } });

    await close();
    await app.close();
  });

  it("responds 503 capacity once MAX_CONCURRENT_SESSIONS is reached", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const maxConcurrent = await concurrentSessionLimit(db, 1);
    const cfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);

    // Belegt die letzte freie Kapazität mit einer Testcode-Sitzung.
    const blockerCfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent, TEST_ACCESS_CODE: `code-${randomUUID()}` });
    const blockerApp = await buildServer(blockerCfg);
    const blocker = await blockerApp.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: blockerCfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    expect(blocker.statusCode).toBe(201);

    const { ticketToken } = await issueAndRedeem(app, cfg, db);
    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("capacity");

    const blockerBody = blocker.json() as { sessionId: string; sessionToken: string };
    await blockerApp.inject({ method: "POST", url: `/api/session/${blockerBody.sessionId}/end`, headers: { authorization: `Bearer ${blockerBody.sessionToken}` } });

    await close();
    await app.close();
    await blockerApp.close();
  });

  it("responds 503 maintenance when MAINTENANCE_MODE is on", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Auftrag E7-01 §2: siehe Kommentar bei resetRuntimeSettings in helpers.ts.
    await resetRuntimeSettings(db);
    const maxConcurrent = await concurrentSessionLimit(db, 50);
    const cfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const maintenanceApp = await buildServer(config({ MAX_CONCURRENT_SESSIONS: maxConcurrent, MAINTENANCE_MODE: true }));
    const response = await maintenanceApp.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("maintenance");

    await close();
    await app.close();
    await maintenanceApp.close();
  });
});
