import { describe, expect, it } from "vitest";
import { checkRuleConsistency, searchKnowledge } from "../src/lib/knowledge.js";
import { HOTEL_CATEGORIES, HOTEL_CATEGORY_INFO, HOTEL_RULES, SCENARIO_RULE_CONSTANTS } from "../src/lib/scenario-rules.js";

/**
 * Auftrag E8-07 §1: Geschäftsregeln der Hotelrezeption als eine Quelle (analog
 * `test/techsupport-rules.test.ts`/`test/service-rules.test.ts`). Prüft die Regelkonstanten
 * selbst (Briefing §3.1/§3.2) UND die Konsistenz gegen die echten Wissensartikel unter
 * `knowledge/hotel/`.
 */
describe("HOTEL_RULES / HOTEL_CATEGORY_INFO (Auftrag E8-07 §1, Briefing §3.1/§3.2)", () => {
  it("declares exactly the four documented categories with their price/occupancy/room count", () => {
    expect(HOTEL_CATEGORIES).toEqual(["single", "comfort_double", "superior_double", "family"]);
    expect(HOTEL_CATEGORY_INFO.single).toEqual({ priceEur: 89, maxOccupancy: 1, roomCount: 12, label: "Einzelzimmer" });
    expect(HOTEL_CATEGORY_INFO.comfort_double).toEqual({ priceEur: 119, maxOccupancy: 2, roomCount: 18, label: "Komfort-Doppelzimmer" });
    expect(HOTEL_CATEGORY_INFO.superior_double).toEqual({ priceEur: 149, maxOccupancy: 2, roomCount: 12, label: "Superior-Doppelzimmer" });
    expect(HOTEL_CATEGORY_INFO.family).toEqual({ priceEur: 189, maxOccupancy: 4, roomCount: 6, label: "Familienzimmer" });
    const totalRooms = HOTEL_CATEGORIES.reduce((sum, cat) => sum + HOTEL_CATEGORY_INFO[cat].roomCount, 0);
    expect(totalRooms).toBe(48);
  });

  it("matches the documented breakfast/parking/late-checkout amounts", () => {
    expect(HOTEL_RULES.BREAKFAST_ADULT_EUR).toBe(16);
    expect(HOTEL_RULES.BREAKFAST_CHILD_EUR).toBe(8);
    expect(HOTEL_RULES.BREAKFAST_ADULT_MIN_AGE).toBe(12);
    expect(HOTEL_RULES.BREAKFAST_CHILD_MIN_AGE).toBe(6);
    expect(HOTEL_RULES.PARKING_EUR_PER_NIGHT).toBe(12);
    expect(HOTEL_RULES.PARKING_TOTAL_SPOTS).toBe(12);
    expect(HOTEL_RULES.LATE_CHECKOUT_FEE_EUR).toBe(25);
    expect(HOTEL_RULES.MAX_NIGHTS).toBe(7);
    expect(HOTEL_RULES.MAX_PERSONS).toBe(4);
    expect(HOTEL_RULES.CHANGE_CUTOFF_HOUR).toBe(18);
    expect(HOTEL_RULES.ACCESSIBLE_ROOM_IDS).toEqual(["SUP-01", "SUP-02"]);
  });
});

describe("Wissensartikel-Konsistenz (Auftrag E8-01 §5, echtes knowledge/hotel/-Verzeichnis)", () => {
  it("has no divergence between knowledge/hotel/*.md `rules:` and SCENARIO_RULE_CONSTANTS.hotel", () => {
    const issues = checkRuleConsistency(SCENARIO_RULE_CONSTANTS);
    expect(issues).toEqual([]);
  });
});

describe("HT-11 Zimmerausstattung im Detail (Auftrag E8-12 §5, B-03)", () => {
  it.each(["Minibar", "Badewanne", "Fernseher", "Balkon", "barrierefrei"])("hotel_search_knowledge('%s') liefert einen Treffer aus HT-11", (query) => {
    const results = searchKnowledge("hotel", query, "de");
    expect(results.some((r) => r.documentId === "HT-11")).toBe(true);
  });
});
