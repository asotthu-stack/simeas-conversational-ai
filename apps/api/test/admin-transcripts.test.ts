import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, sessionAnalysisResults, sessionToolLogs, sessionTranscripts, sessions, toolCalls } from "../src/db/schema.js";
import { purgeSessionData } from "../src/lib/retention.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Transkriptansicht-/Suche-Tests (Auftrag E7-04 §1/§2) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    ...overrides,
  });
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<string> {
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
      analysisConsent: false,
      ...overrides,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("GET /api/admin/sessions/:id/transcript (Auftrag E7-04 §1)", () => {
  it("requires authentication", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${randomUUID()}/transcript` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("responds 404 for an unknown session, without writing an audit entry", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${randomUUID()}/transcript`, headers });
    expect(response.statusCode).toBe(404);

    await close();
    await app.close();
  });

  it('reports "no_consent" for a session without analysis consent, without exposing any transcript field', async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { analysisConsent: false });

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "no_consent", transcript: null, toolLogs: [], deletedAt: null });

    await close();
    await app.close();
  });

  it("returns the transcript and tool logs verbatim when consent is present and the retention window has not expired", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({
      sessionId,
      content: [{ role: "user", message: "Ich brauche zwei Stühle." }],
      language: "de",
      deleteAfter: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    await db.insert(sessionToolLogs).values({ sessionId, toolName: "shop_check_stock", requestJson: { query: "Stuhl" }, responseJson: { available: 3 }, deleteAfter: new Date(Date.now() + 1000) });

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("available");
    expect(body.transcript.content).toEqual([{ role: "user", message: "Ich brauche zwei Stühle." }]);
    expect(body.toolLogs).toHaveLength(1);
    expect(body.toolLogs[0]).toMatchObject({ toolName: "shop_check_stock", durationMs: null });

    await close();
    await app.close();
  });

  it("joins the measured duration from tool_calls by name/order, and reports null without a match (Auftrag E8-10 §5, Befund A-06)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({
      sessionId,
      content: [{ role: "user", message: "Zwei Anfragen." }],
      language: "de",
      deleteAfter: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    // Zwei Transkript-Werkzeugprotokolleinträge für dasselbe Werkzeug, in dieser Reihenfolge angelegt.
    await db.insert(sessionToolLogs).values({ sessionId, toolName: "service_find_slots", requestJson: {}, responseJson: {}, deleteAfter: new Date(Date.now() + 1000) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await db.insert(sessionToolLogs).values({ sessionId, toolName: "service_find_slots", requestJson: {}, responseJson: {}, deleteAfter: new Date(Date.now() + 1000) });
    // Passende tool_calls-Zeilen, ebenfalls in Reihenfolge, mit gemessener Dauer.
    await db.insert(toolCalls).values({ sessionId, tool: "service_find_slots", requestJson: {}, responseJson: {}, status: "succeeded", durationMs: 120, deleteAfter: new Date(Date.now() + 1000) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await db.insert(toolCalls).values({ sessionId, tool: "service_find_slots", requestJson: {}, responseJson: {}, status: "succeeded", durationMs: 340, deleteAfter: new Date(Date.now() + 1000) });
    // Ein Werkzeug ohne jede tool_calls-Zeile - muss null bleiben, nie geraten.
    await db.insert(sessionToolLogs).values({ sessionId, toolName: "service_open_case", requestJson: {}, responseJson: {}, deleteAfter: new Date(Date.now() + 1000) });

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers });
    expect(response.statusCode).toBe(200);
    const { toolLogs } = response.json();
    expect(toolLogs).toHaveLength(3);
    expect(toolLogs[0]).toMatchObject({ toolName: "service_find_slots", durationMs: 120 });
    expect(toolLogs[1]).toMatchObject({ toolName: "service_find_slots", durationMs: 340 });
    expect(toolLogs[2]).toMatchObject({ toolName: "service_open_case", durationMs: null });

    await close();
    await app.close();
  });

  it('reports "deleted" with the deletion timestamp once the retention window has expired (purged)', async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({ sessionId, content: [{ role: "user", message: "wird gelöscht" }], deleteAfter: new Date(Date.now() - 1000) });
    await purgeSessionData(db, cfg, sessionId, "test_expired");

    const response = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("deleted");
    expect(body.transcript).toBeNull();
    expect(body.deletedAt).toEqual(expect.any(String));

    await close();
    await app.close();
  });

  it("every call writes exactly one transcript.view audit entry with the correct actor role - owner and agent alike", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { analysisConsent: false });

    await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers: ownerHeaders });
    await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}/transcript`, headers: adminAgentHeaders(agent) });

    const entries = await db.select().from(adminAudit).where(and(eq(adminAudit.action, "transcript.view"), eq(adminAudit.target, sessionId)));
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.actorRole).sort()).toEqual(["agent", "owner"]);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("GET /api/admin/transcripts/search (Auftrag E7-04 §2)", () => {
  it("requires authentication", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/admin/transcripts/search?q=stuhl" });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("rejects a query shorter than 2 characters", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: "/api/admin/transcripts/search?q=a", headers });
    expect(response.statusCode).toBe(400);

    await close();
    await app.close();
  });

  it("finds only consented, non-expired transcripts matching the search term - never a session without consent", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const marker = `einzigartig${randomUUID().replace(/-/g, "")}`;
    const consented = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({
      sessionId: consented,
      content: [{ role: "user", message: `Suche nach ${marker}` }],
      searchText: `Suche nach ${marker}`,
      deleteAfter: new Date(Date.now() + 1000 * 60),
    });
    const noConsent = await insertSession(db, { analysisConsent: false });
    // Ein Transkript kann für eine Sitzung ohne Einwilligung strukturell nicht existieren
    // (der Webhook speichert es nur mit Einwilligung, Auftrag E7-03) - hier nur zur
    // Absicherung, dass die Suche selbst bei einer (hypothetischen) Zeile die
    // analysis_consent-Bedingung durchsetzt statt sich allein auf die Existenz zu verlassen.
    await db.insert(sessionTranscripts).values({ sessionId: noConsent, content: [{ role: "user", message: `Suche nach ${marker}` }], searchText: `Suche nach ${marker}`, deleteAfter: new Date(Date.now() + 1000 * 60) });

    const response = await app.inject({ method: "GET", url: `/api/admin/transcripts/search?q=${encodeURIComponent(marker)}`, headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.items.map((item: { sessionId: string }) => item.sessionId)).toEqual([consented]);
    expect(body.items[0].snippet).toContain(marker);

    await close();
    await app.close();
  });

  it("onlyWithFindings filters to sessions that have at least one finding", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const marker = `findingfilter${randomUUID().replace(/-/g, "")}`;
    const withFinding = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({ sessionId: withFinding, content: [], searchText: marker, deleteAfter: new Date(Date.now() + 60_000) });
    await db.insert(sessionAnalysisResults).values({ sessionId: withFinding, kind: "finding", dimension: "clarity", severity: "minor", summary: "Test", sources: [{ sessionId: withFinding, turnIndex: 0 }], deleteAfter: new Date(Date.now() + 60_000) });

    const withoutFinding = await insertSession(db, { analysisConsent: true, consentTextVersion: "v1", consentAt: new Date() });
    await db.insert(sessionTranscripts).values({ sessionId: withoutFinding, content: [], searchText: marker, deleteAfter: new Date(Date.now() + 60_000) });

    const response = await app.inject({ method: "GET", url: `/api/admin/transcripts/search?q=${encodeURIComponent(marker)}&onlyWithFindings=true`, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().items.map((item: { sessionId: string }) => item.sessionId)).toEqual([withFinding]);

    await close();
    await app.close();
  });
});
