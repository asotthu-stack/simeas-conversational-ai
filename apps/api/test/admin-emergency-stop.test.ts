import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions, tickets } from "../src/db/schema.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { beginTicketSession, redeemTicket, requestTicket } from "../src/lib/tickets.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Notstopp-Tests (Auftrag E7-01 §3) werden übersprungen.");
}

/**
 * Jeder Test unten löst `activateEmergencyStop` aus, das `MAINTENANCE_MODE` in der echten,
 * zwischen Testdateien geteilten `simeas_test`-Datenbank setzt (siehe `test/helpers.ts`). Die
 * Tests rufen zwar selbst `/emergency-stop/release` auf, aber ein Abbruch durch eine
 * fehlschlagende Assertion VOR diesem Aufruf würde die Wartung für jeden später
 * (sequenziell, `fileParallelism:false`) laufenden Test aktiv lassen - deshalb zusätzlich hier
 * bedingungslos aufräumen.
 */
afterAll(async () => {
  if (!realDatabaseUrl) return;
  const { db, close } = createDbClient(realDatabaseUrl);
  await resetRuntimeSettings(db);
  await close();
});

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    ...overrides,
  });
}

function parseSseFrames(text: string): Array<{ id?: string; event?: string; data: unknown }> {
  return text
    .split("\n\n")
    .filter((chunk) => chunk.trim().length > 0 && !chunk.startsWith(":"))
    .map((chunk) => {
      const frame: { id?: string; event?: string; data: unknown } = { data: undefined };
      for (const line of chunk.split("\n")) {
        if (line.startsWith("id: ")) frame.id = line.slice(4);
        if (line.startsWith("event: ")) frame.event = line.slice(7);
        if (line.startsWith("data: ")) frame.data = JSON.parse(line.slice(6));
      }
      return frame;
    });
}

describe.skipIf(!realDatabaseUrl)("POST /api/admin/emergency-stop[/release] (Auftrag E7-01 §3)", () => {
  it("ends a running ticket session with correct billing, blocks tools, pushes session.terminated over SSE, and a release allows a new start", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const email = `emergency-${randomUUID()}@example.org`;
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (requested.kind !== "issued") throw new Error("unexpected outcome");
    const redeemed = await redeemTicket(db, cfg, { emailRaw: email, code: requested.code, ip: randomTestIp() });
    if (redeemed.kind !== "ok") throw new Error("unexpected redeem outcome");

    const sessionToken = generateSessionToken();
    const begin = await beginTicketSession(db, cfg, { scenario: "shop", ticketToken: redeemed.ticketToken, clientIp: "127.0.0.1", sessionTokenHash: hashToken(sessionToken), mode: "dry" });
    if (!begin.ok) throw new Error("unexpected begin outcome");
    // "aktiv" (nicht nur preparing) und mit startedAt, damit settleTicketConsumption eine reale Dauer abrechnet.
    const startedAt = new Date(Date.now() - 30_000);
    await db.update(sessions).set({ state: "active", startedAt }).where(eq(sessions.id, begin.sessionId));

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (typeof address !== "object" || address === null) throw new Error("Server-Adresse nicht verfügbar");
    const port = address.port;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const sseResponse = await fetch(`http://127.0.0.1:${port}/api/session/${begin.sessionId}/events?token=${sessionToken}`, { signal: controller.signal });
    expect(sseResponse.status).toBe(200);
    const reader = sseResponse.body!.getReader();
    const decoder = new TextDecoder();

    const stopRes = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "emergency-stop test: activate" }, headers });
    expect(stopRes.statusCode).toBe(200);
    expect(stopRes.json()).toMatchObject({ ok: true, alreadyActive: false });
    expect(stopRes.json().terminatedSessions).toBeGreaterThanOrEqual(1);

    let received = "";
    let frames: Array<{ id?: string; event?: string; data: unknown }> = [];
    while (!frames.some((f) => f.event === "session.terminated")) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
      frames = parseSseFrames(received);
    }
    controller.abort();
    clearTimeout(timeout);
    const terminatedFrame = frames.find((f) => f.event === "session.terminated");
    expect(terminatedFrame?.data).toEqual({ reason: "emergency_stop" });

    const [sessionAfter] = await db.select().from(sessions).where(eq(sessions.id, begin.sessionId)).limit(1);
    expect(sessionAfter?.state).toBe("ended");
    expect(sessionAfter?.endedAt).not.toBeNull();

    const [ticketAfter] = await db.select().from(tickets).where(eq(tickets.id, requested.ticketId)).limit(1);
    expect(ticketAfter?.consumedSeconds).toBeGreaterThanOrEqual(29);
    expect(ticketAfter?.consumedSeconds).toBeLessThanOrEqual(35);

    const toolRes = await app.inject({ method: "POST", url: "/api/tools/shop/check-stock", payload: { session_token: sessionToken, query: "Stuhl" } });
    expect(toolRes.statusCode).toBe(503);
    expect(toolRes.json().error.code).toBe("emergency_stop");

    const modeRes = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(modeRes.json().maintenance).toBe(true);

    const releaseRes = await app.inject({ method: "POST", url: "/api/admin/emergency-stop/release", payload: { reason: "emergency-stop test: release" }, headers });
    expect(releaseRes.statusCode).toBe(200);
    expect(releaseRes.json()).toMatchObject({ ok: true, wasActive: true });

    const modeAfterRelease = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(modeAfterRelease.json().maintenance).toBe(false);

    await app.close();
    await close();
  }, 15_000);

  it("is idempotent: activating twice reports alreadyActive on the second call and does not double-terminate", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const first = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "idempotency test: first" }, headers });
    expect(first.json().alreadyActive).toBe(false);

    const second = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "idempotency test: second" }, headers });
    expect(second.json().alreadyActive).toBe(true);
    expect(second.json().terminatedSessions).toBe(0);

    await app.inject({ method: "POST", url: "/api/admin/emergency-stop/release", payload: { reason: "idempotency test: cleanup release" }, headers });

    await app.close();
    await close();
  });
});
