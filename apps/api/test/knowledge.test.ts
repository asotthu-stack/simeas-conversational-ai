import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkRuleConsistency, loadKnowledgeBase, searchKnowledge } from "../src/lib/knowledge.js";

// Auftrag E8-01 §5 (Briefing §4.2): deterministische Wissenssuche, keine echten Szenario-
// Dokumente in diesem Auftrag - eigenes temporäres Verzeichnis je Test statt der beiden
// festen Fixtures unter test/fixtures/knowledge/ (die decken den "gültiger Bestand"-Fall ab,
// hier zusätzlich die Validierungsfehler).

const FIXTURE_DIR = path.join(import.meta.dirname, "fixtures", "knowledge");

function writeDoc(dir: string, scenario: string, fileName: string, frontmatter: string, body = "Textkörper."): void {
  const scenarioDir = path.join(dir, scenario);
  mkdirSync(scenarioDir, { recursive: true });
  writeFileSync(path.join(scenarioDir, fileName), `---\n${frontmatter}\n---\n\n${body}\n`, "utf8");
}

describe("loadKnowledgeBase – Laden und Validieren (Auftrag E8-01 §5)", () => {
  let tempDir: string;

  afterEach(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns an empty list for a non-existent directory (not a validation error)", () => {
    expect(loadKnowledgeBase(path.join(tmpdir(), `simeas-knowledge-missing-${Date.now()}`))).toEqual([]);
  });

  it("loads the two shipped test fixtures under test/fixtures/knowledge/ with all fields parsed", () => {
    const docs = loadKnowledgeBase(FIXTURE_DIR);
    expect(docs).toHaveLength(2);
    const withRules = docs.find((d) => d.id === "SV-TEST-01")!;
    expect(withRules).toMatchObject({ scenario: "support", version: "1", language: "de", validFrom: "2026-01-01", tags: ["nachbesserung", "frist", "testfixture"] });
    expect(withRules.rules).toEqual({ nachbesserungsfrist_tage: 7 });
    const withoutRules = docs.find((d) => d.id === "SV-TEST-02")!;
    expect(withoutRules.rules).toBeUndefined();
    expect(withoutRules.tags).toEqual(["umbuchung", "termin", "testfixture"]);
  });

  it("fails on a duplicate ID across scenarios (same language)", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-dup-"));
    writeDoc(tempDir, "support", "a.md", 'id: DUP-01\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: Erstes Dokument');
    writeDoc(tempDir, "hotel", "b.md", 'id: DUP-01\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: Zweites Dokument');
    expect(() => loadKnowledgeBase(tempDir)).toThrow(/doppelte Dokument-ID "DUP-01"/);
  });

  it("allows the same ID twice when the language differs (a translation pair, Auftrag E10-02c)", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-pair-"));
    writeDoc(tempDir, "support", "a.md", 'id: SV-PAIR\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: Deutscher Titel');
    writeDoc(tempDir, "support", "a.en.md", 'id: SV-PAIR\nversion: "1"\nlanguage: en\nvalid_from: 2026-01-01\ntitle: English title');
    const docs = loadKnowledgeBase(tempDir);
    expect(docs).toHaveLength(2);
    expect(docs.map((d) => d.language).sort()).toEqual(["de", "en"]);
  });

  it("still fails on a duplicate ID+language pair (e.g. a copy-paste mistake)", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-dup-lang-"));
    writeDoc(tempDir, "support", "a.md", 'id: SV-PAIR\nversion: "1"\nlanguage: en\nvalid_from: 2026-01-01\ntitle: First');
    writeDoc(tempDir, "support", "b.md", 'id: SV-PAIR\nversion: "1"\nlanguage: en\nvalid_from: 2026-01-01\ntitle: Second');
    expect(() => loadKnowledgeBase(tempDir)).toThrow(/doppelte Dokument-ID "SV-PAIR" für Sprache "en"/);
  });

  it("fails when a required field (title) is missing", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-missing-field-"));
    writeDoc(tempDir, "support", "a.md", 'id: SV-X\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01');
    expect(() => loadKnowledgeBase(tempDir)).toThrow(/ungültiges Frontmatter/);
  });

  it("fails when a scenario directory name is not a known scenario", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-bad-scenario-"));
    writeDoc(tempDir, "not-a-scenario", "a.md", 'id: X-1\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: X');
    expect(() => loadKnowledgeBase(tempDir)).toThrow(/kein bekanntes Szenario/);
  });
});

describe("searchKnowledge – deterministische Suche (Auftrag E8-01 §5)", () => {
  it("finds a document by exact ID with the highest score", () => {
    const results = searchKnowledge("support", "SV-TEST-01", "de", FIXTURE_DIR);
    expect(results[0]).toMatchObject({ documentId: "SV-TEST-01", version: "1", title: "Testfixture Nachbesserungsregel" });
  });

  it("finds a document by a tag term and returns a short excerpt", () => {
    const results = searchKnowledge("support", "Umbuchung", "de", FIXTURE_DIR);
    expect(results.some((r) => r.documentId === "SV-TEST-02")).toBe(true);
    expect(results[0].excerpt.length).toBeGreaterThan(0);
    expect(results[0].excerpt.length).toBeLessThan(300);
  });

  it("is scoped to the given scenario - a hotel query finds nothing in the support fixtures", () => {
    expect(searchKnowledge("hotel", "Nachbesserung", "de", FIXTURE_DIR)).toEqual([]);
  });

  it("returns an empty list for an empty query", () => {
    expect(searchKnowledge("support", "   ", "de", FIXTURE_DIR)).toEqual([]);
  });
});

describe("searchKnowledge – Sprachfilter (Auftrag E10-02c §2)", () => {
  let tempDir: string;

  afterEach(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it("an en session only sees the English document of a translated pair, a de session only the German one", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-lang-"));
    writeDoc(
      tempDir,
      "support",
      "a.md",
      'id: SV-PAIR\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: Umbuchungsregel\ntags: [umbuchung]',
      "Termine lassen sich bis 24 Stunden vorher kostenfrei umbuchen.",
    );
    writeDoc(
      tempDir,
      "support",
      "a.en.md",
      'id: SV-PAIR\nversion: "1"\nlanguage: en\nvalid_from: 2026-01-01\ntitle: Rescheduling rule\ntags: [rescheduling]',
      "Appointments can be rescheduled free of charge up to 24 hours in advance.",
    );

    const deResults = searchKnowledge("support", "Umbuchung", "de", tempDir);
    expect(deResults.map((r) => r.documentId)).toEqual(["SV-PAIR"]);
    expect(deResults[0].title).toBe("Umbuchungsregel");

    const enResults = searchKnowledge("support", "rescheduling", "en", tempDir);
    expect(enResults.map((r) => r.documentId)).toEqual(["SV-PAIR"]);
    expect(enResults[0].title).toBe("Rescheduling rule");

    // A German query term finds nothing in the en session - no silent fallback to the other language.
    expect(searchKnowledge("support", "Umbuchung", "en", tempDir)).toEqual([]);
  });

  it("a document missing for one language is not silently replaced by the other language's document", () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "simeas-knowledge-missing-lang-"));
    writeDoc(
      tempDir,
      "support",
      "a.md",
      'id: SV-DE-ONLY\nversion: "1"\nlanguage: de\nvalid_from: 2026-01-01\ntitle: Nur deutsch\ntags: [exklusiv]',
      "Dieser Artikel existiert ausschließlich auf Deutsch.",
    );

    // Exact-ID lookup in an en session must not fall back to the German document.
    expect(searchKnowledge("support", "SV-DE-ONLY", "en", tempDir)).toEqual([]);
    // The German session still finds it.
    expect(searchKnowledge("support", "SV-DE-ONLY", "de", tempDir).map((r) => r.documentId)).toEqual(["SV-DE-ONLY"]);
  });
});

describe("checkRuleConsistency – Konsistenz-Hook (Auftrag E8-01 §5)", () => {
  it("reports no issue when the registered constant matches the document's rule value", () => {
    const issues = checkRuleConsistency({ support: { nachbesserungsfrist_tage: 7 } }, FIXTURE_DIR);
    expect(issues).toEqual([]);
  });

  it("reports an issue when the registered constant diverges from the document's rule value", () => {
    const issues = checkRuleConsistency({ support: { nachbesserungsfrist_tage: 14 } }, FIXTURE_DIR);
    expect(issues).toEqual([{ documentId: "SV-TEST-01", key: "nachbesserungsfrist_tage", expected: 14, actual: 7 }]);
  });

  it("ignores a rule key that has no registered constant yet (mechanism now, real rules later)", () => {
    expect(checkRuleConsistency({}, FIXTURE_DIR)).toEqual([]);
  });
});
