import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const workflowsRoot = path.join(here, "..", "..", "..", "workflows");

/**
 * Extrahiert den Ausdruck, der einem `display:`-Schlüssel im n8n-Code-Knoten zugewiesen wird -
 * von der ersten Klammer (`{` oder `(`, auch über ein vorangestelltes Bezeichnerwort wie
 * "omitEmpty" hinweg) bis zur dazu passenden schließenden Klammer. Kein vollständiger
 * JS-Parser, reicht aber für diesen handgeschriebenen, klammerbalancierten Code.
 */
function extractDisplayExpression(code: string, afterColonIndex: number): string {
  let i = afterColonIndex;
  while (/\s/.test(code[i])) i++;
  const start = i;
  while (/[A-Za-z0-9_]/.test(code[i])) i++;
  if (code[i] !== "{" && code[i] !== "(") {
    const fallbackEnd = code.indexOf(";", start);
    return code.slice(start, fallbackEnd === -1 ? code.length : fallbackEnd);
  }
  let depth = 0;
  let end = i;
  do {
    const c = code[end];
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
    end++;
  } while (depth > 0 && end < code.length);
  return code.slice(start, end);
}

interface DisplayOccurrence {
  file: string;
  node: string;
  expression: string;
}

function collectDisplayOccurrences(): DisplayOccurrence[] {
  const occurrences: DisplayOccurrence[] = [];
  const files = readdirSync(workflowsRoot).filter((f) => f.endsWith(".json"));
  for (const file of files) {
    const data = JSON.parse(readFileSync(path.join(workflowsRoot, file), "utf8")) as { nodes?: Array<{ name: string; parameters?: { jsCode?: string } }> };
    for (const node of data.nodes ?? []) {
      const code = node.parameters?.jsCode;
      if (!code) continue;
      const regex = /display\s*:/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(code))) {
        const expression = extractDisplayExpression(code, match.index + match[0].length);
        occurrences.push({ file, node: node.name, expression });
      }
    }
  }
  return occurrences;
}

/**
 * Auftrag E14-01 §5: nagelt fest, dass kein `display`-Bauknoten mehr ein unverwahrtes `null`
 * erzeugen kann - n8n baut optionale Anzeigefelder regelmäßig als `wert || null` oder
 * `bedingung ? wert : null` (Befund PM 11.10.2026, Service-Hotline-Buchung). Ein Ausdruck darf
 * weiterhin `null` als Fallback enthalten, muss dann aber denselben, gemeinsam vereinbarten
 * `omitEmpty(...)`-Filter (Auftrag E14-01 §2.2) im selben Ausdruck durchlaufen, der `null`-
 * Schlüssel vor dem Versand entfernt - sonst würde ein zukünftiger Handumbau denselben Fehler
 * wiederholen, ohne dass ein Test anschlägt.
 */
describe("workflows/*.json: display darf nie ein unverwahrtes literales null erzeugen (Auftrag E14-01 §5)", () => {
  const occurrences = collectDisplayOccurrences();

  it("found at least one display: occurrence to check (Testaufbau-Sicherung)", () => {
    expect(occurrences.length).toBeGreaterThan(20);
  });

  it.each(occurrences.map((o) => [`${o.file} :: ${o.node}`, o] as const))("%s", (_label, occurrence) => {
    const hasNull = /\bnull\b/.test(occurrence.expression);
    const hasOmitEmpty = /\bomitEmpty\b/.test(occurrence.expression);
    if (hasNull && !hasOmitEmpty) {
      throw new Error(
        `${occurrence.file} :: ${occurrence.node}: display-Ausdruck kann "null" erzeugen, ist aber nicht mit omitEmpty() gefiltert:\n${occurrence.expression}`,
      );
    }
  });
});
