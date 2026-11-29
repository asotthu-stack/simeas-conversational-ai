import { describe, expect, it } from "vitest";
import { ScenarioIdSchema, type ScenarioId } from "@simeas/shared";
import { getLegalSections } from "../../src/legal/content";

/**
 * Befund B-14, Auftrag E15-09f §4: Der Listenpunkt „Was SIMEAS ist“ in den Nutzungshinweisen
 * muss in jeder Sprache alle Szenariobereiche nennen. Die Bereichsbezeichnungen sind
 * Fließtext (Deutsch/Englisch im Nominativ, Ungarisch mit Kasusendung „-hoz/-hez“) und lassen
 * sich nicht aus den Szenariotiteln ableiten - deshalb eine feste Tabelle je Szenario-Kennung.
 * Über den `Record<ScenarioId, …>`-Typ und den Schlüsselvergleich unten wird der Test trotzdem
 * rot (bzw. der Typecheck), sobald `ScenarioIdSchema` ein Szenario hinzubekommt.
 */
const AREA_TERMS: Record<ScenarioId, Record<"de" | "en" | "hu", string>> = {
  support: { de: "Kundenservice", en: "customer service", hu: "ügyfélszolgálathoz" },
  hotel: { de: "Hotelrezeption", en: "hotel reception", hu: "szállodai recepcióhoz" },
  techsupport: { de: "technischen Support", en: "technical support", hu: "műszaki támogatáshoz" },
  shop: { de: "Bestellannahme", en: "order taking", hu: "rendelésfelvételhez" },
  emotive: { de: "Patientenservice", en: "patient service", hu: "betegszolgálathoz" },
};

const INTRO = { de: "**Was SIMEAS ist:**", en: "**What SIMEAS is:**", hu: "**Mi a SIMEAS:**" } as const;

function introItem(locale: "de" | "en" | "hu", qualityAnalysis: "off" | "claude_api"): string {
  const section = getLegalSections(qualityAnalysis, locale).find((entry) => entry.id === "nutzung");
  const items = section?.blocks.flatMap((block) => (block.kind === "list" ? block.items : [])) ?? [];
  const item = items.find((entry) => entry.startsWith(INTRO[locale]));
  expect(item, `Listenpunkt „${INTRO[locale]}“ fehlt (${locale})`).toBeDefined();
  return item as string;
}

describe("Nutzungshinweise „Was SIMEAS ist“ nennt alle Szenariobereiche (Befund B-14, Auftrag E15-09f §4)", () => {
  it("die Bereichstabelle deckt jede Kennung aus ScenarioIdSchema ab", () => {
    expect(Object.keys(AREA_TERMS).sort()).toEqual([...ScenarioIdSchema.options].sort());
  });

  it.each([
    ["de", "off"],
    ["en", "off"],
    ["hu", "off"],
    ["de", "claude_api"],
    ["en", "claude_api"],
    ["hu", "claude_api"],
  ] as const)("%s (Qualitätsanalyse %s) nennt jeden Bereich", (locale, qualityAnalysis) => {
    const item = introItem(locale, qualityAnalysis);
    for (const scenario of ScenarioIdSchema.options) {
      expect(item, `${scenario} fehlt (${locale})`).toContain(AREA_TERMS[scenario][locale]);
    }
  });

  it("de nennt die fünf Bereiche in derselben Reihenfolge und demselben Satzbau wie en/hu", () => {
    expect(introItem("de", "off")).toContain(
      "für Kundenservice, Hotelrezeption, technischen Support, Bestellannahme und Patientenservice. Die Nutzung ist kostenlos.",
    );
  });
});
