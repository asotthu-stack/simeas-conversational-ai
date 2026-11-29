import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Szenario/Agent-Tests (Auftrag E8-01 §7) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    // Die meisten Testnutzlasten unten setzen "shop:true" mit - ohne konfigurierten
    // Shop-Agenten würde bereits das an der neuen Prüfung scheitern, unabhängig vom
    // eigentlich getesteten Szenario.
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ...overrides,
  });
}

describe.skipIf(!realDatabaseUrl)("GET /api/admin/overview – scenarios.agentConfigured (Auftrag E8-01 §7)", () => {
  it("reports agentConfigured per scenario, reflecting which ELEVENLABS_AGENT_ID_* keys are set", async () => {
    const cfg = config({ ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop", ELEVENLABS_AGENT_ID_HOTEL: "agent_hotel" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "GET", url: "/api/admin/overview", headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.scenarios.shop.agentConfigured).toBe(true);
    expect(body.scenarios.hotel.agentConfigured).toBe(true);
    expect(body.scenarios.support.agentConfigured).toBe(false);
    expect(body.scenarios.techsupport.agentConfigured).toBe(false);
    expect(body.scenarios.emotive.agentConfigured).toBe(false);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("PATCH /api/admin/settings SCENARIOS_ENABLED – kein Freischalten ohne Agent (Auftrag E8-01 §7)", () => {
  it("rejects enabling a scenario without a configured agent with 400 and a readable message", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, { support: false });
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: true, hotel: false, techsupport: false }, reason: "test: enable support without an agent" },
      headers,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("agent_not_configured");
    expect(response.json().error.message).toContain("support");

    await app.close();
    await close();
  });

  it("allows enabling a scenario once its agent is configured", async () => {
    const cfg = config({ ELEVENLABS_AGENT_ID_SUPPORT: "agent_support" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, { support: false });
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: true, hotel: false, techsupport: false }, reason: "test: enable support with an agent configured" },
      headers,
    });
    expect(response.statusCode).toBe(200);

    await setScenariosEnabled(db, { support: false });
    await app.close();
    await close();
  });

  it("still allows disabling scenarios regardless of agent configuration", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: false, hotel: false, techsupport: false }, reason: "test: disable is always allowed" },
      headers,
    });
    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("SCENARIOS_ENABLED und das fünfte Szenario emotive (Auftrag E15-01 §4)", () => {
  it("ein vor E15-01 gespeicherter Vier-Schlüssel-Wert bleibt gültig; emotive ist dabei aus", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { runtimeSettings } = await import("../src/db/schema.js");
    const { clearRuntimeSettingsCacheForTests, getSetting } = await import("../src/lib/admin/runtime-settings.js");
    // Roh gespeichert wie vor dem Auftrag: ohne `emotive`, `hotel` bewusst an.
    const legacy = { shop: true, support: false, hotel: true, techsupport: false };
    await db
      .insert(runtimeSettings)
      .values({ key: "SCENARIOS_ENABLED", value: legacy, updatedAt: new Date(), updatedBy: null })
      .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: legacy, updatedAt: new Date(), updatedBy: null } });
    clearRuntimeSettingsCacheForTests();

    const map = await getSetting(db, config(), "SCENARIOS_ENABLED");
    expect(map).toEqual({ ...legacy, emotive: false });

    await setScenariosEnabled(db, {});
    await close();
  });

  it("emotive lässt sich ohne konfigurierten Agenten nicht freischalten (400 agent_not_configured)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, {});
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: false, hotel: false, techsupport: false, emotive: true }, reason: "test: enable emotive without an agent" },
      headers,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("agent_not_configured");
    expect(response.json().error.message).toContain("emotive");

    await app.close();
    await close();
  });

  it("ein PATCH der bisherigen Vier-Schlüssel-Form wird weiter angenommen, emotive bleibt aus", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await setScenariosEnabled(db, {});
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "SCENARIOS_ENABLED", value: { shop: true, support: false, hotel: false, techsupport: false }, reason: "test: bisherige Form" },
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().newValue).toEqual({ shop: true, support: false, hotel: false, techsupport: false, emotive: false });

    await setScenariosEnabled(db, {});
    await app.close();
    await close();
  });
});
