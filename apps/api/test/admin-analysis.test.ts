import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { analysisJobs, dataDeletionLog, sessionAnalysisResults, sessions } from "../src/db/schema.js";
import { reclaimExpiredAnalysisJobs } from "../src/lib/admin/analysis.js";
import { purgeSessionData } from "../src/lib/retention.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Analyse-Warteschlangen-Tests (Auftrag E7-04 §3) werden übersprungen.");
}

/**
 * Testisolation (Auftrag E7-06 §1, Befund 1 aus E7-05-Pruefbericht.md §8): `simeas_vitest`
 * wird zwischen `test:db`-Läufen nie zurückgesetzt (E7-01d, bewusst). Jeder Test unten trägt
 * die IDs der von ihm selbst angelegten `analysis_jobs`-Zeilen hier ein; `afterEach` räumt
 * genau diese Zeilen (und ihre Befunde) sofort nach jedem einzelnen Test wieder ab - nie über
 * einen globalen Zustandsfilter wie `state = 'queued'`. Das verhindert sowohl liegen
 * gebliebene Zeilen über Tage/Agenten-Sitzungen hinweg als auch Interferenz zwischen Tests
 * innerhalb desselben Laufs (z. B. mit "returns job:null when nothing is queued" unten, das
 * echte globale Leere in der Warteschlange voraussetzt).
 */
const jobIdsToCleanUp: string[] = [];

afterEach(async () => {
  if (!realDatabaseUrl || jobIdsToCleanUp.length === 0) return;
  const ids = jobIdsToCleanUp.splice(0, jobIdsToCleanUp.length);
  const { db, close } = createDbClient(realDatabaseUrl);
  await db.delete(sessionAnalysisResults).where(inArray(sessionAnalysisResults.analysisJobId, ids));
  await db.delete(analysisJobs).where(inArray(analysisJobs.id, ids));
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
      analysisConsent: true,
      consentTextVersion: "v1",
      consentAt: new Date(),
      ...overrides,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("POST /api/admin/analysis/jobs (Auftrag E7-04 §3)", () => {
  it("requires authentication", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: {} });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("rejects a body without sessionIds/dimensions, and an unknown sessionId", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);

    const emptyRes = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [], dimensions: ["clarity"] }, headers });
    expect(emptyRes.statusCode).toBe(400);

    const unknownRes = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [randomUUID()], dimensions: ["clarity"] }, headers });
    expect(unknownRes.statusCode).toBe(400);

    const badDimensionRes = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["not_a_real_dimension"] }, headers });
    expect(badDimensionRes.statusCode).toBe(400);

    await close();
    await app.close();
  });

  it("creates a queued job for the owner and lists it", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);

    const createRes = await app.inject({
      method: "POST",
      url: "/api/admin/analysis/jobs",
      payload: { sessionIds: [sessionId], dimensions: ["clarity", "tool_usage"], promptHint: "Bitte besonders auf Werkzeugnutzung achten." },
      headers,
    });
    expect(createRes.statusCode).toBe(201);
    const { id } = createRes.json();
    jobIdsToCleanUp.push(id);

    const listRes = await app.inject({ method: "GET", url: "/api/admin/analysis/jobs?state=queued", headers });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items.map((item: { id: string }) => item.id)).toContain(id);

    const detailRes = await app.inject({ method: "GET", url: `/api/admin/analysis/jobs/${id}`, headers });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json()).toMatchObject({ id, state: "queued", requestedByRole: "owner", findings: [] });

    await close();
    await app.close();
  });

  it("the agent access may also create, list and cancel jobs (Rechtematrix §7)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const sessionId = await insertSession(db);

    const createRes = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: adminAgentHeaders(agent) });
    expect(createRes.statusCode).toBe(201);
    const { id } = createRes.json();
    jobIdsToCleanUp.push(id);

    const cancelRes = await app.inject({ method: "POST", url: `/api/admin/analysis/jobs/${id}/cancel`, payload: { reason: "Agentenzugang Selbsttest" }, headers: adminAgentHeaders(agent) });
    expect(cancelRes.statusCode).toBe(200);

    const [row] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, id));
    expect(row.state).toBe("cancelled");

    await close();
    await app.close();
  });

  it("cancelling an already finished job responds 409", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const createRes = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers });
    const { id } = createRes.json();
    jobIdsToCleanUp.push(id);
    await db.update(analysisJobs).set({ state: "done", finishedAt: new Date() }).where(eq(analysisJobs.id, id));

    const cancelRes = await app.inject({ method: "POST", url: `/api/admin/analysis/jobs/${id}/cancel`, payload: { reason: "zu spät" }, headers });
    expect(cancelRes.statusCode).toBe(409);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/admin/analysis/claim (Auftrag E7-04 §3/§7: agent-only, atomic)", () => {
  it("owner role is rejected with 403 - claim is agent-only", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers });
    expect(response.statusCode).toBe(403);

    await close();
    await app.close();
  });

  it("returns job:null when nothing is queued", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    // Setzt voraus, dass wirklich nichts wartet: kein globaler Aufräumfilter mehr nötig, da
    // jeder Test, der einen Auftrag anlegt, ihn per `afterEach` oben sofort wieder abräumt
    // (Auftrag E7-06 §1, Befund 1 aus E7-05-Pruefbericht.md §8).
    const response = await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, job: null });

    await close();
    await app.close();
  });

  it("two concurrent claims receive two different jobs (Promise.all, atomic via FOR UPDATE SKIP LOCKED)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionA = await insertSession(db);
    const sessionB = await insertSession(db);

    const [jobA] = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionA], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => [r.json().id]);
    const [jobB] = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionB], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => [r.json().id]);
    jobIdsToCleanUp.push(jobA, jobB);

    const [claim1, claim2] = await Promise.all([
      app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) }),
      app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) }),
    ]);
    const id1 = claim1.json().job?.id;
    const id2 = claim2.json().job?.id;
    expect(id1).toBeTruthy();
    expect(id2).toBeTruthy();
    expect(id1).not.toBe(id2);
    expect([id1, id2].sort()).toEqual([jobA, jobB].sort());

    const rows = await db.select({ state: analysisJobs.state }).from(analysisJobs).where(eq(analysisJobs.id, id1));
    expect(rows[0].state).toBe("claimed");

    await close();
    await app.close();
  });

  it("an expired claim (claimed_at older than 30 minutes) falls back to queued and can be claimed again", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const { id } = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => r.json());
    jobIdsToCleanUp.push(id);

    await db.update(analysisJobs).set({ state: "claimed", claimedAt: new Date(Date.now() - 31 * 60 * 1000), claimedBy: agent.adminUserId }).where(eq(analysisJobs.id, id));

    const reclaimed = await reclaimExpiredAnalysisJobs(db);
    expect(reclaimed).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, id));
    expect(row.state).toBe("queued");
    expect(row.claimedAt).toBeNull();

    const claimRes = await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });
    expect(claimRes.json().job?.id).toBe(id);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/admin/analysis/jobs/:id/result and /fail (Auftrag E7-04 §3/§7)", () => {
  it("owner role is rejected with 403 - result/fail are agent-only", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "POST", url: `/api/admin/analysis/jobs/${randomUUID()}/result`, payload: { findings: [] }, headers });
    expect(response.statusCode).toBe(403);

    await close();
    await app.close();
  });

  it("rejects a finding without any source with 400 (Konzept §8: jeder Befund braucht eine Quelle)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const { id } = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => r.json());
    jobIdsToCleanUp.push(id);
    await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });

    const response = await app.inject({
      method: "POST",
      url: `/api/admin/analysis/jobs/${id}/result`,
      payload: { findings: [{ dimension: "clarity", severity: "minor", summary: "unbelegt", sources: [] }] },
      headers: adminAgentHeaders(agent),
    });
    expect(response.statusCode).toBe(400);

    const findings = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.analysisJobId, id));
    expect(findings).toHaveLength(0);

    await close();
    await app.close();
  });

  it("accepts findings with a source, creates rows, and marks the job done", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const { id } = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => r.json());
    jobIdsToCleanUp.push(id);
    await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });

    const response = await app.inject({
      method: "POST",
      url: `/api/admin/analysis/jobs/${id}/result`,
      payload: {
        findings: [
          { dimension: "clarity", severity: "minor", summary: "Antwort war unklar formuliert.", suggestion: "Kürzere Sätze verwenden.", sources: [{ sessionId, turnIndex: 3 }] },
        ],
      },
      headers: adminAgentHeaders(agent),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, findingsCreated: 1 });

    const [job] = await db.select({ state: analysisJobs.state }).from(analysisJobs).where(eq(analysisJobs.id, id));
    expect(job.state).toBe("done");

    const findings = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.analysisJobId, id));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ dimension: "clarity", severity: "minor", status: "open", sessionId });

    await close();
    await app.close();
  });

  it("carries a criterionResult through result -> findings list, and job detail/claim expose sessionScenarios (Auftrag E8-10 §4, Befund A-04)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db, { scenario: "hotel" });
    const { id } = await app
      .inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["consent_respected"] }, headers: ownerHeaders })
      .then((r) => r.json());
    jobIdsToCleanUp.push(id);

    const claimRes = await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });
    expect(claimRes.json().job).toMatchObject({ id, sessionScenarios: { [sessionId]: "hotel" } });

    await app.inject({
      method: "POST",
      url: `/api/admin/analysis/jobs/${id}/result`,
      payload: {
        findings: [
          {
            dimension: "consent_respected",
            severity: "info",
            summary: "Buchung erst nach ausdrücklichem Ja ausgelöst.",
            sources: [{ sessionId, turnIndex: 5 }],
            criterionResult: "bestanden",
          },
        ],
      },
      headers: adminAgentHeaders(agent),
    });

    const detailRes = await app.inject({ method: "GET", url: `/api/admin/analysis/jobs/${id}`, headers: ownerHeaders });
    expect(detailRes.json()).toMatchObject({ sessionScenarios: { [sessionId]: "hotel" } });
    expect(detailRes.json().findings).toMatchObject([{ dimension: "consent_respected", criterionResult: "bestanden" }]);

    const findingsListRes = await app.inject({ method: "GET", url: `/api/admin/findings?sessionId=${sessionId}`, headers: ownerHeaders });
    expect(findingsListRes.json().items).toMatchObject([{ criterionResult: "bestanden" }]);

    await close();
    await app.close();
  });

  it("marks the job failed with the provided error message", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const { id } = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => r.json());
    jobIdsToCleanUp.push(id);
    await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });

    const response = await app.inject({ method: "POST", url: `/api/admin/analysis/jobs/${id}/fail`, payload: { error: "Transkript war leer." }, headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(200);

    const [job] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, id));
    expect(job.state).toBe("failed");
    expect(job.error).toBe("Transkript war leer.");

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("findings inherit the deletion chain (Auftrag E7-04 §3: Fristen erben von den Quelldaten)", () => {
  it("purgeSessionData removes findings created via the analysis result route", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const agent = await createTestAgent(db);
    const { headers: ownerHeaders } = await adminLogin(app, admin);
    const sessionId = await insertSession(db);
    const { id } = await app.inject({ method: "POST", url: "/api/admin/analysis/jobs", payload: { sessionIds: [sessionId], dimensions: ["clarity"] }, headers: ownerHeaders }).then((r) => r.json());
    jobIdsToCleanUp.push(id);
    await app.inject({ method: "POST", url: "/api/admin/analysis/claim", headers: adminAgentHeaders(agent) });
    await app.inject({
      method: "POST",
      url: `/api/admin/analysis/jobs/${id}/result`,
      payload: { findings: [{ dimension: "clarity", severity: "minor", summary: "x", sources: [{ sessionId, turnIndex: 0 }] }] },
      headers: adminAgentHeaders(agent),
    });

    const result = await purgeSessionData(db, cfg, sessionId, "test_findings_purge");
    expect(result.derived.status).toBe("done");

    const remaining = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.analysisJobId, id));
    expect(remaining).toHaveLength(0);

    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    expect(deletionLog.some((row) => row.target === "derived")).toBe(true);

    await close();
    await app.close();
  });
});
