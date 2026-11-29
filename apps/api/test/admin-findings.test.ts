import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, sessionAnalysisResults, sessions } from "../src/db/schema.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Befundansicht-Tests (Auftrag E7-04 §4) werden übersprungen.");
}

/**
 * Testisolation (Auftrag E7-07 §4, PM-Gegenprobe zu E7-06): `simeas_vitest` wird zwischen
 * `test:db`-Läufen nie zurückgesetzt (E7-01d) - ohne Aufräumung sammelten sich hier über einen
 * vollen Lauf 6 `session_analysis_results`-Zeilen an. Ungefährlich (jede Abfrage in dieser
 * Datei filtert auf eine selbst erzeugte `sessionId`, siehe E7-06-Restpunkte.md §2), aber die
 * Tabelle wuchs still mit - dieselbe getrackte Aufräumung wie `admin-analysis.test.ts`
 * (Auftrag E7-06 §2), hier über die von `insertFinding` selbst vergebenen IDs statt über einen
 * Analyseauftrag.
 */
const findingIdsToCleanUp: string[] = [];

afterEach(async () => {
  if (!realDatabaseUrl || findingIdsToCleanUp.length === 0) return;
  const ids = findingIdsToCleanUp.splice(0, findingIdsToCleanUp.length);
  const { db, close } = createDbClient(realDatabaseUrl);
  await db.delete(sessionAnalysisResults).where(inArray(sessionAnalysisResults.id, ids));
  await close();
});

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    ...overrides,
  });
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"]): Promise<string> {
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
  return row.id;
}

async function insertFinding(db: ReturnType<typeof createDbClient>["db"], sessionId: string, overrides: Partial<typeof sessionAnalysisResults.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(sessionAnalysisResults)
    .values({
      sessionId,
      kind: "finding",
      dimension: "clarity",
      severity: "minor",
      summary: "Testbefund",
      sources: [{ sessionId, turnIndex: 0 }],
      status: "open",
      deleteAfter: new Date(Date.now() + 60_000),
      ...overrides,
    })
    .returning({ id: sessionAnalysisResults.id });
  findingIdsToCleanUp.push(row.id);
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("GET /api/admin/findings (Auftrag E7-04 §4)", () => {
  it("requires authentication", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/admin/findings" });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("filters by dimension, severity, sessionId and status", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const matching = await insertFinding(db, sessionId, { dimension: "clarity", severity: "major", status: "open" });
    await insertFinding(db, sessionId, { dimension: "error_handling", severity: "minor", status: "accepted" });

    const response = await app.inject({
      method: "GET",
      url: `/api/admin/findings?dimension=clarity&severity=major&sessionId=${sessionId}&status=open`,
      headers,
    });
    expect(response.statusCode).toBe(200);
    const ids = response.json().items.map((item: { id: string }) => item.id);
    expect(ids).toEqual([matching]);

    await close();
    await app.close();
  });

  it("GET /api/admin/findings/:id returns the finding with its sources", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const id = await insertFinding(db, sessionId, { suggestion: "Kürzer antworten." });

    const response = await app.inject({ method: "GET", url: `/api/admin/findings/${id}`, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id, sessionId, suggestion: "Kürzer antworten.", sources: [{ sessionId, turnIndex: 0 }] });

    await close();
    await app.close();
  });

  it("responds 404 for an unknown finding", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: `/api/admin/findings/${randomUUID()}`, headers });
    expect(response.statusCode).toBe(404);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/admin/findings/:id/status (Auftrag E7-04 §4)", () => {
  it("requires a reason of at least 5 characters", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const id = await insertFinding(db, sessionId);

    const response = await app.inject({ method: "POST", url: `/api/admin/findings/${id}/status`, payload: { status: "accepted", reason: "ok" }, headers });
    expect(response.statusCode).toBe(400);

    await close();
    await app.close();
  });

  it("updates the status, records who/why, and writes exactly one audit entry per change", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const id = await insertFinding(db, sessionId);

    const response = await app.inject({
      method: "POST",
      url: `/api/admin/findings/${id}/status`,
      payload: { status: "accepted", reason: "Befund nachvollziehbar, wird umgesetzt." },
      headers,
    });
    expect(response.statusCode).toBe(200);

    const [row] = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.id, id));
    expect(row.status).toBe("accepted");
    expect(row.statusReason).toBe("Befund nachvollziehbar, wird umgesetzt.");
    expect(row.statusUpdatedAt).not.toBeNull();

    const entries = await db.select().from(adminAudit).where(and(eq(adminAudit.action, "finding.status_update"), eq(adminAudit.target, id)));
    expect(entries).toHaveLength(1);
    expect(entries[0].newValue).toMatchObject({ status: "accepted" });

    await close();
    await app.close();
  });
});
