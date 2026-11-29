import { randomUUID } from "node:crypto";
import { CONSENT_TEXT_VERSION } from "@simeas/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { dataDeletionLog, sessionToolLogs, sessionTranscripts, sessions } from "../src/db/schema.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { redeemTicket, requestTicket } from "../src/lib/tickets.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Einwilligungs-/Widerrufstests (Auftrag E7-03 §1/§3) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, TICKET_PEPPER: `pepper-${randomUUID()}`, ...overrides });
}

function uniqueEmail(): string {
  return `consent-${randomUUID()}@example.org`;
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

async function issueAndRedeem(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>, db: ReturnType<typeof createDbClient>["db"]) {
  const email = uniqueEmail();
  const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
  if (requested.kind !== "issued") throw new Error(`unexpected outcome: ${requested.kind}`);
  const redeemed = await redeemTicket(db, cfg, { emailRaw: email, code: requested.code, ip: randomTestIp() });
  if (redeemed.kind !== "ok") throw new Error(`unexpected redeem outcome: ${redeemed.kind}`);
  return { ticketId: requested.ticketId, ticketToken: redeemed.ticketToken };
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      ...overrides,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("POST /api/session/start – analysisConsent (Auftrag E7-03 §1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stamps analysisConsent/consentTextVersion/consentAt on the session when the visitor opted in (mode claude_api)", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", QUALITY_ANALYSIS_MODE: "claude_api" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Auftrag E7-01 §2: eine liegen gebliebene runtime_settings-Zeile würde config.QUALITY_ANALYSIS_MODE sonst überschreiben.
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken, analysisConsent: true }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(true);
    expect(session?.consentTextVersion).toBe(CONSENT_TEXT_VERSION);
    expect(session?.consentAt).toBeInstanceOf(Date);

    await close();
    await app.close();
  });

  it("stamps the English consent version when the client sends it (Auftrag E10-01c Teil C2)", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", QUALITY_ANALYSIS_MODE: "claude_api" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", ticketToken, analysisConsent: true, consentTextVersion: "v2-en" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.consentTextVersion).toBe("v2-en");

    await close();
    await app.close();
  });

  // Auftrag E11-01b §1: analog, aber Ungarisch (v2-hu).
  it("stamps the Hungarian consent version when the client sends it (Auftrag E11-01b §1)", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", QUALITY_ANALYSIS_MODE: "claude_api" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", ticketToken, analysisConsent: true, consentTextVersion: "v2-hu" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.consentTextVersion).toBe("v2-hu");

    await close();
    await app.close();
  });

  it("rejects an unknown consentTextVersion with 400 (Auftrag E10-01c Teil C2: nur erlaubte Werte)", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", QUALITY_ANALYSIS_MODE: "claude_api" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", ticketToken, analysisConsent: true, consentTextVersion: "v99-fr" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(400);

    await close();
    await app.close();
  });

  it("defaults to no consent (false, no version/timestamp) when analysisConsent is omitted", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test" });
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(false);
    expect(session?.consentTextVersion).toBeNull();
    expect(session?.consentAt).toBeNull();

    await close();
    await app.close();
  });

  it("forces analysisConsent to false when QUALITY_ANALYSIS_MODE is off, even though the visitor opted in (Auftrag E9-02 §B3)", async () => {
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test", QUALITY_ANALYSIS_MODE: "off" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    stubElevenLabsSuccess();
    const { ticketToken } = await issueAndRedeem(app, cfg, db);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken, analysisConsent: true }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(201);
    const sessionId = response.json().sessionId as string;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(false);
    expect(session?.consentTextVersion).toBeNull();
    expect(session?.consentAt).toBeNull();

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("Widerruf der Einwilligung (Auftrag E7-03 §3)", () => {
  it("POST /api/session/:id/consent revokes consent and purges already-stored data immediately", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionToken = generateSessionToken();
    const sessionId = await insertSession(db, {
      sessionTokenHash: hashToken(sessionToken),
      analysisConsent: true,
      consentTextVersion: CONSENT_TEXT_VERSION,
      consentAt: new Date(),
    });
    await db.insert(sessionTranscripts).values({ sessionId, content: [{ role: "agent", message: "hallo" }], deleteAfter: new Date(Date.now() + 1000) });
    await db.insert(sessionToolLogs).values({ sessionId, toolName: "shop_check_stock", requestJson: { query: "Stuhl" }, deleteAfter: new Date(Date.now() + 1000) });

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/consent`, payload: { analysisConsent: false }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(false);

    const transcripts = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, sessionId));
    const toolLogs = await db.select().from(sessionToolLogs).where(eq(sessionToolLogs.sessionId, sessionId));
    expect(transcripts).toHaveLength(0);
    expect(toolLogs).toHaveLength(0);

    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    const targets = deletionLog.map((row) => row.target).sort();
    // Auftrag E8-10 §2 (Befund A-02): zusätzlicher Zielort "domain" (Service-/Technik-/
    // Hotel-/Kalender-Fachdaten der Sitzung).
    expect(targets).toEqual(["call_report", "derived", "domain", "elevenlabs", "local", "n8n"]);

    await close();
    await app.close();
  });

  it("POST /api/session/:id/consent with a wrong session token responds 401 and changes nothing", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { analysisConsent: true, consentTextVersion: CONSENT_TEXT_VERSION, consentAt: new Date() });

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/consent`, payload: { analysisConsent: false }, headers: { authorization: "Bearer wrong-token" } });
    expect(response.statusCode).toBe(401);

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.analysisConsent).toBe(true);

    await close();
    await app.close();
  });

  it("POST /api/ticket/consent/revoke purges every session of the ticket, not just the latest", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { ticketId, ticketToken } = await issueAndRedeem(app, cfg, db);

    const session1 = await insertSession(db, { ticketId, state: "ended", endedAt: new Date(), analysisConsent: true, consentTextVersion: CONSENT_TEXT_VERSION, consentAt: new Date() });
    const session2 = await insertSession(db, { ticketId, state: "ended", endedAt: new Date(), analysisConsent: true, consentTextVersion: CONSENT_TEXT_VERSION, consentAt: new Date() });
    await db.insert(sessionTranscripts).values({ sessionId: session1, content: [{ role: "agent", message: "eins" }], deleteAfter: new Date(Date.now() + 1000) });
    await db.insert(sessionTranscripts).values({ sessionId: session2, content: [{ role: "agent", message: "zwei" }], deleteAfter: new Date(Date.now() + 1000) });

    const response = await app.inject({ method: "POST", url: "/api/ticket/consent/revoke", headers: { authorization: `Bearer ${ticketToken}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, sessionsAffected: 2 });

    const [row1] = await db.select().from(sessions).where(eq(sessions.id, session1)).limit(1);
    const [row2] = await db.select().from(sessions).where(eq(sessions.id, session2)).limit(1);
    expect(row1?.analysisConsent).toBe(false);
    expect(row2?.analysisConsent).toBe(false);

    const remaining = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, session1));
    const remaining2 = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, session2));
    expect(remaining).toHaveLength(0);
    expect(remaining2).toHaveLength(0);

    await close();
    await app.close();
  });

  it("POST /api/ticket/consent/revoke with an invalid ticket token responds 401 ticket_invalid", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({ method: "POST", url: "/api/ticket/consent/revoke", headers: { authorization: "Bearer not-a-real-ticket-token" } });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("ticket_invalid");
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("Sitzungstoken bleibt aus jeder Antwort heraus (Auftrag E7-03 §8)", () => {
  it("no session/ticket route response contains a raw token field", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionToken = generateSessionToken();
    const sessionId = await insertSession(db, { sessionTokenHash: hashToken(sessionToken), analysisConsent: true, consentTextVersion: CONSENT_TEXT_VERSION, consentAt: new Date() });

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/consent`, payload: { analysisConsent: false }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(response.body).not.toContain(sessionToken);
    expect(Object.keys(response.json())).toEqual(["ok"]);

    await close();
    await app.close();
  });
});
