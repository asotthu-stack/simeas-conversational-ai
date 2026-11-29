import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Selbsttest-Tests (Auftrag E7-01e §8) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

// Auftrag E7-01e §8: GET /api/internal/selftest?scenario=admin läuft seit Einführung des
// Agentenzugangs gegen dessen Token statt ein temporäres Inhaberkonto anzulegen (siehe
// routes/internal.ts) - der Aufrufer muss das Token selbst im Header x-simeas-admin-token
// mitgeben (der Serverprozess kann die Tokendatei ~/.simeas/agent-admin.token nicht lesen,
// sie gehört dem Betriebsbenutzer, nicht dem Dienstbenutzer). Der Inhaberzugang wird an keiner Stelle
// berührt (kein Konto wird angelegt oder gelöscht).
describe.skipIf(!realDatabaseUrl)("GET /api/internal/selftest?scenario=admin (Auftrag E7-01e §8)", () => {
  it("skips cleanly with 200 when no agent token header is given", async () => {
    const app = await buildServer(config());

    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=admin" });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { ok: boolean; skipped?: boolean; reason?: string };
    expect(body).toEqual({ ok: true, skipped: true, reason: "kein Agententoken übergeben (Header x-simeas-admin-token fehlt)" });

    await app.close();
  });

  it("runs the full agent lifecycle (overview, settings, maintenance, emergency stop, release) with a valid agent token", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=admin", headers: adminAgentHeaders(agent) });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      ok: boolean;
      role: string;
      steps: {
        overview: { statusCode: number };
        me: { statusCode: number; role: string };
        settingsPatch: { statusCode: number };
        maintenance: { patchStatus: number; modeMaintenance: boolean };
        emergencyStop: { statusCode: number; toolStatusCode: number };
        emergencyRelease: { statusCode: number; modeMaintenance: boolean };
        startAgainPossible: { activeSessionsAfterRelease: number };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.role).toBe("agent");
    expect(body.steps.overview.statusCode).toBe(200);
    expect(body.steps.me.statusCode).toBe(200);
    expect(body.steps.me.role).toBe("agent");
    expect(body.steps.settingsPatch.statusCode).toBe(200);
    expect(body.steps.maintenance.patchStatus).toBe(200);
    expect(body.steps.maintenance.modeMaintenance).toBe(true);
    expect(body.steps.emergencyStop.statusCode).toBe(200);
    expect(body.steps.emergencyStop.toolStatusCode).toBe(503);
    expect(body.steps.emergencyRelease.statusCode).toBe(200);
    expect(body.steps.emergencyRelease.modeMaintenance).toBe(false);
    expect(body.steps.startAgainPossible.activeSessionsAfterRelease).toBe(0);

    await app.close();
    await close();
  });

  it("rejects the selftest agent-token step with a wrong token (proxied 401, not a step failure)", async () => {
    const cfg = config();
    const app = await buildServer(cfg);

    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=admin", headers: { "x-simeas-admin-token": "not-a-real-token" } });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ ok: false, step: "overview" });

    await app.close();
  });
});
