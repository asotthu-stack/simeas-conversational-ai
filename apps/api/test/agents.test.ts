import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
import { isAgentConfigured, resolveAgentId } from "../src/lib/agents.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Sitzungsstart-Tests für Agent je Szenario (Auftrag E8-01 §1) werden übersprungen.");
}

describe("resolveAgentId (Auftrag E8-01 §1)", () => {
  it("shop falls back to ELEVENLABS_AGENT_ID_SHOP_TEST when ELEVENLABS_AGENT_ID_SHOP is unset", () => {
    const cfg = testConfig({ ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback" });
    expect(resolveAgentId(cfg, "shop")).toBe("agent_shop_test_fallback");
    expect(isAgentConfigured(cfg, "shop")).toBe(true);
  });

  it("shop prefers ELEVENLABS_AGENT_ID_SHOP over the _TEST fallback when both are set", () => {
    const cfg = testConfig({ ELEVENLABS_AGENT_ID_SHOP: "agent_shop_prod", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback" });
    expect(resolveAgentId(cfg, "shop")).toBe("agent_shop_prod");
  });

  it("support/techsupport/hotel have no fallback - undefined unless explicitly configured", () => {
    const cfg = testConfig();
    expect(resolveAgentId(cfg, "support")).toBeUndefined();
    expect(resolveAgentId(cfg, "techsupport")).toBeUndefined();
    expect(resolveAgentId(cfg, "hotel")).toBeUndefined();
    expect(isAgentConfigured(cfg, "support")).toBe(false);
  });

  it("emotive has no fallback in any language or environment (Auftrag E15-01 §4)", () => {
    const cfg = testConfig({
      ELEVENLABS_AGENT_ID_SHOP: "agent_shop",
      ELEVENLABS_AGENT_ID_HOTEL: "agent_hotel",
      ELEVENLABS_AGENT_ID_HOTEL_EN: "agent_hotel_en",
      ELEVENLABS_AGENT_ID_HOTEL_HU: "agent_hotel_hu",
    });
    for (const language of ["de", "en", "hu"] as const) {
      expect(resolveAgentId(cfg, "emotive", language)).toBeUndefined();
    }
    expect(isAgentConfigured(cfg, "emotive")).toBe(false);

    const prod = testConfig({ SIMEAS_ENV: "prod", ELEVENLABS_AGENT_ID_EMOTIVE: "agent_emotive_test", ELEVENLABS_AGENT_ID_HOTEL_PROD: "agent_hotel_prod" });
    expect(resolveAgentId(prod, "emotive")).toBeUndefined();
  });

  it("emotive reads exactly ELEVENLABS_AGENT_ID_EMOTIVE[_EN|_HU][_PROD]", () => {
    const test = testConfig({ ELEVENLABS_AGENT_ID_EMOTIVE: "e_de", ELEVENLABS_AGENT_ID_EMOTIVE_EN: "e_en", ELEVENLABS_AGENT_ID_EMOTIVE_HU: "e_hu" });
    expect(resolveAgentId(test, "emotive")).toBe("e_de");
    expect(resolveAgentId(test, "emotive", "en")).toBe("e_en");
    expect(resolveAgentId(test, "emotive", "hu")).toBe("e_hu");
    const prod = testConfig({
      SIMEAS_ENV: "prod",
      ELEVENLABS_AGENT_ID_EMOTIVE_PROD: "p_de",
      ELEVENLABS_AGENT_ID_EMOTIVE_EN_PROD: "p_en",
      ELEVENLABS_AGENT_ID_EMOTIVE_HU_PROD: "p_hu",
    });
    expect(resolveAgentId(prod, "emotive")).toBe("p_de");
    expect(resolveAgentId(prod, "emotive", "en")).toBe("p_en");
    expect(resolveAgentId(prod, "emotive", "hu")).toBe("p_hu");
  });

  it("resolves each configured scenario agent independently", () => {
    const cfg = testConfig({ ELEVENLABS_AGENT_ID_SUPPORT: "agent_support", ELEVENLABS_AGENT_ID_TECHSUPPORT: "agent_tech", ELEVENLABS_AGENT_ID_HOTEL: "agent_hotel" });
    expect(resolveAgentId(cfg, "support")).toBe("agent_support");
    expect(resolveAgentId(cfg, "techsupport")).toBe("agent_tech");
    expect(resolveAgentId(cfg, "hotel")).toBe("agent_hotel");
  });

  // Auftrag E10-02a (PM-Entscheidung): language="de" (Standard, Rückwärtskompatibilität) verhält
  // sich exakt wie zuvor; language="en" nutzt ausschließlich die neuen `..._EN`-Werte.
  it("defaults to language: de, unchanged behavior for existing callers", () => {
    const cfg = testConfig({ ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback" });
    expect(resolveAgentId(cfg, "shop")).toBe(resolveAgentId(cfg, "shop", "de"));
  });

  it("resolves the English agent only from the new _EN config values, independently per scenario", () => {
    const cfg = testConfig({
      ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en",
      ELEVENLABS_AGENT_ID_SUPPORT_EN: "agent_support_en",
      ELEVENLABS_AGENT_ID_TECHSUPPORT_EN: "agent_tech_en",
      ELEVENLABS_AGENT_ID_HOTEL_EN: "agent_hotel_en",
    });
    expect(resolveAgentId(cfg, "shop", "en")).toBe("agent_shop_en");
    expect(resolveAgentId(cfg, "support", "en")).toBe("agent_support_en");
    expect(resolveAgentId(cfg, "techsupport", "en")).toBe("agent_tech_en");
    expect(resolveAgentId(cfg, "hotel", "en")).toBe("agent_hotel_en");
    expect(isAgentConfigured(cfg, "shop", "en")).toBe(true);
  });

  it("never falls back from English to the German agent, not even for shop's _TEST fallback", () => {
    const cfg = testConfig({ ELEVENLABS_AGENT_ID_SHOP: "agent_shop_de", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback" });
    expect(resolveAgentId(cfg, "shop", "en")).toBeUndefined();
    expect(isAgentConfigured(cfg, "shop", "en")).toBe(false);
  });

  // Auftrag E11-02a §3: dieselbe Regel wie oben bei Englisch, für language="hu" und die neuen
  // `..._HU`-Werte - kein Rückfall auf Deutsch oder Englisch.
  it("resolves the Hungarian agent only from the new _HU config values, independently per scenario", () => {
    const cfg = testConfig({
      ELEVENLABS_AGENT_ID_SHOP_HU: "agent_shop_hu",
      ELEVENLABS_AGENT_ID_SUPPORT_HU: "agent_support_hu",
      ELEVENLABS_AGENT_ID_TECHSUPPORT_HU: "agent_tech_hu",
      ELEVENLABS_AGENT_ID_HOTEL_HU: "agent_hotel_hu",
    });
    expect(resolveAgentId(cfg, "shop", "hu")).toBe("agent_shop_hu");
    expect(resolveAgentId(cfg, "support", "hu")).toBe("agent_support_hu");
    expect(resolveAgentId(cfg, "techsupport", "hu")).toBe("agent_tech_hu");
    expect(resolveAgentId(cfg, "hotel", "hu")).toBe("agent_hotel_hu");
    expect(isAgentConfigured(cfg, "shop", "hu")).toBe(true);
  });

  it("never falls back from Hungarian to the German/English agent, not even for shop's _TEST fallback", () => {
    const cfg = testConfig({
      ELEVENLABS_AGENT_ID_SHOP: "agent_shop_de",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback",
      ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en",
    });
    expect(resolveAgentId(cfg, "shop", "hu")).toBeUndefined();
    expect(isAgentConfigured(cfg, "shop", "hu")).toBe(false);
  });

  // Auftrag E12-04b §1 (E12-04a A.2): bei SIMEAS_ENV=prod werden ausschließlich die
  // `_PROD`-Schlüssel gelesen - kein Rückfall auf die test-/de-Werte, auch nicht für shop.
  it("prod reads only the _PROD keys, with no fallback to the test/de values - even when those are set", () => {
    const cfg = testConfig({
      SIMEAS_ENV: "prod",
      ELEVENLABS_AGENT_ID_SHOP: "agent_shop_de",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_fallback",
      ELEVENLABS_AGENT_ID_SUPPORT: "agent_support_de",
    });
    expect(resolveAgentId(cfg, "shop")).toBeUndefined();
    expect(resolveAgentId(cfg, "support")).toBeUndefined();
    expect(isAgentConfigured(cfg, "shop")).toBe(false);
  });

  it("prod resolves each configured scenario independently from its own _PROD key", () => {
    const cfg = testConfig({
      SIMEAS_ENV: "prod",
      ELEVENLABS_AGENT_ID_SHOP_PROD: "agent_shop_prod",
      ELEVENLABS_AGENT_ID_SUPPORT_PROD: "agent_support_prod",
      ELEVENLABS_AGENT_ID_TECHSUPPORT_PROD: "agent_tech_prod",
      ELEVENLABS_AGENT_ID_HOTEL_PROD: "agent_hotel_prod",
    });
    expect(resolveAgentId(cfg, "shop")).toBe("agent_shop_prod");
    expect(resolveAgentId(cfg, "support")).toBe("agent_support_prod");
    expect(resolveAgentId(cfg, "techsupport")).toBe("agent_tech_prod");
    expect(resolveAgentId(cfg, "hotel")).toBe("agent_hotel_prod");
    expect(isAgentConfigured(cfg, "shop")).toBe(true);
  });

  it("prod resolves English/Hungarian only from _EN_PROD/_HU_PROD, with no fallback to German prod or any test/de value", () => {
    const cfg = testConfig({
      SIMEAS_ENV: "prod",
      ELEVENLABS_AGENT_ID_SHOP_PROD: "agent_shop_prod_de",
      ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en_test",
      ELEVENLABS_AGENT_ID_SHOP_EN_PROD: "agent_shop_en_prod",
      ELEVENLABS_AGENT_ID_SHOP_HU_PROD: "agent_shop_hu_prod",
    });
    expect(resolveAgentId(cfg, "shop", "en")).toBe("agent_shop_en_prod");
    expect(resolveAgentId(cfg, "shop", "hu")).toBe("agent_shop_hu_prod");
    expect(resolveAgentId(cfg, "support", "en")).toBeUndefined();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/session/start – 503 scenario_unavailable ohne konfigurierten Agenten (Auftrag E8-01 §1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects a session start for a scenario without a configured agent, and creates no session", async () => {
    // "shop" ist per SCENARIOS_ENABLED-Standard freigeschaltet (anders als support/hotel/
    // techsupport) - hier bewusst OHNE ELEVENLABS_AGENT_ID_SHOP/_SHOP_TEST, damit die Prüfung
    // gezielt den Agenten-Fehlbestand trifft statt am vorgelagerten scenario_disabled zu scheitern.
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, TEST_ACCESS_CODE: `code-${randomUUID()}` });
    const app = await buildServer(cfg);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("scenario_unavailable");

    await app.close();
  });

  it("starts a session successfully once an agent is configured for that scenario", async () => {
    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-abc", conversation_id: `conv_${randomUUID()}` }), { status: 200 })),
    );
    const app = await buildServer(cfg);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });

    expect(response.statusCode).toBe(201);
    expect(response.json().agentId).toBe("agent_shop_test");

    await app.close();
  });

  // Auftrag E10-02a: dieselbe 503-Prüfung wie oben, aber für eine englische Sitzung - der
  // deutsche Fallback (ELEVENLABS_AGENT_ID_SHOP_TEST) darf hier NICHT greifen.
  it("rejects an English session start when no ELEVENLABS_AGENT_ID_SHOP_EN is configured, even with a German fallback set", async () => {
    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_de",
    });
    const app = await buildServer(cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, language: "en" },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("scenario_unavailable");

    await app.close();
  });

  it("starts an English session once ELEVENLABS_AGENT_ID_SHOP_EN is configured, and stamps sessions.language", async () => {
    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-abc", conversation_id: `conv_${randomUUID()}` }), { status: 200 })),
    );
    const app = await buildServer(cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, language: "en" },
      remoteAddress: randomTestIp(),
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().agentId).toBe("agent_shop_en");

    const { db, close } = createDbClient(realDatabaseUrl!);
    const [row] = await db.select({ language: sessions.language }).from(sessions).where(eq(sessions.id, response.json().sessionId)).limit(1);
    expect(row?.language).toBe("en");
    await close();

    await app.close();
  });

  // Auftrag E10-02a: Standardwert "de" für Altaufrufer, die kein `language` im Start-Body senden.
  it("defaults sessions.language to de when the client omits language", async () => {
    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test_default",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-abc", conversation_id: `conv_${randomUUID()}` }), { status: 200 })),
    );
    const app = await buildServer(cfg);

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(201);

    const { db, close } = createDbClient(realDatabaseUrl!);
    const [row] = await db.select({ language: sessions.language }).from(sessions).where(eq(sessions.id, response.json().sessionId)).limit(1);
    expect(row?.language).toBe("de");
    await close();

    await app.close();
  });
});
