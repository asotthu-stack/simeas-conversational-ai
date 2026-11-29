import { beforeEach, describe, expect, it } from "vitest";
import { SessionModeResponseSchema } from "@simeas/shared";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - GET /api/session/mode-Tests (Auftrag E6-01 §6, DB-Zugriff für capacityAvailable) werden übersprungen.");
}

// Auftrag E6-01 §6: maintenance/capacityAvailable werden aus der Datenbank ermittelt
// (aktive Sitzungen, Tages-/Monatsminuten) - die Route braucht deshalb jetzt eine
// erreichbare Datenbank (anders als vor E6-01).
describe.skipIf(!realDatabaseUrl)("GET /api/session/mode", () => {
  // Auftrag E7-01 §2: runtime_settings überschreibt den Env-Standard - ohne diesen Reset
  // könnte eine Zeile aus einem früheren Lauf (oder dem admin-Selbsttest) MAINTENANCE_MODE
  // hier verfälschen (siehe Kommentar bei resetRuntimeSettings in helpers.ts).
  beforeEach(async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await close();
  });

  // Die Testdatenbank wird zwischen Läufen nicht zurückgesetzt (siehe helpers.ts) -
  // "capacityAvailable: true" lässt sich deshalb nicht von einem sauberen Ausgangszustand
  // ableiten, sondern nur mit einer praktisch unerreichbaren Obergrenze erzwingen.
  it("reports mode: test, ticketing: true and capacityAvailable: true with headroom", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, MAX_CONCURRENT_SESSIONS: 100_000 }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.statusCode).toBe(200);
    expect(SessionModeResponseSchema.parse(response.json())).toEqual({
      mode: "test",
      ticketing: true,
      maintenance: false,
      maintenanceMessage: "",
      capacityAvailable: true,
      // Auftrag E12-01 §2: `null`, solange keine Kapazitätsgrenze greift (hier erzwungen über
      // MAX_CONCURRENT_SESSIONS: 100_000) - Feld fehlte in dieser Erwartung, obwohl die Route
      // (routes/session.ts) es seit E12-01 immer sendet und das Schema es nicht optional macht.
      capacityUnavailableReason: null,
      // Auftrag E8-01 §1: je Szenario enabled/agentConfigured - kein Agent in dieser
      // testConfig() konfiguriert, "shop" bleibt trotzdem "enabled" (SCENARIOS_ENABLED-Standard).
      // Auftrag E10-02a: `languages` zusätzlich je Sprache - ohne konfigurierten Agenten in
      // keiner Sprache verfügbar, auch nicht "shop" trotz enabled: true.
      scenarios: {
        shop: { enabled: true, agentConfigured: false, languages: { de: false, en: false, hu: false } },
        support: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
        techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
        hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
        // Auftrag E15-01 §4: fünftes Szenario, Vorgabe aus, kein Agent - ändert auf prod nichts.
        emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
      },
      // Auftrag E9-02 §B2: Standard "off" (config.ts QUALITY_ANALYSIS_MODE.default).
      qualityAnalysis: "off",
    });

    await app.close();
  });

  it("reports qualityAnalysis: claude_api once QUALITY_ANALYSIS_MODE is set (Auftrag E9-02 §B2)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await close();

    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, QUALITY_ANALYSIS_MODE: "claude_api" }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.json()).toMatchObject({ qualityAnalysis: "claude_api" });

    await app.close();
  });

  it("reports capacityAvailable: false once MAX_CONCURRENT_SESSIONS is at 0", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, MAX_CONCURRENT_SESSIONS: 1, MAX_MINUTES_PER_DAY: 0 }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.json()).toMatchObject({ capacityAvailable: false });

    await app.close();
  });

  it("reports mode: test for dev (same testCode path as test)", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "dev", DATABASE_URL: realDatabaseUrl }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.json()).toMatchObject({ mode: "test" });

    await app.close();
  });

  it("reports mode: prod with ticketing reflecting TICKETING_ENABLED", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "prod", DATABASE_URL: realDatabaseUrl, TICKETING_ENABLED: true }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.json()).toMatchObject({ mode: "prod", ticketing: true });

    await app.close();
  });

  it("reports maintenance: true when MAINTENANCE_MODE is set", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, MAINTENANCE_MODE: true }));
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    expect(response.json()).toMatchObject({ maintenance: true });

    await app.close();
  });

  // Auftrag E10-02a (PM-Entscheidung): languages.<lang> = enabled UND Agent dieser Sprache
  // konfiguriert - unabhängig voneinander je Szenario/Sprache, kein Rückfall Englisch -> Deutsch.
  // Auftrag E11-02a §3: dieselbe Regel zusätzlich für languages.hu.
  it("reports languages per scenario: de/en/hu independently, gated by SCENARIOS_ENABLED and the matching agent", async () => {
    const app = await buildServer(
      testConfig({
        SIMEAS_ENV: "test",
        DATABASE_URL: realDatabaseUrl,
        ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_de",
        ELEVENLABS_AGENT_ID_SHOP_HU: "agent_shop_hu",
        ELEVENLABS_AGENT_ID_SUPPORT: "agent_support_de",
        ELEVENLABS_AGENT_ID_SUPPORT_EN: "agent_support_en",
        // techsupport: nur Englisch/Ungarisch konfiguriert, aber per Admin-Standard nicht enabled
        // -> languages.en/.hu bleiben false (enabled ist Voraussetzung, unabhängig vom Agenten).
        ELEVENLABS_AGENT_ID_TECHSUPPORT_EN: "agent_tech_en",
        ELEVENLABS_AGENT_ID_TECHSUPPORT_HU: "agent_tech_hu",
      }),
    );
    const response = await app.inject({ method: "GET", url: "/api/session/mode" });

    const body = SessionModeResponseSchema.parse(response.json());
    // shop: enabled per Standard, Deutsch + Ungarisch konfiguriert, kein Englisch.
    expect(body.scenarios.shop).toMatchObject({ enabled: true, languages: { de: true, en: false, hu: true } });
    // support: per Standard NICHT enabled -> languages bleiben false, obwohl zwei Agenten gesetzt sind.
    expect(body.scenarios.support).toMatchObject({ enabled: false, languages: { de: false, en: false, hu: false } });
    // techsupport: Englisch-/Ungarisch-Agent gesetzt, aber ebenfalls nicht enabled -> beide bleiben false.
    expect(body.scenarios.techsupport).toMatchObject({ enabled: false, languages: { de: false, en: false, hu: false } });

    await app.close();
  });
});
