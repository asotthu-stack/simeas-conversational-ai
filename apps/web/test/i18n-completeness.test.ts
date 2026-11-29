import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import de from "../src/i18n/de.json";
import en from "../src/i18n/en.json";
import hu from "../src/i18n/hu.json";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(__dirname, "..", "src");
const KEY_PATTERN = /\bt\(\s*["']([a-zA-Z0-9_.]+)["']/g;

function collectSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return collectSourceFiles(fullPath);
    if (/\.(ts|tsx)$/.test(entry.name)) return [fullPath];
    return [];
  });
}

describe("i18n-Vollständigkeit", () => {
  it("jeder über t(\"…\") mit Literal aufgerufene Schlüssel existiert in de.json", () => {
    const usedKeys = new Set<string>();

    for (const file of collectSourceFiles(SRC_DIR)) {
      const content = readFileSync(file, "utf-8");
      for (const match of content.matchAll(KEY_PATTERN)) {
        usedKeys.add(match[1]);
      }
    }

    expect(usedKeys.size).toBeGreaterThan(0);

    const dictionary: Record<string, string> = de;
    const missing = [...usedKeys].filter((key) => !(key in dictionary));

    expect(missing).toEqual([]);
  });

  // Auftrag E10-01 §B2: `en.json` darf `admin.*` auslassen (Rückfall auf `de`), muss aber jeden
  // übrigen Schlüssel aus `de.json` abdecken - mit nicht-leerem Wert und denselben `{platzhalter}`.
  it("en.json enthält jeden Nicht-Admin-Schlüssel aus de.json, nicht leer, mit denselben Platzhaltern", () => {
    const deDictionary: Record<string, string> = de;
    const enDictionary: Record<string, string> = en;
    const nonAdminKeys = Object.keys(deDictionary).filter((key) => !key.startsWith("admin."));

    const missing = nonAdminKeys.filter((key) => !(key in enDictionary));
    expect(missing).toEqual([]);

    const empty = nonAdminKeys.filter((key) => enDictionary[key].trim() === "");
    expect(empty).toEqual([]);

    function placeholders(text: string): string {
      return [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1]).sort().join(",");
    }
    const placeholderMismatches = nonAdminKeys.filter((key) => placeholders(deDictionary[key]) !== placeholders(enDictionary[key]));
    expect(placeholderMismatches).toEqual([]);
  });

  // Auftrag E11-01a §2: wie oben für en.json - hu.json darf admin.* auslassen, muss aber jeden
  // übrigen Schlüssel aus de.json abdecken, nicht leer, mit denselben {platzhalter}.
  it("hu.json enthält jeden Nicht-Admin-Schlüssel aus de.json, nicht leer, mit denselben Platzhaltern", () => {
    const deDictionary: Record<string, string> = de;
    const huDictionary: Record<string, string> = hu;
    const nonAdminKeys = Object.keys(deDictionary).filter((key) => !key.startsWith("admin."));

    const missing = nonAdminKeys.filter((key) => !(key in huDictionary));
    expect(missing).toEqual([]);

    const empty = nonAdminKeys.filter((key) => huDictionary[key].trim() === "");
    expect(empty).toEqual([]);

    function placeholders(text: string): string {
      return [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1]).sort().join(",");
    }
    const placeholderMismatches = nonAdminKeys.filter((key) => placeholders(deDictionary[key]) !== placeholders(huDictionary[key]));
    expect(placeholderMismatches).toEqual([]);
  });
});
