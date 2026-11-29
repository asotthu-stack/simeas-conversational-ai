import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_KNOWLEDGE_DIR, loadKnowledgeBase, searchKnowledge } from "../src/lib/knowledge.js";

/**
 * Auftrag E11-02b §2: prüft die 29 ungarischen Wissensdokumente (seit E15-09c 37, mit `emotive`) (`knowledge/<szenario>/<ID>.hu.md`)
 * gegen ihre deutschen Quellen - gleiche ID/Version, `language` de/hu, und alle Zahlen (Regex auf
 * Ziffernfolgen über die ganze Datei, also auch Frontmatter-Daten/`rules`-Werte) identisch. Läuft
 * gegen das echte `knowledge/`-Verzeichnis, keine Fixtures - das IST die Wissensbasis.
 */

function digitSequences(text: string): string[] {
  return (text.match(/\d+/g) ?? []).slice().sort();
}

/**
 * Anders als bei der englischen Übersetzung (E10-02c, HT-04 mit "23:00" statt "23 Uhr") gibt es
 * bei der ungarischen Übersetzung keine dokumentierte Ausnahme (`Docs/Ungarisch-Entwurf/
 * wissensbasis/LISTE.md`: "Alle 29 Paare sind zu 100 % identisch" - HT-04 wurde bewusst als
 * "23 órakor" ohne zusätzliche ":00"-Schreibweise übersetzt).
 */
const ACCEPTED_EXTRA_NUMBERS_IN_HU: Record<string, string[]> = {};

describe("Ungarische Wissensbasis - Vollständigkeit und Zahlentreue (Auftrag E11-02b §2)", () => {
  const allDocs = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR);
  // `emotive` (Auftrag E15-03) hat seit E15-09c ebenfalls ungarische Fassungen: 29 + 8 = 37 Paare.
  const deDocs = allDocs.filter((d) => d.language === "de");
  const huDocs = allDocs.filter((d) => d.language === "hu");

  it("has one German and one Hungarian document for each of the 37 IDs", () => {
    expect(deDocs).toHaveLength(37);
    expect(huDocs).toHaveLength(37);
    expect(huDocs.map((d) => d.id).sort()).toEqual(deDocs.map((d) => d.id).sort());
  });

  it.each(deDocs.map((d) => d.id).sort())("%s: same scenario/version, language de/hu, numbers match the German source", (id) => {
    const de = deDocs.find((d) => d.id === id)!;
    const hu = huDocs.find((d) => d.id === id)!;
    expect(hu, `missing Hungarian document for ${id}`).toBeDefined();
    expect(hu.scenario).toBe(de.scenario);
    expect(hu.version).toBe(de.version);
    expect(de.language).toBe("de");
    expect(hu.language).toBe("hu");

    const deNumbers = digitSequences(readFileSync(de.file, "utf8"));
    const huNumbers = digitSequences(readFileSync(hu.file, "utf8"));
    const expectedHuNumbers = [...deNumbers, ...(ACCEPTED_EXTRA_NUMBERS_IN_HU[id] ?? [])].sort();
    expect(huNumbers).toEqual(expectedHuNumbers);
  });
});

describe("hotel_search_knowledge – ungarische Suchbegriffe in einer hu-Sitzung (Auftrag E11-02b §2)", () => {
  it('finds HT-05 for "reggeli ára gyereknek"', () => {
    const results = searchKnowledge("hotel", "reggeli ára gyereknek", "hu");
    expect(results.some((r) => r.documentId === "HT-05")).toBe(true);
  });

  it('finds HT-07 for "átfoglalási határidő"', () => {
    const results = searchKnowledge("hotel", "átfoglalási határidő", "hu");
    expect(results.some((r) => r.documentId === "HT-07")).toBe(true);
  });
});

describe("service_search_knowledge – ungarische Suchbegriffe in einer hu-Sitzung (Auftrag E11-02b §2)", () => {
  it('finds SV-03 for "áthelyezési határidő"', () => {
    const results = searchKnowledge("support", "áthelyezési határidő", "hu");
    expect(results.some((r) => r.documentId === "SV-03")).toBe(true);
  });

  it('finds SV-04 for "hány napon belül ingyenes utótakarítás"', () => {
    const results = searchKnowledge("support", "hány napon belül ingyenes utótakarítás", "hu");
    expect(results.some((r) => r.documentId === "SV-04")).toBe(true);
  });
});

describe("tech_search_knowledge – ungarische Suchbegriffe in einer hu-Sitzung (Auftrag E11-02b §2)", () => {
  it('finds TS-05 for "a csomópont nem válaszol"', () => {
    const results = searchKnowledge("techsupport", "a csomópont nem válaszol", "hu");
    expect(results.some((r) => r.documentId === "TS-05")).toBe(true);
  });

  it('finds TS-04 for "gyenge jelerősség egy helyiségben"', () => {
    const results = searchKnowledge("techsupport", "gyenge jelerősség egy helyiségben", "hu");
    expect(results.some((r) => r.documentId === "TS-04")).toBe(true);
  });
});

describe("Ungarische Wortformen - Suffixe werden auf die Grundform zurückgeführt (Auftrag E11-02b §2)", () => {
  it('finds HT-05 for the accusative form "reggelit"', () => {
    const results = searchKnowledge("hotel", "reggelit", "hu");
    expect(results.some((r) => r.documentId === "HT-05")).toBe(true);
  });

  it('finds HT-05 for the causal-final form "reggeliért"', () => {
    const results = searchKnowledge("hotel", "reggeliért", "hu");
    expect(results.some((r) => r.documentId === "HT-05")).toBe(true);
  });
});

describe("Suchergebnisse bleiben sprachrein (Auftrag E11-02b §2)", () => {
  it("a hu session never receives a German document via hotel_search_knowledge", () => {
    for (const query of ["Minibar", "Frühstück", "HT-05"]) {
      const results = searchKnowledge("hotel", query, "hu");
      for (const result of results) {
        const doc = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR).find((d) => d.id === result.documentId && d.scenario === "hotel" && d.language === "hu");
        expect(doc, `result ${result.documentId} for query "${query}" must resolve to a Hungarian document`).toBeDefined();
      }
    }
  });

  it("a de session never receives a Hungarian document via tech_search_knowledge", () => {
    for (const query of ["csomópont", "kapcsolat", "TS-05"]) {
      const results = searchKnowledge("techsupport", query, "de");
      for (const result of results) {
        const doc = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR).find((d) => d.id === result.documentId && d.scenario === "techsupport" && d.language === "de");
        expect(doc, `result ${result.documentId} for query "${query}" must resolve to a German document`).toBeDefined();
      }
    }
  });
});
