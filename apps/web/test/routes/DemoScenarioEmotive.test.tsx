import { afterEach, describe, expect, it } from "vitest";
import { setActiveLocale } from "../../src/i18n";
import { matchRoute, routePath } from "../../src/i18n/routes";

afterEach(() => setActiveLocale("de"));

describe("Route /demo/emotive (Auftrag E15-04a §2)", () => {
  it("ist ein eigener Routenschlüssel; en/hu haben keine eigenen Slugs", () => {
    expect(matchRoute("/demo/emotive")).toEqual({ locale: "de", key: "demoEmotive", params: {} });
    expect(routePath("demoEmotive", "de")).toBe("/demo/emotive");
    expect(routePath("demoEmotive", "en")).toBe("/en/demo/emotive");
    expect(routePath("demoEmotive", "hu")).toBe("/hu/demo/emotive");
    // Andere Szenarien bleiben beim Parameterpfad.
    expect(matchRoute("/demo/hotel")).toEqual({ locale: "de", key: "demoScenario", params: { scenario: "hotel" } });
  });
  // Die Umleitung nicht startbarer Sprachen prüft seit Auftrag E15-09g `DemoScenarioAvailability.test.tsx`.
});
