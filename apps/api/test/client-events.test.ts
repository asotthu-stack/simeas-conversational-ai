import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { dataDeletionLog, sessionClientEvents, sessions } from "../src/db/schema.js";
import { expireRetainedData, purgeSessionData } from "../src/lib/retention.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Client-Events-Tests (Auftrag E8-14 §1) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

async function insertActiveSession(db: ReturnType<typeof createDbClient>["db"]): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/session/:id/client-events (Auftrag E8-14 §1)", () => {
  it("requires a session token", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: `/api/session/${randomUUID()}/client-events`,
      payload: { events: [{ type: "token_received", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 0 }] },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("rejects an unknown event type / empty event list with 400", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertActiveSession(db);

    const badType = await app.inject({
      method: "POST",
      url: `/api/session/${id}/client-events`,
      headers: { authorization: `Bearer ${token}` },
      payload: { events: [{ type: "not_a_real_type", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 0 }] },
    });
    expect(badType.statusCode).toBe(400);

    const emptyList = await app.inject({
      method: "POST",
      url: `/api/session/${id}/client-events`,
      headers: { authorization: `Bearer ${token}` },
      payload: { events: [] },
    });
    expect(emptyList.statusCode).toBe(400);

    await app.close();
    await close();
  });

  it("stores valid events and surfaces them, chronologically, in the admin session detail (Auftrag E8-14 §1 Zeitleiste)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const { id, token } = await insertActiveSession(db);

    const response = await app.inject({
      method: "POST",
      url: `/api/session/${id}/client-events`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        events: [
          { type: "sdk_connected", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 500 },
          { type: "token_received", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 0 },
        ],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, stored: 2 });

    const detail = await app.inject({ method: "GET", url: `/api/admin/sessions/${id}`, headers });
    expect(detail.statusCode).toBe(200);
    const clientEvents = detail.json().clientEvents as Array<{ type: string; msSinceTokenReceived: number }>;
    expect(clientEvents.map((e) => e.type)).toEqual(["token_received", "sdk_connected"]);

    await app.close();
    await close();
  });

  it("caps stored events at 30 per session and reports the rest as skipped, without erroring", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertActiveSession(db);

    await db.insert(sessionClientEvents).values(
      Array.from({ length: 28 }, (_, i) => ({
        sessionId: id,
        type: "watchdog_fired",
        clientTimestamp: new Date(),
        msSinceTokenReceived: i,
        deleteAfter: new Date(Date.now() + 86_400_000),
      })),
    );

    const response = await app.inject({
      method: "POST",
      url: `/api/session/${id}/client-events`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        events: Array.from({ length: 5 }, (_, i) => ({ type: "reconnect_started", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 1000 + i })),
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, stored: 2 });

    const rows = await db.select().from(sessionClientEvents).where(eq(sessionClientEvents.sessionId, id));
    expect(rows).toHaveLength(30);

    await app.close();
    await close();
  });

  it("accepts a body sessionToken as a sendBeacon fallback when no Authorization header is present", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertActiveSession(db);

    const response = await app.inject({
      method: "POST",
      url: `/api/session/${id}/client-events`,
      payload: { events: [{ type: "sdk_disconnected", clientTimestamp: new Date().toISOString(), msSinceTokenReceived: 12_000, detail: "page_hidden" }], sessionToken: token },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, stored: 1 });

    await app.close();
    await close();
  });

  it("is deleted immediately by the consent-revocation purge chain, with a data_deletion_log entry", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { id } = await insertActiveSession(db);
    await db.insert(sessionClientEvents).values({ sessionId: id, type: "token_received", clientTimestamp: new Date(), msSinceTokenReceived: 0, deleteAfter: new Date(Date.now() + 86_400_000) });

    await purgeSessionData(db, cfg, id, "consent_revoked_session");

    const remaining = await db.select().from(sessionClientEvents).where(eq(sessionClientEvents.sessionId, id));
    expect(remaining).toHaveLength(0);
    const domainLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, id));
    expect(domainLog.some((row) => row.target === "domain" && row.detail?.includes("Verbindungs-Telemetrie"))).toBe(true);

    await close();
  });

  it("is swept by the scheduled retention reaper once delete_after has passed", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { id } = await insertActiveSession(db);
    await db.insert(sessionClientEvents).values({ sessionId: id, type: "token_received", clientTimestamp: new Date(), msSinceTokenReceived: 0, deleteAfter: new Date(Date.now() - 1000) });

    const result = await expireRetainedData(db, cfg);
    expect(result.clientEventsPurged).toBeGreaterThanOrEqual(1);

    const remaining = await db.select().from(sessionClientEvents).where(eq(sessionClientEvents.sessionId, id));
    expect(remaining).toHaveLength(0);

    await close();
  });
});
