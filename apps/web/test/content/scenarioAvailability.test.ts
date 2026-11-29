import { describe, expect, it } from "vitest";
import { isScenarioStartable, visibleScenarios } from "../../src/content/scenarioAvailability";
import { scenarios } from "../../src/content/scenarios";

const on = { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } };

describe("isScenarioStartable (Auftrag E15-07d §1)", () => {
  it("ist nur wahr, wenn Freigabe, Agent und Sprache zusammen wahr sind", () => {
    expect(isScenarioStartable(on, "de")).toBe(true);
    expect(isScenarioStartable(on, "en")).toBe(false);
    expect(isScenarioStartable(on, "hu")).toBe(false);
    expect(isScenarioStartable({ ...on, enabled: false }, "de")).toBe(false);
    expect(isScenarioStartable({ ...on, agentConfigured: false }, "de")).toBe(false);
    expect(isScenarioStartable({ ...on, languages: { de: false, en: false } }, "de")).toBe(false);
    expect(isScenarioStartable(undefined, "de")).toBe(false);
  });

  it("fehlendes `hu` gilt als nicht verfügbar", () => {
    expect(isScenarioStartable({ enabled: true, agentConfigured: true, languages: { de: true, en: true } }, "hu")).toBe(false);
  });
});

describe("visibleScenarios", () => {
  const ids = (list: ReturnType<typeof visibleScenarios>) => list.map((scenario) => scenario.id);

  it("ohne Freischaltstand (lädt/Fehler) nur die vier immer sichtbaren Karten", () => {
    expect(ids(visibleScenarios(scenarios, null, "de"))).toEqual(["support", "hotel", "techsupport", "shop"]);
    expect(ids(visibleScenarios(scenarios, undefined, "de"))).toEqual(["support", "hotel", "techsupport", "shop"]);
  });

  it("Patientenservice erscheint als fünfte Karte genau in der startbaren Sprache", () => {
    const modeInfo = { scenarios: { emotive: on } } as Parameters<typeof visibleScenarios>[1];
    expect(ids(visibleScenarios(scenarios, modeInfo, "de"))).toEqual(["support", "hotel", "techsupport", "shop", "emotive"]);
    expect(ids(visibleScenarios(scenarios, modeInfo, "en"))).toHaveLength(4);
    expect(ids(visibleScenarios(scenarios, modeInfo, "hu"))).toHaveLength(4);
  });

  it("die vier bestehenden Karten bleiben unabhängig von ihrer Freischaltung sichtbar", () => {
    const off = { enabled: false, agentConfigured: false, languages: { de: false, en: false } };
    const modeInfo = { scenarios: { support: off, hotel: off, techsupport: off, shop: off, emotive: off } } as Parameters<typeof visibleScenarios>[1];
    expect(ids(visibleScenarios(scenarios, modeInfo, "de"))).toEqual(["support", "hotel", "techsupport", "shop"]);
  });
});
