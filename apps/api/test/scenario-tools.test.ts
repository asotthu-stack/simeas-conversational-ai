import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessionEvents, sessions, toolCalls } from "../src/db/schema.js";
import { emergencyStopGate, activateEmergencyStop } from "../src/lib/admin/emergency.js";
import { registerScenarioTool } from "../src/lib/scenario-tools.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { createTestAgent, resetRuntimeSettings, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Werkzeugrahmen-Tests (Auftrag E8-01 §6) werden übersprungen.");
}

const EchoRequestSchema = z.object({ session_token: z.string().min(1), value: z.string() });

async function insertSession(db: ReturnType<typeof createDbClient>["db"], scenario: string, mode: "dry" | "live" = "dry"): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario,
      mode,
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("registerScenarioTool (Auftrag E8-01 §6)", () => {
  async function buildAppWithEchoTool(cfg: ReturnType<typeof testConfig>, db: ReturnType<typeof createDbClient>["db"], opts: { throwOnValue?: string } = {}) {
    const app = await buildServer(cfg);
    registerScenarioTool(app, { db, config: cfg, gate: emergencyStopGate(db) }, {
      scenario: "support",
      name: "test-echo",
      requestSchema: EchoRequestSchema,
      unavailableResponse: { ok: false as const, error: "tool_unavailable" as const },
      handler: async ({ body }) => {
        if (opts.throwOnValue && body.value === opts.throwOnValue) {
          throw new Error("simulated technical failure");
        }
        return { ok: true as const, echo: body.value };
      },
    });
    return app;
  }

  it("succeeds for a session of the matching scenario, and records a tool_calls entry", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Selbstständig, unabhängig von Zustand aus anderen (sequenziell laufenden) Testdateien:
    // SCENARIOS_ENABLED schaltet "support" nicht standardmäßig frei (DEFAULT_SCENARIOS_ENABLED),
    // und ein andernorts aktiv gelassener Notstopp würde diesen Test sonst falsch interpretieren.
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildAppWithEchoTool(cfg, db);
    const session = await insertSession(db, "support");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "hallo" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, echo: "hallo" });

    const calls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, session.id));
    expect(calls).toHaveLength(1);
    expect(calls[0].status).toBe("succeeded");
    expect(calls[0].tool).toBe("support_test-echo");

    await app.close();
    await close();
  });

  it("rejects a session of a different scenario with 403 scenario_mismatch", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildAppWithEchoTool(cfg, db);
    const session = await insertSession(db, "shop");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "hallo" } });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("scenario_mismatch");

    await app.close();
    await close();
  });

  it("rejects an invalid session token with 401", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildAppWithEchoTool(cfg, db);

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: "not-a-real-token", value: "hallo" } });
    expect(response.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("rejects every scenario tool call with 503 emergency_stop while a notstop is active", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0") });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildAppWithEchoTool(cfg, db);
    const session = await insertSession(db, "support");
    const agent = await createTestAgent(db);

    const stopResult = await activateEmergencyStop(db, cfg, { adminUserId: agent.adminUserId, role: "agent", reason: "test: Werkzeugrahmen-Notstopp" });
    expect(stopResult.alreadyActive).toBe(false);

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "hallo" } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("emergency_stop");

    await import("../src/lib/admin/emergency.js").then(({ releaseEmergencyStop }) => releaseEmergencyStop(db, cfg, { adminUserId: agent.adminUserId, role: "agent", reason: "test: cleanup" }));
    await app.close();
    await close();
  });

  it("rejects a call from a real (live) session for a scenario that is disabled via SCENARIOS_ENABLED with 503 scenario_disabled", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, { support: false });
    const app = await buildAppWithEchoTool(cfg, db);
    // Auftrag E8-04 §1a: eine echte Besuchersitzung (`mode:"live"`, wie `POST /api/session/start`
    // sie immer anlegt) bleibt trotz Dry-Sitzungs-Ausnahme gesperrt.
    const session = await insertSession(db, "support", "live");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "hallo" } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("scenario_disabled");

    await setScenariosEnabled(db, { support: true });
    await app.close();
    await close();
  });

  it("lets a dry session (Selbsttest, Auftrag E8-04 §1a) call a tool even while SCENARIOS_ENABLED is false", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, { support: false });
    const app = await buildAppWithEchoTool(cfg, db);
    const session = await insertSession(db, "support", "dry");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "hallo" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, echo: "hallo" });

    await setScenariosEnabled(db, { support: true });
    await app.close();
    await close();
  });

  it("returns the configured unavailableResponse with HTTP 200 and records a failed WorkflowEvent when the handler throws", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildAppWithEchoTool(cfg, db, { throwOnValue: "boom" });
    const session = await insertSession(db, "support");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/test-echo", payload: { session_token: session.token, value: "boom" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: false, error: "tool_unavailable" });

    const calls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, session.id));
    expect(calls[0].status).toBe("failed");

    const events = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, session.id));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("failed");

    await app.close();
    await close();
  });
});
