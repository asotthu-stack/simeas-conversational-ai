import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, runtimeSettings } from "../src/db/schema.js";
import {
  runDueElevenLabsMaintenance,
  runElevenLabsAgentConfigCheck,
  runElevenLabsSweep,
  getElevenLabsAgentConfigState,
  getElevenLabsSweepState,
} from "../src/lib/elevenlabs-retention.js";
import { resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) console.log("DATABASE_URL nicht gesetzt - ElevenLabs-Aufbewahrungstests (Auftrag E16-02) werden übersprungen.");

const NOW = new Date("2026-12-01T12:00:00Z");
const NOW_UNIX = Math.floor(NOW.getTime() / 1000);
const DAY = 86400;
const OLD = NOW_UNIX - 31 * DAY;
const NEW = NOW_UNIX - 5 * DAY;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Calls { deleted: string[]; listUrls: URL[] }
function conv(id: string, start: number | undefined, agent = "agA") {
  return { conversation_id: id, agent_id: agent, start_time_unix_secs: start };
}

/** Router-Mock: `convs` wird seitenweise (page_size aus der Anfrage) geliefert, unabhängig vom Filter (ElevenLabs "ignoriert" den Filter bewusst). */
function mockFetch(opts: {
  convs?: ReturnType<typeof conv>[];
  convStatus?: number;
  failDelete?: (id: string) => boolean;
  agents?: Array<{ agent_id: string; name?: string }>;
  agentDetail?: Record<string, unknown>;
  agentsStatus?: number;
}): Calls {
  const calls: Calls = { deleted: [], listUrls: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input.toString());
      const method = init?.method ?? "GET";
      if (method === "DELETE") {
        const id = decodeURIComponent(url.pathname.split("/").pop()!);
        if (opts.failDelete?.(id)) return json({}, 500);
        calls.deleted.push(id);
        return new Response(null, { status: 200 });
      }
      if (url.pathname.endsWith("/convai/conversations")) {
        calls.listUrls.push(url);
        if (opts.convStatus) return json({}, opts.convStatus);
        const agent = url.searchParams.get("agent_id");
        const all = (opts.convs ?? []).filter((c) => !agent || c.agent_id === agent);
        const start = Number(url.searchParams.get("cursor") ?? 0);
        const size = Number(url.searchParams.get("page_size") ?? 2);
        const slice = all.slice(start, start + size);
        const more = start + size < all.length;
        return json({ conversations: slice, has_more: more, next_cursor: more ? String(start + size) : null });
      }
      if (url.pathname.endsWith("/convai/agents")) {
        if (opts.agentsStatus) return json({}, opts.agentsStatus);
        return json({ agents: opts.agents ?? [], has_more: false, next_cursor: null });
      }
      const m = /\/convai\/agents\/([^/]+)$/.exec(url.pathname);
      if (m) return json({ name: opts.agents?.find((a) => a.agent_id === m[1])?.name, ...(opts.agentDetail ?? {}) });
      return json({}, 404);
    }),
  );
  return calls;
}

function goodSettings(host: string, over: { retention?: number | string; record?: boolean } = {}) {
  return {
    platform_settings: {
      privacy: { retention_days: over.retention ?? 30, record_voice: over.record ?? false },
      auth: { enable_auth: true, require_origin_header: true, allowlist: [{ hostname: host }] },
      sentiment_analysis: { enabled: false },
      topic_discovery: { enabled: false },
    },
  };
}

function config(over: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "prod", DATABASE_URL: realDatabaseUrl, ELEVENLABS_API_KEY: "k", RETENTION_DAYS: 30, ...over });
}

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (!realDatabaseUrl) return;
  const { db, close } = createDbClient(realDatabaseUrl);
  await resetRuntimeSettings(db);
  await close();
});

describe.skipIf(!realDatabaseUrl)("ElevenLabs-Aufräumlauf (Auftrag E16-02 §3)", () => {
  let db: ReturnType<typeof createDbClient>["db"];
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = createDbClient(realDatabaseUrl!));
    await resetRuntimeSettings(db);
  });
  afterEach(async () => {
    await close();
  });

  it("löscht nur Gespräche, die älter als RETENTION_DAYS sind (auch wenn ElevenLabs den Filter ignoriert)", async () => {
    const calls = mockFetch({ convs: [conv("old1", OLD), conv("new1", NEW), conv("old2", OLD), conv("nodate", undefined)] });
    const r = await runElevenLabsSweep(db, config(), { now: NOW });
    expect(calls.deleted.sort()).toEqual(["old1", "old2"]);
    expect(r).toMatchObject({ found: 2, deleted: 2, failed: 0, state: "ok", scope: "account", dryRun: false });
    expect(calls.listUrls[0]!.searchParams.get("call_start_before_unix")).toBe(String(NOW_UNIX - 30 * DAY));
    const stored = await getElevenLabsSweepState(db);
    expect(stored).toMatchObject({ state: "ok", deleted: 2 });
    const audit = await db.select().from(adminAudit).where(eq(adminAudit.action, "elevenlabs.sweep"));
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit.at(-1)!.newValue)).not.toContain("old1");
  });

  it("Obergrenze 500 Löschungen je Lauf, Rest bleibt für morgen", async () => {
    const convs = Array.from({ length: 520 }, (_, i) => conv(`c${i}`, OLD));
    const calls = mockFetch({ convs });
    const r = await runElevenLabsSweep(db, config(), { now: NOW });
    expect(calls.deleted).toHaveLength(500);
    expect(r).toMatchObject({ deleted: 500, moreRemaining: true, state: "ok" });
  });

  it("Teilfehler -> partial, Lauf bricht nicht ab", async () => {
    const calls = mockFetch({ convs: [conv("a", OLD), conv("b", OLD), conv("c", OLD)], failDelete: (id) => id === "b" });
    const r = await runElevenLabsSweep(db, config(), { now: NOW });
    expect(calls.deleted.sort()).toEqual(["a", "c"]);
    expect(r).toMatchObject({ found: 3, deleted: 2, failed: 1, state: "partial", cause: "http_500" });
  });

  it("401 beim Auflisten -> failed mit Ursache http_401, kein Wurf", async () => {
    mockFetch({ convStatus: 401 });
    const r = await runElevenLabsSweep(db, config(), { now: NOW });
    expect(r).toMatchObject({ state: "failed", cause: "http_401", found: 0, deleted: 0 });
    expect(await getElevenLabsSweepState(db)).toMatchObject({ state: "failed", cause: "http_401" });
  });

  it("dryRun löscht nichts, zählt nur und schreibt keinen Zustand", async () => {
    const calls = mockFetch({ convs: [conv("a", OLD), conv("b", NEW)] });
    const r = await runElevenLabsSweep(db, config(), { now: NOW, dryRun: true });
    expect(calls.deleted).toEqual([]);
    expect(r).toMatchObject({ found: 1, deleted: 0, dryRun: true, state: "ok" });
    expect(await getElevenLabsSweepState(db)).toBeNull();
  });

  it("Umfang simeas fragt nur die hinterlegten Agenten ab", async () => {
    const calls = mockFetch({ convs: [conv("mine", OLD, "agA"), conv("foreign", OLD, "agX")] });
    await db.insert(runtimeSettings).values({ key: "ELEVENLABS_SWEEP_SCOPE", value: "simeas", updatedAt: new Date(), updatedBy: null });
    const r = await runElevenLabsSweep(db, config({ ELEVENLABS_AGENT_ID_SHOP: "agA", ELEVENLABS_AGENT_ID_SHOP_PROD: "agB" }), { now: NOW });
    expect(r.scope).toBe("simeas");
    expect(calls.deleted).toEqual(["mine"]);
    expect(new Set(calls.listUrls.map((u) => u.searchParams.get("agent_id")))).toEqual(new Set(["agA", "agB"]));
  });

  it("läuft in env=test nicht von selbst, in prod (fällig) schon", async () => {
    const calls = mockFetch({ convs: [conv("a", OLD)], agents: [] });
    await runDueElevenLabsMaintenance(db, config({ SIMEAS_ENV: "test" }), NOW);
    expect(calls.deleted).toEqual([]);
    expect(await getElevenLabsSweepState(db)).toBeNull();
    expect(await getElevenLabsAgentConfigState(db)).not.toBeNull(); // Wächter läuft in beiden Umgebungen
    await runDueElevenLabsMaintenance(db, config({ SIMEAS_ENV: "prod" }), NOW);
    expect(calls.deleted).toEqual(["a"]);
    // nicht erneut fällig innerhalb von 24 h
    await runDueElevenLabsMaintenance(db, config({ SIMEAS_ENV: "prod" }), new Date(NOW.getTime() + 3600_000));
    expect(calls.deleted).toEqual(["a"]);
  });
});

describe.skipIf(!realDatabaseUrl)("ElevenLabs-Konfigurationswächter (Auftrag E16-02 §4)", () => {
  let db: ReturnType<typeof createDbClient>["db"];
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = createDbClient(realDatabaseUrl!));
    await resetRuntimeSettings(db);
  });
  afterEach(async () => {
    await close();
  });
  const cfgT = () => config({ SIMEAS_ENV: "test", ELEVENLABS_AGENT_ID_SHOP: "agT" });
  const agents = [{ agent_id: "agT", name: "Testagent" }, { agent_id: "agO", name: "Fremdagent" }];

  it("alles in Ordnung -> ok", async () => {
    mockFetch({ agents, agentDetail: goodSettings("test.simeas.org") });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r).toMatchObject({ state: "ok", checkedAgents: 2, deviations: [] });
    expect(await getElevenLabsAgentConfigState(db)).toMatchObject({ state: "ok" });
  });

  it.each([
    ["retention_days -1 (unbegrenzt)", { retention: -1 }, "privacy.retention_days"],
    ["retention_days 90", { retention: 90 }, "privacy.retention_days"],
    ["record_voice true", { record: true }, "privacy.record_voice"],
  ])("Abweichung: %s", async (_n, over, field) => {
    mockFetch({ agents, agentDetail: goodSettings("test.simeas.org", over) });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r.state).toBe("deviations");
    expect(r.deviations.some((d) => d.field === field)).toBe(true);
  });

  const mutate = (path: string[], value: unknown) => {
    const base = goodSettings("test.simeas.org") as { platform_settings: Record<string, unknown> };
    let o: Record<string, unknown> = base.platform_settings;
    for (const k of path.slice(0, -1)) o = o[k] as Record<string, unknown>;
    o[path.at(-1)!] = value;
    return base;
  };
  it.each([
    ["enable_auth false", ["auth", "enable_auth"], false, "auth.enable_auth"],
    ["require_origin_header false", ["auth", "require_origin_header"], false, "auth.require_origin_header"],
    ["sentiment an", ["sentiment_analysis", "enabled"], true, "sentiment_analysis.enabled"],
    ["topic_discovery an", ["topic_discovery", "enabled"], true, "topic_discovery.enabled"],
    ["Allowlist falsch", ["auth", "allowlist"], [{ hostname: "simeas.org" }], "auth.allowlist"],
    ["Allowlist mit Zusatz", ["auth", "allowlist"], [{ hostname: "test.simeas.org" }, { hostname: "evil.example" }], "auth.allowlist"],
  ])("SIMEAS-Agent Abweichung: %s", async (_n, path, value, field) => {
    mockFetch({ agents: [agents[0]!], agentDetail: mutate(path, value) });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r.state).toBe("deviations");
    expect(r.deviations).toContainEqual(expect.objectContaining({ agent: "Testagent", field }));
  });

  it("Fremdagent wird nur auf retention_days geprüft (keine SIMEAS-Regeln)", async () => {
    mockFetch({ agents: [agents[1]!], agentDetail: goodSettings("irgendwo.example") });
    const r = await runElevenLabsAgentConfigCheck(db, config({ SIMEAS_ENV: "test" }), { now: NOW });
    expect(r.state).toBe("ok");
  });

  it("Prod-Agent erwartet Allowlist simeas.org", async () => {
    mockFetch({ agents: [{ agent_id: "agP", name: "Prodagent" }], agentDetail: goodSettings("test.simeas.org") });
    const r = await runElevenLabsAgentConfigCheck(db, config({ ELEVENLABS_AGENT_ID_SHOP_PROD: "agP" }), { now: NOW });
    expect(r.deviations).toContainEqual(expect.objectContaining({ field: "auth.allowlist", expected: "[simeas.org]" }));
  });

  it("fehlendes Feld -> unknown (Gesamtzustand nicht ok)", async () => {
    mockFetch({ agents: [agents[0]!], agentDetail: { platform_settings: { privacy: { retention_days: 30 } } } });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r.state).toBe("unknown");
    expect(r.state).not.toBe("ok");
  });

  it("fehlendes retention_days -> unknown", async () => {
    mockFetch({ agents: [agents[1]!], agentDetail: { platform_settings: {} } });
    const r = await runElevenLabsAgentConfigCheck(db, config({ SIMEAS_ENV: "test" }), { now: NOW });
    expect(r.state).toBe("unknown");
  });

  it("hinterlegter Agent fehlt im Konto -> Abweichung", async () => {
    mockFetch({ agents: [agents[1]!], agentDetail: goodSettings("test.simeas.org") });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r.state).toBe("deviations");
    expect(r.deviations).toContainEqual(expect.objectContaining({ field: "account", actual: "fehlt" }));
  });

  it("401 -> unknown mit Ursache", async () => {
    mockFetch({ agentsStatus: 401 });
    const r = await runElevenLabsAgentConfigCheck(db, cfgT(), { now: NOW });
    expect(r).toMatchObject({ state: "unknown", cause: "http_401" });
  });
});
