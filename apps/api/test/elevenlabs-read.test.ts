import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../src/config.js";
import { ElevenLabsError, listElevenLabsAgents, listElevenLabsConversations, readElevenLabsAgentPrivacyConfig } from "../src/lib/elevenlabs.js";

// Auftrag E16-02 §2: nachgebildetes fetch, kein Netz, kein echter Schlüssel.
const cfg = { ELEVENLABS_API_KEY: "test-key" } as Config;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe("listElevenLabsConversations", () => {
  it("sendet Filter/Cursor als Query und liest Seiten", async () => {
    const fetchMock = vi.fn(async () => json({ conversations: [{ conversation_id: "c1", agent_id: "a1", start_time_unix_secs: 10 }, { agent_id: "x" }], next_cursor: "n2", has_more: true }));
    vi.stubGlobal("fetch", fetchMock);
    const page = await listElevenLabsConversations(cfg, { callStartBeforeUnix: 1234.9, agentId: "a1", cursor: "n1" });
    const url = new URL((fetchMock.mock.calls[0] as unknown as [URL])[0].toString());
    expect(url.searchParams.get("call_start_before_unix")).toBe("1234");
    expect(url.searchParams.get("agent_id")).toBe("a1");
    expect(url.searchParams.get("cursor")).toBe("n1");
    expect(url.searchParams.get("page_size")).toBe("100");
    expect(page.items).toEqual([{ conversationId: "c1", agentId: "a1", startTimeUnixSecs: 10 }]);
    expect(page.skipped).toBe(1);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe("n2");
  });
  it("leere Liste, kein Weiterlesen", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversations: [], has_more: false, next_cursor: null })));
    const page = await listElevenLabsConversations(cfg, { callStartBeforeUnix: 1 });
    expect(page).toEqual({ items: [], nextCursor: null, hasMore: false, skipped: 0 });
  });
  it("has_more ohne Cursor führt nie zu Endlosschleife", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversations: [], has_more: true })));
    expect((await listElevenLabsConversations(cfg, { callStartBeforeUnix: 1 })).hasMore).toBe(false);
  });
  it("401 -> ElevenLabsError http_401 ohne Antwortkörper", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ detail: "geheimes-detail" }, 401)));
    const err = await listElevenLabsConversations(cfg, { callStartBeforeUnix: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ElevenLabsError);
    expect((err as ElevenLabsError).code).toBe("http_401");
    expect((err as ElevenLabsError).message).not.toContain("geheimes-detail");
  });
  it("Zeitüberschreitung -> elevenlabs_unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }));
    await expect(listElevenLabsConversations(cfg, { callStartBeforeUnix: 1 })).rejects.toMatchObject({ code: "elevenlabs_unreachable" });
  });
  it("fehlendes conversations[] -> bad_response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ foo: 1 })));
    await expect(listElevenLabsConversations(cfg, { callStartBeforeUnix: 1 })).rejects.toMatchObject({ code: "bad_response" });
  });
  it("ohne Schlüssel -> elevenlabs_not_configured", async () => {
    await expect(listElevenLabsConversations({} as Config, { callStartBeforeUnix: 1 })).rejects.toMatchObject({ code: "elevenlabs_not_configured" });
  });
});

describe("listElevenLabsAgents", () => {
  it("liest agents[] mit Seitenwechsel", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ agents: [{ agent_id: "a1", name: "Shop" }, { agent_id: "a2" }], next_cursor: "c", has_more: true })));
    const page = await listElevenLabsAgents(cfg);
    expect(page.items).toEqual([{ agentId: "a1", name: "Shop" }, { agentId: "a2", name: null }]);
    expect(page.hasMore).toBe(true);
  });
  it("401 -> http_401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 401)));
    await expect(listElevenLabsAgents(cfg)).rejects.toMatchObject({ code: "http_401" });
  });
});

describe("readElevenLabsAgentPrivacyConfig", () => {
  it("liest alle benötigten Felder", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({
      name: "Shop", platform_settings: {
        privacy: { retention_days: 30, record_voice: false },
        auth: { enable_auth: true, require_origin_header: true, allowlist: [{ hostname: "simeas.org" }] },
        sentiment_analysis: { enabled: false }, topic_discovery: { enabled: false },
      } })));
    expect(await readElevenLabsAgentPrivacyConfig(cfg, "a1")).toEqual({
      agentId: "a1", name: "Shop", retentionDays: 30, recordVoice: false, enableAuth: true, requireOriginHeader: true,
      allowlist: ["simeas.org"], allowlistMalformed: false, sentimentAnalysisEnabled: false, topicDiscoveryEnabled: false,
    });
  });
  it("fehlende/falsch typisierte Felder -> null (nie stillschweigend in Ordnung)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ name: "X", platform_settings: { privacy: { retention_days: "30" }, auth: { allowlist: [{}, { hostname: "a.org" }] } } })));
    const cfgRead = await readElevenLabsAgentPrivacyConfig(cfg, "a1");
    expect(cfgRead.retentionDays).toBeNull();
    expect(cfgRead.recordVoice).toBeNull();
    expect(cfgRead.enableAuth).toBeNull();
    expect(cfgRead.sentimentAnalysisEnabled).toBeNull();
    expect(cfgRead.allowlist).toEqual(["a.org"]);
    expect(cfgRead.allowlistMalformed).toBe(true);
  });
  it("404 -> http_404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 404)));
    await expect(readElevenLabsAgentPrivacyConfig(cfg, "a1")).rejects.toMatchObject({ code: "http_404" });
  });
});
