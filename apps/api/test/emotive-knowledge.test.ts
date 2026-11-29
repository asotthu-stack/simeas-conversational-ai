import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_KNOWLEDGE_DIR, checkRuleConsistency, loadKnowledgeBase, searchKnowledge } from "../src/lib/knowledge.js";
import { EMOTIVE_RULES, SCENARIO_RULE_CONSTANTS } from "../src/lib/scenario-rules.js";

/**
 * Auftrag E15-03 §1: Wissensbasis `knowledge/emotive/EM-01…EM-08` - Vorhandensein, Sprachfilter,
 * keine leeren Dateien und Konsistenz der Zahlen mit `EMOTIVE_RULES`/`SCENARIO_RULE_CONSTANTS.emotive`.
 * Läuft gegen das echte `knowledge/`-Verzeichnis.
 */
const IDS = ["EM-01", "EM-02", "EM-03", "EM-04", "EM-05", "EM-06", "EM-07", "EM-08"];
const allDocs = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR).filter((d) => d.scenario === "emotive");
const docs = allDocs.filter((d) => d.language === "de");
const byId = (id: string) => docs.find((d) => d.id === id)!;
const text = (id: string) => readFileSync(byId(id).file, "utf8");

describe("knowledge/emotive (Auftrag E15-03 §1)", () => {
  it("hat genau die acht Artikel EM-01…EM-08 auf Deutsch, Englisch (E15-09b) und Ungarisch (E15-09c)", () => {
    expect(docs.map((d) => d.id).sort()).toEqual(IDS);
    expect(allDocs.filter((d) => d.language === "en").map((d) => d.id).sort()).toEqual(IDS);
    expect(allDocs.filter((d) => d.language === "hu").map((d) => d.id).sort()).toEqual(IDS);
    expect(allDocs).toHaveLength(24);
  });

  it.each(IDS)("%s: Titel und Text sind nicht leer", (id) => {
    expect(byId(id).title.length).toBeGreaterThan(0);
    expect(byId(id).body.length).toBeGreaterThan(100);
  });

  it("Suche findet EM-02 für Sprechzeiten je Sitzungssprache (de/en/hu), nur in der eigenen Sprache und nicht in anderen Szenarien", () => {
    expect(searchKnowledge("emotive", "Sprechzeiten", "de").some((r) => r.documentId === "EM-02")).toBe(true);
    expect(searchKnowledge("emotive", "opening hours", "en").some((r) => r.documentId === "EM-02")).toBe(true);
    expect(searchKnowledge("emotive", "rendelési idő", "hu").some((r) => r.documentId === "EM-02")).toBe(true);
    expect(searchKnowledge("emotive", "opening hours", "de")).toEqual([]);
    expect(searchKnowledge("emotive", "rendelési idő", "de")).toEqual([]);
    expect(searchKnowledge("hotel", "Sprechzeiten", "de").some((r) => r.documentId.startsWith("EM-"))).toBe(false);
  });

  it("rules: der Artikel stimmen mit SCENARIO_RULE_CONSTANTS überein und sind nicht leer", () => {
    expect(checkRuleConsistency(SCENARIO_RULE_CONSTANTS).filter((i) => i.documentId.startsWith("EM-"))).toEqual([]);
    expect(byId("EM-02").rules).toEqual({
      slot_minutes: SCENARIO_RULE_CONSTANTS.emotive!.slot_minutes,
      offer_valid_minutes: SCENARIO_RULE_CONSTANTS.emotive!.offer_valid_minutes,
      max_slots_per_search: SCENARIO_RULE_CONSTANTS.emotive!.max_slots_per_search,
    });
    expect(byId("EM-03").rules).toEqual({ case_summary_max_chars: SCENARIO_RULE_CONSTANTS.emotive!.case_summary_max_chars });
  });

  it("Zahlen im Fließtext entsprechen EMOTIVE_RULES", () => {
    const em02 = text("EM-02");
    expect(em02).toContain(`${EMOTIVE_RULES.OFFICE_HOURS_START} bis ${EMOTIVE_RULES.OFFICE_HOURS_END} Uhr`);
    expect(em02).toContain(`${EMOTIVE_RULES.SLOT_MINUTES} Minuten je Termin`);
    expect(em02).toContain(`**${EMOTIVE_RULES.OFFER_VALID_MINUTES} Minuten.**`);
    expect(em02).toContain("höchstens **drei** Vorschläge");
    expect(EMOTIVE_RULES.MAX_SLOTS_PER_SEARCH).toBe(3);
    const em03 = text("EM-03");
    expect(em03).toContain(`**${EMOTIVE_RULES.CALLBACK_HOURS_START} und ${EMOTIVE_RULES.CALLBACK_HOURS_END} Uhr**`);
    expect(em03).toContain(`höchstens **${EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS} Zeichen**`);
  });

  it("englische Fassungen (E15-09b): gleiche rules wie Deutsch, Zahlen im Fließtext entsprechen EMOTIVE_RULES", () => {
    const enDoc = (id: string) => allDocs.find((d) => d.id === id && d.language === "en")!;
    for (const id of IDS) expect(enDoc(id).rules, id).toEqual(byId(id).rules);
    const em02 = readFileSync(enDoc("EM-02").file, "utf8");
    expect(em02).toContain(`${EMOTIVE_RULES.OFFICE_HOURS_START} to ${EMOTIVE_RULES.OFFICE_HOURS_END}.`);
    expect(em02).toContain(`${EMOTIVE_RULES.SLOT_MINUTES} minutes per appointment`);
    expect(em02).toContain(`**${EMOTIVE_RULES.OFFER_VALID_MINUTES} minutes.**`);
    expect(em02).toContain("at most **three** suggestions");
    const em03 = readFileSync(enDoc("EM-03").file, "utf8");
    expect(em03).toContain(`**${EMOTIVE_RULES.CALLBACK_HOURS_START} and ${EMOTIVE_RULES.CALLBACK_HOURS_END}**`);
    expect(em03).toContain(`at most **${EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS} characters**`);
  });

  it("englische Fassungen (E15-09b): Fachgrenzen - nur 112, keine Gefühlserkennung behauptet", () => {
    const all = IDS.map((id) => readFileSync(allDocs.find((d) => d.id === id && d.language === "en")!.file, "utf8")).join("\n");
    expect(all).toContain("emergency medical service on 112");
    expect(all.match(/\b\d{3}\b/g)?.filter((n) => n !== "112" && n !== "200" && n !== "001")).toEqual([]);
    expect(all).not.toMatch(/\b(senses?|detects?) (how|emotion|feeling)/i);
    expect(all).toContain("No emotion recognition");
  });

  it("ungarische Fassungen (E15-09c): gleiche rules wie Deutsch, Zahlen im Fließtext entsprechen EMOTIVE_RULES", () => {
    const huDoc = (id: string) => allDocs.find((d) => d.id === id && d.language === "hu")!;
    for (const id of IDS) expect(huDoc(id).rules, id).toEqual(byId(id).rules);
    const em02 = readFileSync(huDoc("EM-02").file, "utf8");
    expect(em02).toContain(`${EMOTIVE_RULES.OFFICE_HOURS_START} és ${EMOTIVE_RULES.OFFICE_HOURS_END} óra között`);
    expect(em02).toContain(`időpontonként ${EMOTIVE_RULES.SLOT_MINUTES} perc`);
    expect(em02).toContain(`**${EMOTIVE_RULES.OFFER_VALID_MINUTES} perc.**`);
    expect(em02).toContain("legfeljebb **három** javaslat");
    const em03 = readFileSync(huDoc("EM-03").file, "utf8");
    expect(em03).toContain(`**${EMOTIVE_RULES.CALLBACK_HOURS_START} és ${EMOTIVE_RULES.CALLBACK_HOURS_END} óra között**`);
    expect(em03).toContain(`legfeljebb **${EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS} karakter**`);
  });

  it("ungarische Fassungen (E15-09c): Fachgrenzen - nur 112, keine Gefühlserkennung behauptet, Praxis hat abgesagt", () => {
    const all = IDS.map((id) => readFileSync(allDocs.find((d) => d.id === id && d.language === "hu")!.file, "utf8")).join("\n");
    expect(all).toContain("**mentőszolgálatra, 112**");
    expect(all.match(/\b\d{3}\b/g)?.filter((n) => n !== "112" && n !== "200" && n !== "001")).toEqual([]);
    expect(all).not.toMatch(/felismertem|felismerjük|érzékelem|érzékeljük|észlelem|kihallom/i);
    expect(all).toContain("„Felismeri, hogyan érzem magam?” kérdésre a válasz: nem.");
    expect(all).toContain("Nincs érzelemfelismerés");
    expect(all).toContain("kontrollidőpontját a rendelő rövid határidővel lemondta");
  });
});
