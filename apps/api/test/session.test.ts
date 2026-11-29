import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Sitzungsrouten-Tests (Integration) werden übersprungen.");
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

// TEST_ACCESS_CODE ist ein einziger geteilter Code je Umgebung (Auftrag E4-01 §2);
// jeder Test bekommt hier einen eigenen zufälligen Code, damit parallel laufende
// Tests sich nicht über die "eine aktive Sitzung je Testcode"-Regel gegenseitig blockieren.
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

describe.skipIf(!realDatabaseUrl)("POST /api/session/start", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("responds 401 for a wrong test code", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: "definitely-wrong" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_test_code");

    await app.close();
  });

  it("responds 401 when no test code is configured on the server", async () => {
    const unconfigured = await buildServer(config({ TEST_ACCESS_CODE: undefined }));
    const response = await unconfigured.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: "anything" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_test_code");

    await unconfigured.close();
  });

  it("responds 503 in prod (kein öffentlicher Ticketweg)", async () => {
    // Auftrag E12-04b §1: shop ist in prod ohne eigenen _PROD-Agenten unkonfiguriert
    // (scenario_unavailable) - dieser Test prüft gezielt den Ticketweg, deshalb hier mit
    // gesetztem ELEVENLABS_AGENT_ID_SHOP_PROD, damit die Prüfung den vorgelagerten
    // Agenten-Check passiert und tatsächlich bei "kein öffentlicher Ticketweg" landet.
    const cfg = config({ SIMEAS_ENV: "prod", ELEVENLABS_AGENT_ID_SHOP_PROD: "agent_shop_prod_test" });
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("ticket_pending");

    await app.close();
  });

  // Auftrag E6-01 §6/Konzept §12: Wartung/Kapazität wirken auch auf den Testcode-Weg.
  it("responds 503 maintenance for the testCode path too when MAINTENANCE_MODE is on", async () => {
    // Auftrag E7-01 §2: eine liegen gebliebene runtime_settings-Zeile (z. B. vom
    // admin-Selbsttest) würde config.MAINTENANCE_MODE sonst überschreiben.
    const { db: cleanupDb, close: closeCleanupDb } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(cleanupDb);
    await closeCleanupDb();

    const cfg = config({ MAINTENANCE_MODE: true });
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("maintenance");

    await app.close();
  });

  it("responds 503 capacity for the testCode path too once MAX_CONCURRENT_SESSIONS is reached", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const [{ count: baseline }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
    const maxConcurrent = Number(baseline) + 1;

    const blockerCfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const blockerApp = await buildServer(blockerCfg);
    const blocker = await blockerApp.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: blockerCfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    expect(blocker.statusCode).toBe(201);

    const cfg = config({ MAX_CONCURRENT_SESSIONS: maxConcurrent });
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("capacity");

    const blockerBody = blocker.json() as { sessionId: string; sessionToken: string };
    await blockerApp.inject({ method: "POST", url: `/api/session/${blockerBody.sessionId}/end`, headers: { authorization: `Bearer ${blockerBody.sessionToken}` } });

    await close();
    await app.close();
    await blockerApp.close();
  });

  it("issues a session with a conversation token on success", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toMatchObject({
      conversationToken: "conv-token-123",
      agentId: "agent_shop_test",
      budgetSeconds: 900,
    });
    expect(typeof body.sessionId).toBe("string");
    expect(typeof body.sessionToken).toBe("string");
    expect(body.sessionToken.length).toBeGreaterThanOrEqual(64);

    await app.close();
  });

  it("forces analysisConsent to false on the testCode path when QUALITY_ANALYSIS_MODE is off (Auftrag E9-02 §B3)", async () => {
    stubElevenLabsSuccess();
    const cfg = config({ QUALITY_ANALYSIS_MODE: "off" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Auftrag E7-01 §2: eine liegen gebliebene runtime_settings-Zeile würde config.QUALITY_ANALYSIS_MODE sonst überschreiben.
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, analysisConsent: true },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(false);
    expect(session?.consentTextVersion).toBeNull();
    expect(session?.consentAt).toBeNull();

    await close();
    await app.close();
  });

  it("stores analysisConsent:true on the testCode path when QUALITY_ANALYSIS_MODE is claude_api (Auftrag E9-02 §B3)", async () => {
    stubElevenLabsSuccess();
    const cfg = config({ QUALITY_ANALYSIS_MODE: "claude_api" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, analysisConsent: true },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(true);

    await close();
    await app.close();
  });

  it("rejects a second concurrent session for the same test code (different IP) with 409", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const payload = { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE };

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress: randomTestIp() });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress: randomTestIp() });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("session_active");

    await app.close();
  });

  it("rejects a second concurrent session for the same client IP with 409", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const remoteAddress = randomTestIp();
    const payload = { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE };

    const first = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({ method: "POST", url: "/api/session/start", payload, remoteAddress });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("session_active");

    await app.close();
  });

  it("aborts the session and responds 502 when ElevenLabs is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe("elevenlabs_unreachable");

    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("session lifecycle (GET /api/session/:id, POST /:id/end)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function startSession() {
    stubElevenLabsSuccess();
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    return { app, body: response.json() as { sessionId: string; sessionToken: string } };
  }

  it("reports the remaining budget for an active session", async () => {
    const { app, body } = await startSession();
    const response = await app.inject({ method: "GET", url: `/api/session/${body.sessionId}` });

    expect(response.statusCode).toBe(200);
    const state = response.json();
    expect(state.state).toBe("active");
    expect(state.remainingSeconds).toBeGreaterThan(0);
    expect(state.remainingSeconds).toBeLessThanOrEqual(900);

    await app.close();
  });

  it("rejects /end without a bearer token", async () => {
    const { app, body } = await startSession();
    const response = await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end` });

    expect(response.statusCode).toBe(401);

    await app.close();
  });

  it("rejects /end with a wrong token", async () => {
    const { app, body } = await startSession();
    const response = await app.inject({
      method: "POST",
      url: `/api/session/${body.sessionId}/end`,
      headers: { authorization: "Bearer not-the-real-token" },
    });

    expect(response.statusCode).toBe(401);

    await app.close();
  });

  it("ends the session with the correct token", async () => {
    const { app, body } = await startSession();
    const response = await app.inject({
      method: "POST",
      url: `/api/session/${body.sessionId}/end`,
      headers: { authorization: `Bearer ${body.sessionToken}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().state).toBe("ended");

    await app.close();
  });
});
