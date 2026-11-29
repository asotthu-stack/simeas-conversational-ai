import { describe, expect, it } from "vitest";
import { checkRuleConsistency } from "../src/lib/knowledge.js";
import { SCENARIO_RULE_CONSTANTS, TECH_DEVICE_KINDS, TECH_DIAGNOSTIC_CODES, TECH_RULES } from "../src/lib/scenario-rules.js";

/**
 * Auftrag E8-05 §1: Geschäftsregeln des technischen Supports als eine Quelle (analog
 * `test/service-rules.test.ts`). Prüft die Regelkonstanten selbst (Briefing §2.3) UND die
 * Konsistenz gegen die echten Wissensartikel unter `knowledge/techsupport/`.
 */
describe("TECH_RULES / TECH_DEVICE_KINDS / TECH_DIAGNOSTIC_CODES (Auftrag E8-05 §1, Briefing §2.3)", () => {
  it("matches the documented callback hours and slot size", () => {
    expect(TECH_RULES.CALLBACK_HOURS_START).toBe("09:00");
    expect(TECH_RULES.CALLBACK_HOURS_END).toBe("17:00");
    expect(TECH_RULES.CALLBACK_SLOT_MINUTES).toBe(30);
  });

  it("matches the documented Mira example (18 -> 72 Mbit/s after relocation)", () => {
    expect(TECH_RULES.WEAK_SIGNAL_BEFORE_MBPS).toBe(18);
    expect(TECH_RULES.WEAK_SIGNAL_AFTER_MBPS).toBe(72);
  });

  it("declares exactly the two documented device kinds and three diagnostic codes", () => {
    expect(TECH_DEVICE_KINDS).toEqual(["hub_h1", "node_n1"]);
    expect(TECH_DIAGNOSTIC_CODES).toEqual(["SIM-W01", "SIM-N02", "SIM-U03"]);
  });
});

describe("Wissensartikel-Konsistenz (Auftrag E8-01 §5, echtes knowledge/techsupport/-Verzeichnis)", () => {
  it("has no divergence between knowledge/techsupport/*.md `rules:` and SCENARIO_RULE_CONSTANTS.techsupport", () => {
    const issues = checkRuleConsistency(SCENARIO_RULE_CONSTANTS);
    expect(issues).toEqual([]);
  });
});
