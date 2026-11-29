import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Sitzungsablauf-Tests (Auftrag E4-03, Integration) werden übersprungen.");
}

function stubElevenLabsSuccess(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ...overrides,
  });
}

// Auftrag E4-03: Fehler "abgelaufene Sitzung blockiert neuen Start" - Reproduktion und Fix.
describe.skipIf(!realDatabaseUrl)("POST /api/session/start: abgelaufene und verwaiste Sitzungen (Auftrag E4-03)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("eine abgelaufene aktive Sitzung blockiert den nächsten Start nicht mehr und wird selbst expired", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const remoteAddress = randomTestIp();
    const payload = { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE };

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(first.statusCode).toBe(201);
    const firstId = first.json().sessionId as string;

    // Budget künstlich abgelaufen, wie im gemeldeten Fall (reserved_until liegt in der Vergangenheit).
    await db.update(sessions).set({ reservedUntil: new Date(Date.now() - 1000) }).where(eq(sessions.id, firstId));

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(second.statusCode).toBe(201);

    const [expired] = await db.select({ state: sessions.state }).from(sessions).where(eq(sessions.id, firstId));
    expect(expired?.state).toBe("expired");

    await close();
    await app.close();
  });

  it("eine verwaiste Sitzung (nie per SSE verbunden, älter als 90s) wird beim nächsten Start aborted statt mit 409 abgewiesen", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const remoteAddress = randomTestIp();
    const payload = { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE };

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(first.statusCode).toBe(201);
    const firstId = first.json().sessionId as string;

    // last_seen_at bleibt NULL (kein SSE-Client verbunden); createdAt über die 90s-Karenzzeit hinaus zurückdatiert.
    await db.update(sessions).set({ createdAt: new Date(Date.now() - 91_000) }).where(eq(sessions.id, firstId));

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(second.statusCode).toBe(201);

    const [aborted] = await db.select({ state: sessions.state }).from(sessions).where(eq(sessions.id, firstId));
    expect(aborted?.state).toBe("aborted");

    await close();
    await app.close();
  });

  it("eine lebende Sitzung (aktuelles last_seen_at) blockiert weiterhin mit 409 und liefert expiresAt", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const remoteAddress = randomTestIp();
    const payload = { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE };

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as { sessionId: string; expiresAt: string };

    // Simuliert einen verbundenen SSE-Client (last_seen_at aktuell, kein Verwaisen).
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, firstBody.sessionId));

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(second.statusCode).toBe(409);
    const body = second.json();
    expect(body.error.code).toBe("session_active");
    expect(body.error.expiresAt).toBe(firstBody.expiresAt);

    await close();
    await app.close();
  });
});
