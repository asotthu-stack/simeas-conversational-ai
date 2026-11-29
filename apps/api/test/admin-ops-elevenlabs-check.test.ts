import { randomUUID } from "node:crypto";
import { AdminOverviewResponseSchema } from "@simeas/shared";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, createTestAgent, resetRuntimeSettings, testConfig } from "./helpers.js";

// Auftrag E16-02 §5: POST /api/admin/ops/elevenlabs-check + neue Felder in GET /api/admin/overview.
const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) console.log("DATABASE_URL nicht gesetzt - Tests zu /api/admin/ops/elevenlabs-check (E16-02 §5) werden übersprungen.");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const OLD = Math.floor(Date.now() / 1000) - 40 * 86400;

function stubElevenLabs() {
  const deleted: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input.toString());
      if (init?.method === "DELETE") {
        deleted.push(url.pathname);
        return new Response(null, { status: 200 });
      }
      if (url.pathname.endsWith("/convai/conversations")) return json({ conversations: [{ conversation_id: "x1", agent_id: "a", start_time_unix_secs: OLD }], has_more: false });
      if (url.pathname.endsWith("/convai/agents")) return json({ agents: [{ agent_id: "a", name: "Agent A" }], has_more: false });
      return json({ name: "Agent A", platform_settings: { privacy: { retention_days: 30 } } });
    }),
  );
  return deleted;
}

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (!realDatabaseUrl) return;
  const { db, close } = createDbClient(realDatabaseUrl);
  await resetRuntimeSettings(db);
  await close();
});

function config(env: "test" | "prod") {
  return testConfig({ SIMEAS_ENV: env, DATABASE_URL: realDatabaseUrl, ELEVENLABS_API_KEY: "k", ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0") });
}

describe.skipIf(!realDatabaseUrl)("POST /api/admin/ops/elevenlabs-check (Auftrag E16-02 §5)", () => {
  it("sweep dry + agentConfig in test: zählt, löscht nichts", async () => {
    const deleted = stubElevenLabs();
    const app = await buildServer(config("test"));
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const res = await app.inject({ method: "POST", url: "/api/admin/ops/elevenlabs-check", payload: { sweep: "dry", agentConfig: true }, headers: adminAgentHeaders(agent) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sweep).toMatchObject({ dryRun: true, found: 1, deleted: 0, state: "ok" });
    expect(body.agentConfig).toMatchObject({ checkedAgents: 1, state: "ok" });
    expect(deleted).toEqual([]);
    await app.close();
    await close();
  });

  it("sweep run in env=test -> 409, nichts gelöscht", async () => {
    const deleted = stubElevenLabs();
    const app = await buildServer(config("test"));
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const res = await app.inject({ method: "POST", url: "/api/admin/ops/elevenlabs-check", payload: { sweep: "run", agentConfig: false }, headers: adminAgentHeaders(agent) });
    expect(res.statusCode).toBe(409);
    expect(deleted).toEqual([]);
    await app.close();
    await close();
  });

  it("sweep run in env=prod löscht und schreibt den Zustand, der in /overview erscheint", async () => {
    const deleted = stubElevenLabs();
    const app = await buildServer(config("prod"));
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const res = await app.inject({ method: "POST", url: "/api/admin/ops/elevenlabs-check", payload: { sweep: "run", agentConfig: true }, headers: adminAgentHeaders(agent) });
    expect(res.statusCode).toBe(200);
    expect(deleted).toHaveLength(1);
    const overview = await app.inject({ method: "GET", url: "/api/admin/overview", headers: adminAgentHeaders(agent) });
    expect(overview.statusCode).toBe(200);
    const parsed = AdminOverviewResponseSchema.parse(overview.json());
    expect(parsed.elevenlabsRetention).toMatchObject({ state: "ok", deleted: 1, dryRun: false });
    expect(parsed.elevenlabsAgentConfig).toMatchObject({ state: "ok" });
    await app.close();
    await close();
  });

  it("ungültiger Body -> 400; ohne Agentenzugang -> 401/403", async () => {
    const app = await buildServer(config("test"));
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const bad = await app.inject({ method: "POST", url: "/api/admin/ops/elevenlabs-check", payload: { sweep: "nope" }, headers: adminAgentHeaders(agent) });
    expect(bad.statusCode).toBe(400);
    const anon = await app.inject({ method: "POST", url: "/api/admin/ops/elevenlabs-check", payload: { sweep: "dry", agentConfig: false } });
    expect([401, 403]).toContain(anon.statusCode);
    await app.close();
    await close();
  });

  it("overview liefert null, solange nie gelaufen", async () => {
    const app = await buildServer(config("test"));
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const agent = await createTestAgent(db);
    const overview = await app.inject({ method: "GET", url: "/api/admin/overview", headers: adminAgentHeaders(agent) });
    const parsed = AdminOverviewResponseSchema.parse(overview.json());
    expect(parsed.elevenlabsRetention).toBeNull();
    expect(parsed.elevenlabsAgentConfig).toBeNull();
    await app.close();
    await close();
  });
});
