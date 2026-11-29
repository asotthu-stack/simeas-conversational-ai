import type { KnowledgeSearchResult, ScenarioId } from "@simeas/shared";
import { ScenarioIdSchema } from "@simeas/shared";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Deterministische Wissenssuche (Auftrag E8-01 §5, Briefing §4.2): Dokumente liegen als
 * `knowledge/<scenario>/<ID>.md` im Repo mit YAML-Frontmatter (`id`, `version`, `language`,
 * `valid_from`, `title`, `tags`, optional `rules`). Kein Vektordienst - Suche über ID, Titel,
 * Tags und Begriffe im Text (Briefing §4.2: "eine deterministische Suche ... ist zunächst
 * ausreichend"). Die eigentlichen Dokumente (SV-01…, TS-01…, HT-01…) kommen mit den
 * Szenarien (E8-03/05/07); hier nur Lader, Validierung, Suche und zwei Testfixtures
 * (`apps/api/test/fixtures/knowledge/`).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
/** apps/api/(src|dist)/lib -> Repo-Wurzel/knowledge (gleiche relative Tiefe in dev und build). */
export const DEFAULT_KNOWLEDGE_DIR = path.join(here, "..", "..", "..", "..", "knowledge");

const FrontmatterSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  language: z.string().min(1),
  valid_from: z.string().min(1),
  title: z.string().min(1),
  tags: z.array(z.string()).default([]),
  rules: z.record(z.string(), z.number()).optional(),
});

export interface KnowledgeDocument {
  id: string;
  scenario: ScenarioId;
  version: string;
  language: string;
  validFrom: string;
  title: string;
  tags: string[];
  rules?: Record<string, number>;
  body: string;
  file: string;
}

/**
 * Minimaler Frontmatter-Parser (kein YAML-Abhängigkeit, Briefing §4.2 "kein Vektordienst" im
 * selben Sparsamkeits-Sinn: die hier benötigte Grammatik ist klein genug, um sie selbst zu
 * parsen). Unterstützt `key: value`, `key: [a, b]` und einen einzigen Verschachtelungsgrad
 * (`rules:` gefolgt von eingerückten `key: zahl`-Zeilen) - mehr braucht das Frontmatter-Schema
 * oben nicht.
 */
function parseFrontmatter(text: string, file: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) {
    throw new Error(`Wissensdokument ${file}: kein Frontmatter (erwartet "---" am Anfang der Datei).`);
  }
  const [, frontmatterText, body] = match;
  const result: Record<string, unknown> = {};
  let nestedKey: string | null = null;
  let nestedMap: Record<string, number> | null = null;

  for (const line of frontmatterText.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const isIndented = /^\s/.test(line);
    if (isIndented && nestedKey && nestedMap) {
      const nestedMatch = /^\s+([\w.-]+):\s*(.+)$/.exec(line);
      if (!nestedMatch) {
        throw new Error(`Wissensdokument ${file}: ungültige eingerückte Zeile unter "${nestedKey}": "${line}".`);
      }
      const numeric = Number(nestedMatch[2].trim());
      if (!Number.isFinite(numeric)) {
        throw new Error(`Wissensdokument ${file}: "${nestedKey}.${nestedMatch[1]}" ist keine Zahl ("${nestedMatch[2]}").`);
      }
      nestedMap[nestedMatch[1]] = numeric;
      continue;
    }

    const topMatch = /^([\w.-]+):\s*(.*)$/.exec(line);
    if (!topMatch) {
      throw new Error(`Wissensdokument ${file}: ungültige Frontmatter-Zeile "${line}".`);
    }
    const [, key, rawValue] = topMatch;
    const value = rawValue.trim();
    nestedKey = null;
    nestedMap = null;

    if (value === "") {
      nestedKey = key;
      nestedMap = {};
      result[key] = nestedMap;
      continue;
    }
    if (value.startsWith("[") && value.endsWith("]")) {
      result[key] = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^["']|["']$/g, ""))
        .filter((item) => item.length > 0);
      continue;
    }
    result[key] = value.replace(/^["']|["']$/g, "");
  }

  return { frontmatter: result, body: body.trim() };
}

function loadDocument(scenario: ScenarioId, filePath: string): KnowledgeDocument {
  const raw = readFileSync(filePath, "utf8");
  const { frontmatter, body } = parseFrontmatter(raw, filePath);
  const parsed = FrontmatterSchema.safeParse(frontmatter);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Wissensdokument ${filePath}: ungültiges Frontmatter (${issues}).`);
  }
  return {
    id: parsed.data.id,
    scenario,
    version: parsed.data.version,
    language: parsed.data.language,
    validFrom: parsed.data.valid_from,
    title: parsed.data.title,
    tags: parsed.data.tags,
    rules: parsed.data.rules,
    body,
    file: filePath,
  };
}

/**
 * Lädt und validiert die gesamte Wissensbasis (Auftrag E8-01 §5: "doppelte IDs, fehlende
 * Felder -> Start/Test schlägt fehl"). Fehlt `baseDir` (z. B. weil noch keine
 * Szenario-Dokumente existieren, wie unmittelbar nach diesem Auftrag), liefert die Funktion
 * eine leere Liste statt zu scheitern - ein leeres Verzeichnis ist kein Validierungsfehler.
 */
export function loadKnowledgeBase(baseDir: string = DEFAULT_KNOWLEDGE_DIR): KnowledgeDocument[] {
  let scenarioDirs: string[];
  try {
    scenarioDirs = readdirSync(baseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const documents: KnowledgeDocument[] = [];
  // Auftrag E10-02c §2: eine ID darf zweimal vorkommen, einmal je Sprache (`<ID>.md` und
  // `<ID>.en.md`, gleiche ID/Version, unterschiedliches `language`) - ein echter Fehler ist erst
  // dieselbe ID in derselben Sprache (Tippfehler/Kopie), deshalb Schlüssel `id:language`.
  const seenIds = new Map<string, string>();

  for (const dirName of scenarioDirs) {
    const scenarioResult = ScenarioIdSchema.safeParse(dirName);
    if (!scenarioResult.success) {
      throw new Error(`Wissensbasis ${baseDir}: Verzeichnis "${dirName}" ist kein bekanntes Szenario (${ScenarioIdSchema.options.join("|")}).`);
    }
    const scenario = scenarioResult.data;
    const scenarioDir = path.join(baseDir, dirName);
    const files = readdirSync(scenarioDir).filter((name) => name.endsWith(".md"));
    for (const fileName of files) {
      const doc = loadDocument(scenario, path.join(scenarioDir, fileName));
      const seenKey = `${doc.id}:${doc.language}`;
      const previous = seenIds.get(seenKey);
      if (previous) {
        throw new Error(`Wissensbasis ${baseDir}: doppelte Dokument-ID "${doc.id}" für Sprache "${doc.language}" (${previous} und ${doc.file}).`);
      }
      seenIds.set(seenKey, doc.file);
      documents.push(doc);
    }
  }

  return documents.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.id.localeCompare(b.id));
}

/**
 * Auftrag E11-02b §2: ungarische Suchbegriffe tragen häufig Fallendungen (Akkusativ "-t",
 * Kausalis-Finalis "-ért" usw.), die im Quelltext meist nur in der Grundform stehen
 * ("reggeli" statt "reggelit"/"reggeliért"). Für `language === "hu"` wird der Suchbegriff
 * daher um eine bekannte Endung gekürzt, bevor er gegen Titel/Tags/Text geprüft wird - die
 * de/en-Suche bleibt davon unberührt (siehe `searchKnowledge` unten).
 */
const HU_SUFFIXES = [
  "ért", "ban", "ben", "ból", "ből", "ról", "ről", "tól", "től", "nak", "nek",
  "val", "vel", "nál", "nél", "kor", "hoz", "hez", "höz", "ba", "be", "ra", "re", "ig",
  "ok", "ek", "ak", "ök", "at", "et", "ot", "öt", "it", "t", "k",
].sort((a, b) => b.length - a.length);

function huStem(term: string): string {
  for (const suffix of HU_SUFFIXES) {
    if (term.length - suffix.length >= 3 && term.endsWith(suffix)) {
      return term.slice(0, term.length - suffix.length);
    }
  }
  return term;
}

const EXCERPT_LENGTH = 220;

function excerptFor(body: string, terms: string[]): string {
  const lowerBody = body.toLowerCase();
  let hitIndex = -1;
  for (const term of terms) {
    const idx = lowerBody.indexOf(term);
    if (idx >= 0 && (hitIndex === -1 || idx < hitIndex)) {
      hitIndex = idx;
    }
  }
  const start = hitIndex >= 0 ? Math.max(0, hitIndex - 40) : 0;
  const excerpt = body.slice(start, start + EXCERPT_LENGTH).trim();
  return start > 0 ? `…${excerpt}` : excerpt;
}

/**
 * Deterministische Suche (Auftrag E8-01 §5): ID-Treffer zählt am stärksten, danach Tags,
 * Titel, dann Fließtext. Ergebnis: `documentId`, `version`, `title`, ein kurzer Auszug -
 * genau der Vertrag aus `packages/shared/src/knowledge.ts`.
 *
 * Auftrag E10-02c §2: zusätzlich nach `language` gefiltert (Sitzungssprache, `sessions.language`)
 * - eine Sitzung sieht nur Dokumente ihrer eigenen Sprache. Fehlt für eine Sprache ein Dokument,
 * liefert die Suche für diese ID in dieser Sprache keinen Treffer - kein stillschweigender
 * Rückgriff auf die jeweils andere Sprache.
 */
export function searchKnowledge(scenario: ScenarioId, query: string, language: string, baseDir: string = DEFAULT_KNOWLEDGE_DIR): KnowledgeSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  const terms = q.split(/\s+/).filter((term) => term.length > 0);
  const docs = loadKnowledgeBase(baseDir).filter((doc) => doc.scenario === scenario && doc.language === language);

  const scored = docs
    .map((doc) => {
      const idLower = doc.id.toLowerCase();
      const titleLower = doc.title.toLowerCase();
      const tagsLower = doc.tags.map((tag) => tag.toLowerCase());
      const bodyLower = doc.body.toLowerCase();

      let score = 0;
      if (idLower === q) score += 100;
      else if (idLower.includes(q)) score += 40;
      for (const term of terms) {
        const effectiveTerm = language === "hu" ? huStem(term) : term;
        if (tagsLower.includes(effectiveTerm)) score += 20;
        if (titleLower.includes(effectiveTerm)) score += 15;
        if (bodyLower.includes(effectiveTerm)) score += 5;
      }
      return { doc, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id));

  return scored.slice(0, 5).map(({ doc }) => ({
    documentId: doc.id,
    version: doc.version,
    title: doc.title,
    excerpt: excerptFor(doc.body, terms),
  }));
}

export interface RuleConsistencyIssue {
  documentId: string;
  key: string;
  expected: number;
  actual: number;
}

/**
 * Konsistenz-Hook (Auftrag E8-01 §5): vergleicht `rules`-Zahlwerte aus der Wissensbasis gegen
 * eine je Szenario registrierte Regelkonstante (`lib/scenario-rules.ts`). Ein Schlüssel, der in
 * der Wissensbasis, aber nicht in der Registrierung vorkommt, ist noch keine Inkonsistenz
 * (die Registrierung wird erst mit den echten Szenarioregeln vollständig, E8-03/05/07) - nur
 * ein tatsächlicher Wertunterschied bei einem beiderseits bekannten Schlüssel zählt.
 */
export function checkRuleConsistency(constants: Partial<Record<ScenarioId, Record<string, number>>>, baseDir: string = DEFAULT_KNOWLEDGE_DIR): RuleConsistencyIssue[] {
  const issues: RuleConsistencyIssue[] = [];
  for (const doc of loadKnowledgeBase(baseDir)) {
    if (!doc.rules) continue;
    const scenarioConstants = constants[doc.scenario];
    if (!scenarioConstants) continue;
    for (const [key, actual] of Object.entries(doc.rules)) {
      const expected = scenarioConstants[key];
      if (expected !== undefined && expected !== actual) {
        issues.push({ documentId: doc.id, key, expected, actual });
      }
    }
  }
  return issues;
}
