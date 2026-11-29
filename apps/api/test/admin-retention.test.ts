import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { dataDeletionLog, sessionTranscripts, sessions } from "../src/db/schema.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, testConfig } from "./helpers.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Retention-API-Tests (Auftrag E7-03 §6) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    ...overrides,
  });
}

async function insertConsentedSession(db: ReturnType<typeof createDbClient>["db"]): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "ended",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      endedAt: new Date(),
      analysisConsent: true,
      consentTextVersion: "v1",
      consentAt: new Date(),
    })
    .returning({ id: sessions.id });
  await db.insert(sessionTranscripts).values({ sessionId: row.id, content: [{ role: "agent", message: "vertraulicher Inhalt, darf nicht in der Admin-Antwort auftauchen" }], deleteAfter: new Date(Date.now() + 1000) });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("Admin-Retention-API (Auftrag E7-03 §6)", () => {
  it("GET /api/admin/sessions/:id/data requires authentication", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${randomUUID()}/data` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("GET /api/admin/sessions/:id/data reports presence/frist/consent, never the transcript content itself", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertConsentedSession(db);

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/data`, headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({ sessionId, analysisConsent: true, hasTranscript: true, toolLogCount: 0 });
    expect(body.transcriptDeleteAfter).toEqual(expect.any(String));
    expect(response.body).not.toContain("vertraulicher Inhalt");

    await close();
    await app.close();
  });

  it("GET /api/admin/sessions/:id/data responds 404 for an unknown session", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${randomUUID()}/data`, headers });
    expect(response.statusCode).toBe(404);

    await close();
    await app.close();
  });

  it("POST /api/admin/sessions/:id/purge requires a reason, purges the session and writes an audit entry", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertConsentedSession(db);

    const missingReason = await app.inject({ method: "POST", url: `/api/admin/sessions/${sessionId}/purge`, payload: {}, headers });
    expect(missingReason.statusCode).toBe(400);

    const response = await app.inject({ method: "POST", url: `/api/admin/sessions/${sessionId}/purge`, payload: { reason: "PM-Prüfung E7-03 Selbsttest" }, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);

    const transcripts = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, sessionId));
    expect(transcripts).toHaveLength(0);

    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    expect(deletionLog.length).toBeGreaterThanOrEqual(4);

    await close();
    await app.close();
  });

  it("the agent access can purge and read the overview too (Rechtematrix E7-01e §6)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const sessionId = await insertConsentedSession(db);

    const purgeRes = await app.inject({
      method: "POST",
      url: `/api/admin/sessions/${sessionId}/purge`,
      payload: { reason: "Agentenzugang Selbsttest E7-03" },
      headers: adminAgentHeaders(agent),
    });
    expect(purgeRes.statusCode).toBe(200);

    const overviewRes = await app.inject({ method: "GET", url: "/api/admin/retention", headers: adminAgentHeaders(agent) });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json()).toMatchObject({ transcripts: expect.any(Number), toolLogs: expect.any(Number) });

    await close();
    await app.close();
  });

  it("GET /api/admin/retention reports counts and the last reaper run", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    await insertConsentedSession(db);

    const response = await app.inject({ method: "GET", url: "/api/admin/retention", headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.transcripts).toBeGreaterThanOrEqual(1);
    expect(body).toHaveProperty("oldestDeleteAfter");
    expect(body).toHaveProperty("lastReaperRun");

    await close();
    await app.close();
  });
});
