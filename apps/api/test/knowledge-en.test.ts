import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_KNOWLEDGE_DIR, loadKnowledgeBase, searchKnowledge } from "../src/lib/knowledge.js";

/**
 * Auftrag E10-02c §1: prüft die 29 englischen Wissensdokumente (seit E15-09b 37, mit `emotive`) (`knowledge/<szenario>/<ID>.en.md`)
 * gegen ihre deutschen Quellen - gleiche ID/Version, `language` de/en, und alle Zahlen (Regex auf
 * Ziffernfolgen über die ganze Datei, also auch Frontmatter-Daten/`rules`-Werte) identisch. Läuft
 * gegen das echte `knowledge/`-Verzeichnis, keine Fixtures - das IST die Wissensbasis.
 */

function digitSequences(text: string): string[] {
  return (text.match(/\d+/g) ?? []).slice().sort();
}

/**
 * Einzige bekannte Abweichung (Auftrag E10-02c0, `git show d47408c:Docs/Wissensbasis-EN-Entwurf/LISTE.md`):
 * die deutsche Frage „Kann ich erst um 23 Uhr anreisen?“ nennt die Stunde ohne Minutenangabe; die
 * englische Fassung schreibt „as late as 23:00“ (23 Uhr = 23:00, inhaltlich exakt gleich), wodurch
 * eine zusätzliche Ziffernfolge „00“ entsteht. Bewusst akzeptiert, keine inhaltliche Abweichung.
 */
const ACCEPTED_EXTRA_NUMBERS_IN_EN: Record<string, string[]> = {
  "HT-04": ["00"],
};

describe("Englische Wissensbasis - Vollständigkeit und Zahlentreue (Auftrag E10-02c §1)", () => {
  const allDocs = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR);
  // `emotive` (Auftrag E15-03) hat seit E15-09b ebenfalls englische Fassungen: 29 + 8 = 37 Paare.
  const deDocs = allDocs.filter((d) => d.language === "de");
  const enDocs = allDocs.filter((d) => d.language === "en");

  it("has one German and one English document for each of the 37 IDs", () => {
    expect(deDocs).toHaveLength(37);
    expect(enDocs).toHaveLength(37);
    expect(enDocs.map((d) => d.id).sort()).toEqual(deDocs.map((d) => d.id).sort());
  });

  it.each(deDocs.map((d) => d.id).sort())("%s: same scenario/version, language de/en, numbers match the German source", (id) => {
    const de = deDocs.find((d) => d.id === id)!;
    const en = enDocs.find((d) => d.id === id)!;
    expect(en, `missing English document for ${id}`).toBeDefined();
    expect(en.scenario).toBe(de.scenario);
    expect(en.version).toBe(de.version);
    expect(de.language).toBe("de");
    expect(en.language).toBe("en");

    const deNumbers = digitSequences(readFileSync(de.file, "utf8"));
    const enNumbers = digitSequences(readFileSync(en.file, "utf8"));
    const expectedEnNumbers = [...deNumbers, ...(ACCEPTED_EXTRA_NUMBERS_IN_EN[id] ?? [])].sort();
    expect(enNumbers).toEqual(expectedEnNumbers);
  });
});

describe("hotel_search_knowledge – englische Suchbegriffe in einer en-Sitzung (Auftrag E10-02c §2)", () => {
  it('finds HT-05 for "breakfast price for children"', () => {
    const results = searchKnowledge("hotel", "breakfast price for children", "en");
    expect(results.some((r) => r.documentId === "HT-05")).toBe(true);
  });

  it('finds HT-04 for "late checkout fee"', () => {
    const results = searchKnowledge("hotel", "late checkout fee", "en");
    expect(results.some((r) => r.documentId === "HT-04")).toBe(true);
  });
});

describe("service_search_knowledge – englische Suchbegriffe in einer en-Sitzung (Auftrag E10-02c §2)", () => {
  it('finds SV-03 for "rescheduling deadline"', () => {
    const results = searchKnowledge("support", "rescheduling deadline", "en");
    expect(results.some((r) => r.documentId === "SV-03")).toBe(true);
  });

  it('finds SV-04 for "free repair within how many days"', () => {
    const results = searchKnowledge("support", "free repair within how many days", "en");
    expect(results.some((r) => r.documentId === "SV-04")).toBe(true);
  });
});

describe("tech_search_knowledge – englische Suchbegriffe in einer en-Sitzung (Auftrag E10-02c §2)", () => {
  it('finds TS-05 for "node not responding"', () => {
    const results = searchKnowledge("techsupport", "node not responding", "en");
    expect(results.some((r) => r.documentId === "TS-05")).toBe(true);
  });

  it('finds TS-04 for "wifi is slow in one room"', () => {
    const results = searchKnowledge("techsupport", "wifi is slow in one room", "en");
    expect(results.some((r) => r.documentId === "TS-04")).toBe(true);
  });
});

describe("Suchergebnisse bleiben sprachrein (Auftrag E10-02c §2)", () => {
  it("an en session never receives a German document via hotel_search_knowledge", () => {
    for (const query of ["Minibar", "Frühstück", "HT-05"]) {
      const results = searchKnowledge("hotel", query, "en");
      for (const result of results) {
        const doc = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR).find((d) => d.id === result.documentId && d.scenario === "hotel" && d.language === "en");
        expect(doc, `result ${result.documentId} for query "${query}" must resolve to an English document`).toBeDefined();
      }
    }
  });

  it("a de session never receives an English document via tech_search_knowledge", () => {
    for (const query of ["node", "connection", "TS-05"]) {
      const results = searchKnowledge("techsupport", query, "de");
      for (const result of results) {
        const doc = loadKnowledgeBase(DEFAULT_KNOWLEDGE_DIR).find((d) => d.id === result.documentId && d.scenario === "techsupport" && d.language === "de");
        expect(doc, `result ${result.documentId} for query "${query}" must resolve to a German document`).toBeDefined();
      }
    }
  });
});
