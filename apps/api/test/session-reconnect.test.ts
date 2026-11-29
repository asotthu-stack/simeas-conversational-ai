import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { dataDeletionLog, sessionReconnectHistory, sessions } from "../src/db/schema.js";
import { expireRetainedData, purgeSessionData } from "../src/lib/retention.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Neuaufbau-Tests (Auftrag E8-14 §2) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", ...overrides });
}

let tokenCounter = 0;
function stubElevenLabsSuccess(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        tokenCounter += 1;
        return new Response(JSON.stringify({ token: `conv-token-${tokenCounter}`, conversation_id: `conv_${tokenCounter}` }), { status: 200 });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      elevenlabsConversationId: "conv_original",
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
      ...overrides,
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/session/:id/reconnect (Auftrag E8-14 §2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requires a session token", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "POST", url: `/api/session/${randomUUID()}/reconnect` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("rejects a session that is not active/connecting with 409 not_active", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertSession(db, { state: "ended", endedAt: new Date() });

    const response = await app.inject({ method: "POST", url: `/api/session/${id}/reconnect`, headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("not_active");

    await app.close();
    await close();
  });

  it("issues a new ElevenLabs conversation, swaps elevenlabs_conversation_id, and records the discarded one in the history table", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertSession(db);

    const response = await app.inject({ method: "POST", url: `/api/session/${id}/reconnect`, headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.reconnectsUsed).toBe(1);
    expect(typeof body.conversationToken).toBe("string");

    const [updated] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    expect(updated?.elevenlabsConversationId).not.toBe("conv_original");
    expect(updated?.reconnectCount).toBe(1);

    const history = await db.select().from(sessionReconnectHistory).where(eq(sessionReconnectHistory.sessionId, id));
    expect(history).toHaveLength(1);
    expect(history[0].previousConversationId).toBe("conv_original");
    expect(history[0].newConversationId).toBe(updated?.elevenlabsConversationId);

    await app.close();
    await close();
  });

  it("rejects a third reconnect attempt with 409 reconnect_limit (höchstens 2 je Sitzung)", async () => {
    stubElevenLabsSuccess();
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { id, token } = await insertSession(db, { reconnectCount: 2 });

    const response = await app.inject({ method: "POST", url: `/api/session/${id}/reconnect`, headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("reconnect_limit");

    await app.close();
    await close();
  });

  it("is deleted immediately by the consent-revocation purge chain and swept by the retention reaper", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { id } = await insertSession(db);
    await db.insert(sessionReconnectHistory).values({ sessionId: id, previousConversationId: "conv_a", newConversationId: "conv_b", deleteAfter: new Date(Date.now() + 86_400_000) });

    await purgeSessionData(db, cfg, id, "consent_revoked_session");
    let remaining = await db.select().from(sessionReconnectHistory).where(eq(sessionReconnectHistory.sessionId, id));
    expect(remaining).toHaveLength(0);
    const domainLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, id));
    expect(domainLog.some((row) => row.target === "domain" && row.detail?.includes("Neuaufbau-Historie"))).toBe(true);

    const { id: id2 } = await insertSession(db);
    await db.insert(sessionReconnectHistory).values({ sessionId: id2, previousConversationId: "conv_c", newConversationId: "conv_d", deleteAfter: new Date(Date.now() - 1000) });
    const result = await expireRetainedData(db, cfg);
    expect(result.reconnectHistoryPurged).toBeGreaterThanOrEqual(1);
    remaining = await db.select().from(sessionReconnectHistory).where(eq(sessionReconnectHistory.sessionId, id2));
    expect(remaining).toHaveLength(0);

    await close();
  });
});
