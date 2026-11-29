import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import de from "../../src/i18n/de.json";
import en from "../../src/i18n/en.json";

/**
 * Auftrag E15-09b §3: Patientenservice auf Englisch. `en.json` hat genau die Schlüssel von `de.json`
 * ohne `admin.*` (keine verlorenen, keine neuen), alle `emotive`-Schlüssel sind übersetzt, die
 * Texte zählen fünf Szenarien, und der englische Text behauptet keine Gefühlserkennung.
 */
const deDictionary: Record<string, string> = de;
const enDictionary: Record<string, string> = en;
const emotiveKeys = Object.keys(enDictionary).filter((key) => key.includes(".emotive."));

// Schlüssel, deren englischer Wert zu Recht dem deutschen gleicht (nur Platzhalter und Zeichen).
const IDENTICAL_ALLOWED = new Set(["realScenario.emotive.adapt.observedItem"]);

describe("en.json - Patientenservice (Auftrag E15-09b)", () => {
  it("hat dieselben Nicht-Admin-Schlüssel wie de.json - keine verlorenen, keine neuen", () => {
    const deKeys = Object.keys(deDictionary).filter((key) => !key.startsWith("admin.")).sort();
    expect(Object.keys(enDictionary).sort()).toEqual(deKeys);
  });

  it("enthält 88 emotive-Schlüssel, alle übersetzt (kein deutscher Platzhalter)", () => {
    expect(emotiveKeys).toHaveLength(88); // E15-09i: + scenario.emotive.result
    const untranslated = emotiveKeys.filter((key) => !IDENTICAL_ALLOWED.has(key) && enDictionary[key] === deDictionary[key]);
    expect(untranslated).toEqual([]);
    const germanLooking = emotiveKeys.filter((key) => /[äöüÄÖÜß]|\b(und|der|die|das|nicht|Sie|Termin|Vorgang|Uhr)\b/.test(enDictionary[key]));
    expect(germanLooking).toEqual([]);
  });

  it("behält Markdown-Auszeichnungen und Platzhalter der deutschen Fassung", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    const bold = (text: string) => (text.match(/\*\*/g) ?? []).length;
    expect(emotiveKeys.filter((key) => placeholders(enDictionary[key]) !== placeholders(deDictionary[key]))).toEqual([]);
    expect(emotiveKeys.filter((key) => bold(enDictionary[key]) !== bold(deDictionary[key]))).toEqual([]);
  });

  it("behauptet keine Gefühlserkennung und nennt die Absage durch die Praxis (B-01)", () => {
    const all = emotiveKeys.map((key) => enDictionary[key]).join("\n");
    expect(all).not.toMatch(/\b(senses?|detects?|reads?) (how|your|emotion|feeling|mood)/i);
    expect(enDictionary["realScenario.emotive.appointments.cancelledBadge"]).toBe("Cancelled by the practice");
    expect(enDictionary["realScenario.emotive.preface.tested"]).toContain("**There is no audio analysis: your emotional state is not measured.**");
  });

  it("zählt fünf Szenarien statt vier und nennt den Patientenservice in den Aufzählungen", () => {
    const keys = [
      "meta.home.description",
      "meta.demo.description",
      "demo.scenarioPicker.allEnglishUnavailable.body",
      "page.howItWorks.section.dialog.body",
      "page.about.section.project.body",
      "page.about.section.role.body",
    ];
    for (const key of keys) {
      expect(enDictionary[key], key).not.toMatch(/\bfour\b/i);
      expect(enDictionary[key], key).toMatch(/\bfive\b/i);
    }
    expect(enDictionary["meta.demo.description"]).toContain("patient service");
    expect(enDictionary["page.about.section.project.body"]).toContain("patient service");
  });

  it("statische Meta-Beschreibung von /en (build-en-index.mjs) entspricht meta.home.description", () => {
    const script = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "build-en-index.mjs"), "utf-8");
    expect(script).toContain(JSON.stringify(enDictionary["meta.home.description"]));
  });
});
