import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Settings-Tests (Auftrag E7-01 §2) werden übersprungen.");
}

/**
 * Mehrere Tests unten ändern global geltende Schlüssel (u. a. `MAX_MINUTES_PER_DAY`,
 * `MAX_MINUTES_PER_MONTH`, `TICKETS_PER_EMAIL_PER_DAY`) über echte `PATCH`-Aufrufe - das landet
 * in der echten, zwischen Testdateien geteilten `simeas_test`-Datenbank (siehe `test/helpers.ts`),
 * nicht nur im lokalen `cfg` dieser Datei. Ohne Aufräumen am Dateiende würde z. B. ein niedriges
 * `MAX_MINUTES_PER_MONTH` jeden später (sequenziell, `fileParallelism:false`) laufenden Test mit
 * 503 "capacity" abweisen, der die tatsächlich aufgelaufene Sitzungsminutensumme der Testdatenbank
 * gegen das Kontingent prüft.
 */
afterAll(async () => {
  if (!realDatabaseUrl) return;
  const { db, close } = createDbClient(realDatabaseUrl);
  await resetRuntimeSettings(db);
  await close();
});

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

describe.skipIf(!realDatabaseUrl)("GET/PATCH /api/admin/settings, GET /api/admin/audit (Auftrag E7-01 §2)", () => {
  it("GET lists every editable key with value/default/source/bounds", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: "/api/admin/settings", headers });
    expect(response.statusCode).toBe(200);
    const { settings } = response.json() as { settings: Array<{ key: string; source: string; value: unknown }> };
    const keys = settings.map((s) => s.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "TICKETS_PER_EMAIL_PER_DAY",
        "TICKETS_PER_DAY_GLOBAL",
        "TICKET_BUDGET_SECONDS",
        "MAX_CONCURRENT_SESSIONS",
        "MAX_MINUTES_PER_DAY",
        "MAX_MINUTES_PER_MONTH",
        "MAINTENANCE_MODE",
        "MAINTENANCE_MESSAGE",
        "SCENARIOS_ENABLED",
      ]),
    );
    expect(settings.every((s) => s.source === "env")).toBe(true);

    await app.close();
    await close();
  });

  it("rejects a PATCH without a reason, and one with a too-short reason", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const noReason = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAINTENANCE_MESSAGE", value: "x" }, headers });
    expect(noReason.statusCode).toBe(400);

    const shortReason = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAINTENANCE_MESSAGE", value: "x", reason: "hi" }, headers });
    expect(shortReason.statusCode).toBe(400);

    await app.close();
    await close();
  });

  it("rejects an unknown key", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "NOT_A_REAL_KEY", value: 1, reason: "should be rejected" }, headers });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("unknown_key");

    await app.close();
    await close();
  });

  it("enforces bounds: TICKETS_PER_EMAIL_PER_DAY only accepts 1-2", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const tooHigh = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "TICKETS_PER_EMAIL_PER_DAY", value: 3, reason: "should be rejected: above bound" }, headers });
    expect(tooHigh.statusCode).toBe(400);
    expect(tooHigh.json().error.code).toBe("invalid_value");

    const valid = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "TICKETS_PER_EMAIL_PER_DAY", value: 2, reason: "valid change within bounds" }, headers });
    expect(valid.statusCode).toBe(200);

    await app.close();
    await close();
  });

  it("enforces bounds: TICKET_BUDGET_SECONDS caps at 900 (Agent-Deckel, ADR-006)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const tooHigh = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "TICKET_BUDGET_SECONDS", value: 901, reason: "should be rejected: exceeds agent cap" }, headers });
    expect(tooHigh.statusCode).toBe(400);

    await app.close();
    await close();
  });

  it("rejects switching QUALITY_ANALYSIS_MODE to claude_api with 409 when ANTHROPIC_API_KEY is not configured (Auftrag E9-02 §B1)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "QUALITY_ANALYSIS_MODE", value: "claude_api", reason: "sollte ohne Key abgelehnt werden" },
      headers,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("analysis_not_configured");

    const modeAfter = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(modeAfter.json()).toMatchObject({ qualityAnalysis: "off" });

    await app.close();
    await close();
  });

  it("accepts switching QUALITY_ANALYSIS_MODE to claude_api once ANTHROPIC_API_KEY is configured (Auftrag E9-02 §B1)", async () => {
    const cfg = config({ ANTHROPIC_API_KEY: "sk-test-not-a-real-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "QUALITY_ANALYSIS_MODE", value: "claude_api", reason: "Key gesetzt, Umschalten erlaubt" },
      headers,
    });
    expect(response.statusCode).toBe(200);

    const modeAfter = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(modeAfter.json()).toMatchObject({ qualityAnalysis: "claude_api" });

    await resetRuntimeSettings(db);
    await app.close();
    await close();
  });

  it("writes an audit entry with old/new value on every successful change", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAX_MINUTES_PER_DAY", value: 42, reason: "audit trail smoke test" },
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, key: "MAX_MINUTES_PER_DAY", newValue: 42 });

    const [entry] = await db
      .select()
      .from(adminAudit)
      .where(and(eq(adminAudit.action, "settings.update"), eq(adminAudit.target, "MAX_MINUTES_PER_DAY")))
      .orderBy(desc(adminAudit.createdAt))
      .limit(1);
    expect(entry).toBeDefined();
    expect(entry.newValue).toBe(42);
    expect(entry.reason).toBe("audit trail smoke test");
    expect(entry.adminUserId).toBe(admin.adminUserId);

    await app.close();
    await close();
  });

  it("the getter cache picks up a DB change within <=5s without an app restart", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const before = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(before.json().maintenanceMessage).toBe("");

    const patchRes = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "Cache-Test-Nachricht", reason: "cache invalidation smoke test" },
      headers,
    });
    expect(patchRes.statusCode).toBe(200);

    // PATCH invalidiert den Cache sofort (siehe setSetting/invalidate) - kein Warten nötig,
    // das beweist bereits "kein Neustart nötig". Der eigentliche <=5s-Anspruch gilt für den
    // Fall einer DB-Änderung AUSSERHALB des Getters (z. B. direktes SQL) - siehe nächster Test.
    const after = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(after.json().maintenanceMessage).toBe("Cache-Test-Nachricht");

    await app.close();
    await close();
  });

  it("a direct DB write (bypassing the app) is reflected after the cache TTL, without an app restart", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);

    const initial = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(initial.json().maintenanceMessage).toBe("");

    const { runtimeSettings } = await import("../src/db/schema.js");
    await db.insert(runtimeSettings).values({ key: "MAINTENANCE_MESSAGE", value: "Direkt-SQL-Wert" });

    // Cache-TTL ist 5s (lib/admin/runtime-settings.ts) - bis zu 5100ms warten reicht sicher.
    await new Promise((resolve) => setTimeout(resolve, 5100));

    const after = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(after.json().maintenanceMessage).toBe("Direkt-SQL-Wert");

    await app.close();
    await close();
  }, 10_000);

  it("GET /api/admin/audit paginates newest-first with a cursor", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    for (let i = 0; i < 3; i++) {
      await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAX_MINUTES_PER_MONTH", value: 1000 + i, reason: `pagination smoke test ${i}` }, headers });
    }

    const firstPage = await app.inject({ method: "GET", url: "/api/admin/audit?limit=2", headers });
    expect(firstPage.statusCode).toBe(200);
    const firstBody = firstPage.json() as { entries: Array<{ createdAt: string }>; nextCursor: string | null };
    expect(firstBody.entries).toHaveLength(2);
    expect(firstBody.nextCursor).toBeTruthy();

    const secondPage = await app.inject({ method: "GET", url: `/api/admin/audit?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor!)}`, headers });
    const secondBody = secondPage.json() as { entries: Array<{ createdAt: string }> };
    expect(new Date(secondBody.entries[0].createdAt).getTime()).toBeLessThan(new Date(firstBody.entries[1].createdAt).getTime());

    await app.close();
    await close();
  });
});
