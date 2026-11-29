import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import de from "../../src/i18n/de.json";
import hu from "../../src/i18n/hu.json";

/**
 * Auftrag E15-09c §3: Patientenservice auf Ungarisch. `hu.json` hat genau die Schlüssel von `de.json`
 * ohne `admin.*` (keine verlorenen, keine neuen), alle `emotive`-Schlüssel sind übersetzt, die
 * Texte zählen fünf Szenarien, und der ungarische Text behauptet keine Gefühlserkennung.
 */
const deDictionary: Record<string, string> = de;
const huDictionary: Record<string, string> = hu;
const emotiveKeys = Object.keys(huDictionary).filter((key) => key.includes(".emotive."));

// Schlüssel, deren ungarischer Wert zu Recht dem deutschen gleicht (nur Platzhalter und Zeichen).
const IDENTICAL_ALLOWED = new Set(["realScenario.emotive.adapt.observedItem"]);

// `\b` greift in JavaScript nicht vor ö/é - Wortgrenzen hier über Unicode-Buchstaben.
const word = (text: string) => new RegExp(`(?<!\\p{L})${text}(?!\\p{L})`, "iu");

describe("hu.json - Patientenservice (Auftrag E15-09c)", () => {
  it("hat dieselben Nicht-Admin-Schlüssel wie de.json - keine verlorenen, keine neuen", () => {
    const deKeys = Object.keys(deDictionary).filter((key) => !key.startsWith("admin.")).sort();
    expect(Object.keys(huDictionary).sort()).toEqual(deKeys);
  });

  it("enthält 88 emotive-Schlüssel, alle übersetzt (kein deutscher Platzhalter)", () => {
    expect(emotiveKeys).toHaveLength(88); // E15-09i: + scenario.emotive.result
    const untranslated = emotiveKeys.filter((key) => !IDENTICAL_ALLOWED.has(key) && huDictionary[key] === deDictionary[key]);
    expect(untranslated).toEqual([]);
    const germanLooking = emotiveKeys.filter((key) => /[äÄß]|\b(und|der|die|das|nicht|Sie|Termin|Vorgang|Uhr|Anliegen)\b/.test(huDictionary[key]));
    expect(germanLooking).toEqual([]);
  });

  it("behält Markdown-Auszeichnungen und Platzhalter der deutschen Fassung", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    const bold = (text: string) => (text.match(/\*\*/g) ?? []).length;
    expect(emotiveKeys.filter((key) => placeholders(huDictionary[key]) !== placeholders(deDictionary[key]))).toEqual([]);
    expect(emotiveKeys.filter((key) => bold(huDictionary[key]) !== bold(deDictionary[key]))).toEqual([]);
  });

  it("behauptet keine Gefühlserkennung und nennt die Absage durch die Praxis (B-01)", () => {
    const all = emotiveKeys.map((key) => huDictionary[key]).join("\n");
    // „felismer…“ (erkennen) kommt nur verneint oder als Testart („Felismerési teszthez“) vor, nie als Fähigkeit.
    expect(all).not.toMatch(/felismeri|felismerjük|érzékeli|érzékeljük|kihallja|észleli/i);
    expect(huDictionary["realScenario.emotive.appointments.cancelledBadge"]).toBe("A rendelő lemondta");
    expect(huDictionary["realScenario.emotive.preface.tested"]).toContain("**Hangelemzés nem történik: az érzelmi állapotát nem mérjük.**");
    expect(huDictionary["realScenario.emotive.adapt.roleNote"]).toContain("nem felismerés és nem mérés");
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
      expect(huDictionary[key], key).not.toMatch(word("négy"));
      expect(huDictionary[key], key).toMatch(word("öt"));
    }
    expect(huDictionary["meta.demo.description"]).toContain("betegszolgálat");
    expect(huDictionary["page.about.section.project.body"]).toContain("betegszolgálat");
  });

  it("statische Meta-Beschreibung von /hu (build-hu-index.mjs) entspricht meta.home.description", () => {
    const script = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "build-hu-index.mjs"), "utf-8");
    expect(script).toContain(JSON.stringify(huDictionary["meta.home.description"]));
  });
});
