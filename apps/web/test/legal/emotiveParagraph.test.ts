import { describe, expect, it } from "vitest";
import { getLegalSections } from "../../src/legal/content";

function privacyText(locale: "de" | "en" | "hu"): string {
  const section = getLegalSections("off", locale).find((entry) => entry.id === "datenschutz");
  return JSON.stringify(section?.blocks ?? []);
}

describe("Datenschutzabsatz fünftes Szenario (Auftrag E15-04b §4)", () => {
  it.each([
    ["de", /d\) Patientenservice/, /Keine Gesundheitsdaten/, /Keine Emotionserkennung/, /Keine Audioaufzeichnung/, /höchstens 300 Zeichen/],
    ["en", /d\) Patient service/, /No health data/, /No emotion recognition/, /No audio recording/, /at most 300 characters/],
    ["hu", /d\) Betegszolgálat/, /Nincsenek egészségügyi adatok/, /Nincs érzelemfelismerés/, /Nincs hangfelvétel/, /legfeljebb 300 karakter/],
  ] as const)("%s enthält Zweck, keine Gesundheitsdaten, keine Emotionserkennung, keine Aufzeichnung, Nachbefragung", (locale, ...patterns) => {
    const text = privacyText(locale);
    for (const pattern of patterns) expect(text).toMatch(pattern);
  });

  it("enthält keine Platzhalter", () => {
    for (const locale of ["de", "en", "hu"] as const) {
      expect(privacyText(locale)).not.toMatch(new RegExp(["ANDREAS", ":|\\[Text ", "folgt"].join("")));
    }
  });
});
