import { describe, expect, it } from "vitest";
import { checkRuleConsistency } from "../src/lib/knowledge.js";
import { SCENARIO_RULE_CONSTANTS, SUPPORT_PACKAGES, SUPPORT_RULES } from "../src/lib/scenario-rules.js";

/**
 * Auftrag E8-03 §1/§6: Geschäftsregeln als eine Quelle. Prüft die Regelkonstanten selbst
 * (Briefing §1.2) UND die Konsistenz gegen die echten Wissensartikel unter `knowledge/support/`
 * (kein Fixture-Verzeichnis - genau die Dateien, die auch der Projektmanager bei ElevenLabs hochlädt).
 */
describe("SUPPORT_PACKAGES / SUPPORT_RULES (Auftrag E8-03 §1, Briefing §1.2)", () => {
  it("matches the three documented packages exactly", () => {
    expect(SUPPORT_PACKAGES.office).toEqual({ priceEur: 89, durationMinutes: 90, resourceKeys: ["team-a"] });
    expect(SUPPORT_PACKAGES.stairwell).toEqual({ priceEur: 49, durationMinutes: 60, resourceKeys: ["team-a", "team-b"] });
    expect(SUPPORT_PACKAGES.windows).toEqual({ priceEur: 99, durationMinutes: 90, resourceKeys: ["team-b"] });
  });

  it("matches the documented reschedule notice and remediation window", () => {
    expect(SUPPORT_RULES.RESCHEDULE_MIN_NOTICE_HOURS).toBe(24);
    expect(SUPPORT_RULES.REMEDIATION_WINDOW_DAYS).toBe(7);
    expect(SUPPORT_RULES.SLOT_MINUTES).toBe(30);
  });
});

describe("Wissensartikel-Konsistenz (Auftrag E8-01 §5, echtes knowledge/support/-Verzeichnis)", () => {
  it("has no divergence between knowledge/support/*.md `rules:` and SCENARIO_RULE_CONSTANTS.support", () => {
    const issues = checkRuleConsistency(SCENARIO_RULE_CONSTANTS);
    expect(issues).toEqual([]);
  });
});
