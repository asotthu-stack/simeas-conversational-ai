import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Wartung/Szenario-Tests (Auftrag E7-01 §2/§5) werden übersprungen.");
}

/**
 * Der erste Test unten setzt `MAINTENANCE_MODE:true` über einen echten `PATCH`-Aufruf und dreht
 * es nie zurück - das landet in der echten, zwischen Testdateien geteilten `simeas_test`-Datenbank
 * (siehe `test/helpers.ts`), nicht nur im lokalen `cfg` dieser Datei. Ohne Aufräumen am Dateiende
 * würde jeder später (sequenziell, `fileParallelism:false`) laufende Test, der `/api/session/start`
 * oder `/api/ticket/request` erwartungsgemäß erfolgreich aufrufen will, mit 503 "maintenance"
 * abgewiesen.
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
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    // Auftrag E8-01 §1: ohne konfigurierten Agenten scheitert der Sitzungsstart bereits mit
    // 503 "scenario_unavailable", bevor die hier eigentlich geprüfte Wartungssperre greift.
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_maintenance_test",
    ...overrides,
  });
}

describe.skipIf(!realDatabaseUrl)("Wartung übers Admin-Setting (Auftrag E7-01 §2/§3)", () => {
  it("PATCH MAINTENANCE_MODE:true blocks new ticket requests and new session starts, but an already-running session can still be ended normally", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    // Laufende (Dry-)Sitzung anlegen, bevor Wartung aktiv wird.
    const sessionToken = randomUUID();
    const [running] = await db
      .insert(sessions)
      .values({
        env: "test",
        scenario: "shop",
        mode: "dry",
        state: "active",
        sessionTokenHash: hashToken(sessionToken),
        budgetSeconds: 900,
        reservedUntil: new Date(Date.now() + 900_000),
        startedAt: new Date(),
      })
      .returning({ id: sessions.id });

    const patchRes = await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAINTENANCE_MODE", value: true, reason: "maintenance test: activate" }, headers });
    expect(patchRes.statusCode).toBe(200);

    const ticketRes = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email: `maint-${randomUUID()}@example.org`, acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(ticketRes.statusCode).toBe(503);
    expect(ticketRes.json().error.code).toBe("maintenance");

    const startRes = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });
    expect(startRes.statusCode).toBe(503);
    expect(startRes.json().error.code).toBe("maintenance");

    // Die bereits laufende Sitzung ist von der Wartung unberührt - "laufende Gespräche laufen aus"
    // (Konzept §7), sie kann weiterhin regulär beendet werden statt hart abgewürgt zu werden.
    const endRes = await app.inject({ method: "POST", url: `/api/session/${running.id}/end`, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(endRes.statusCode).toBe(200);
    expect(endRes.json().state).toBe("ended");

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Deaktiviertes Szenario -> 503 scenario_disabled (Auftrag E7-01 §2)", () => {
  it("PATCH SCENARIOS_ENABLED.shop:false rejects POST /api/session/start with 503 scenario_disabled", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    try {
      const patchRes = await app.inject({
        method: "PATCH",
        url: "/api/admin/settings",
        payload: { key: "SCENARIOS_ENABLED", value: { shop: false, support: false, hotel: false, techsupport: false }, reason: "scenario disable test" },
        headers,
      });
      expect(patchRes.statusCode).toBe(200);

      const startRes = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });
      expect(startRes.statusCode).toBe(503);
      expect(startRes.json().error.code).toBe("scenario_disabled");
    } finally {
      // Re-enable regardless of outcome - a leftover "shop:false" row would otherwise poison
      // every other test in the shared, never-reset simeas_test database (siehe E6-01 §6.4).
      await app.inject({
        method: "PATCH",
        url: "/api/admin/settings",
        payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: false, hotel: false, techsupport: false }, reason: "scenario re-enable cleanup" },
        headers,
      });
    }

    await app.close();
    await close();
  });
});
