import { describe, expect, it } from "vitest";
import { DEMO_TIME_ZONE } from "../src/index.js";

describe("DEMO_TIME_ZONE (Auftrag E15-07c §2, Befund B-10)", () => {
  it("is the project-wide demo time zone, shared by API and web", () => {
    expect(DEMO_TIME_ZONE).toBe("Europe/Budapest");
    // Gültige IANA-Zone - `Intl` wirft sonst einen RangeError.
    expect(() => new Intl.DateTimeFormat("de-DE", { timeZone: DEMO_TIME_ZONE })).not.toThrow();
  });
});
