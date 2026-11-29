/**
 * Auftrag E11-02a §1/§2: Vollständigkeitstest der sprachabhängigen Kataloge (`lib/i18n/texts.ts`,
 * `lib/i18n/dates.ts`, `lib/i18n/demo-content.ts`) - jeder Katalogschlüssel hat de/en/hu. Rein
 * modulbasiert, keine Datenbank nötig (anders als die Stichprobentests je Szenario in
 * `hotel.test.ts`/`service.test.ts`/`tech-simulator.test.ts`/`shop-complaint.test.ts`, die eine
 * echte `hu`-Sitzung anlegen).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { computeT0, formatCivilDate, parseCivilDate } from "../src/lib/demo-dates.js";
import { dateLabel, localeFor, weekdayLabel } from "../src/lib/i18n/dates.js";
import { objectLabelText, productDescriptionText, productNameText, roleSummaryText, translateShopSearchQuery } from "../src/lib/i18n/demo-content.js";
import * as texts from "../src/lib/i18n/texts.js";

const LANGS = ["de", "en", "hu"] as const;

/** Prüft rekursiv, dass `de`/`en`/`hu` dieselbe Form haben und jeder Blattwert ein nichtleerer String ist. */
function assertSameShapeNonEmpty(value: Record<string, unknown>, path: string): void {
  const { de, en } = value;
  if (typeof de === "string") {
    for (const lang of LANGS) {
      const leaf = value[lang];
      expect(typeof leaf, `${path}.${lang} sollte ein String sein`).toBe("string");
      expect((leaf as string).length, `${path}.${lang} sollte nicht leer sein`).toBeGreaterThan(0);
    }
    return;
  }
  expect(typeof de, `${path}.de sollte ein Objekt oder String sein`).toBe("object");
  const deKeys = Object.keys(de as Record<string, unknown>).sort();
  for (const lang of ["en", "hu"] as const) {
    const branch = value[lang] as Record<string, unknown>;
    expect(Object.keys(branch).sort(), `${path}.${lang} sollte dieselben Schlüssel wie .de haben`).toEqual(deKeys);
  }
  for (const key of deKeys) {
    assertSameShapeNonEmpty(
      { de: (de as Record<string, unknown>)[key], en: (en as Record<string, unknown>)[key], hu: (value.hu as Record<string, unknown>)[key] },
      `${path}.${key}`,
    );
  }
}

describe("lib/i18n/texts.ts - Katalogvollständigkeit (Auftrag E11-02a §1)", () => {
  const byLangExports = Object.entries(texts).filter(([, value]) => {
    if (typeof value !== "object" || value === null) return false;
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return keys.length === 3 && keys[0] === "de" && keys[1] === "en" && keys[2] === "hu";
  }) as Array<[string, Record<string, unknown>]>;

  it("findet die bekannten ByLang-Kataloge (Selbstschutz gegen ein leeres Modul)", () => {
    expect(byLangExports.length).toBeGreaterThanOrEqual(25);
  });

  it.each(byLangExports)("%s hat für de/en/hu dieselbe Form mit nichtleeren Texten", (name, value) => {
    assertSameShapeNonEmpty(value, name);
  });
});

describe("lib/i18n/dates.ts - Ungarisch (Auftrag E11-02a §1)", () => {
  it("weekdayLabel liefert den ungarischen, kleingeschriebenen Wochentag", () => {
    const thursday = parseCivilDate("2026-10-01");
    expect(weekdayLabel(thursday, "hu")).toBe("csütörtök");
    expect(weekdayLabel(thursday, "de")).toBe("Donnerstag");
    expect(weekdayLabel(thursday, "en")).toBe("Thursday");
  });

  it('dateLabel liefert "Monat Tag." im ungarischen Format', () => {
    expect(dateLabel(parseCivilDate("2026-10-30"), "hu")).toBe("október 30.");
  });

  it("localeFor liefert hu-HU", () => {
    expect(localeFor("hu")).toBe("hu-HU");
    expect(localeFor("de")).toBe("de-DE");
    expect(localeFor("en")).toBe("en-GB");
  });

  it("T0 bleibt ein gültiges CivilDate (Selbstschutz, kein DB-Zugriff nötig)", () => {
    expect(formatCivilDate(computeT0())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("lib/i18n/demo-content.ts - Ungarisch (Auftrag E11-02a §2)", () => {
  it("roleSummaryText übersetzt bekannte Rollen-IDs ins Ungarische, Eigennamen/unbekannte IDs bleiben deutsch", () => {
    expect(roleSummaryText("HT-G301", "Sucht ein Doppelzimmer für zwei Personen", "hu")).toBe("Kétágyas szobát keres két fő részére");
    expect(roleSummaryText("TS-C202", "Internetverbindung ist ausgefallen", "hu")).toBe("Nem működik az internetkapcsolat");
    expect(roleSummaryText("UNKNOWN-ID", "Deutscher Text", "hu")).toBe("Deutscher Text");
  });

  it("objectLabelText übersetzt Gattungswörter, Eigennamen (Lindenhafen, Lindenhöfe) bleiben", () => {
    const hu = objectLabelText("Einfamilienhaus, Uferweg 7, Lindenhafen", "hu");
    expect(hu).toContain("Lindenhafen");
    expect(hu).toBe("Családi ház, Uferweg 7, Lindenhafen");
  });

  it("productNameText übersetzt nur das Gattungswort, Produktfamilien (Luna, Arc, Vio) bleiben", () => {
    expect(productNameText("luna-stuhl", "Luna Stuhl", "hu")).toBe("Luna szék");
    expect(productNameText("arc-tisch", "Arc Tisch", "hu")).toBe("Arc asztal");
    expect(productNameText("vio-tischleuchte", "Vio Tischleuchte", "hu")).toBe("Vio asztali lámpa");
  });

  it("translateShopSearchQuery übersetzt ungarische Gattungswörter (szék/asztal/lámpa/polc/párna/zsámoly) für den n8n-Aufruf ins Deutsche", () => {
    expect(translateShopSearchQuery("szék", "hu")).toBe("stuhl");
    expect(translateShopSearchQuery("asztal", "hu")).toBe("tisch");
    expect(translateShopSearchQuery("lámpa", "hu")).toBe("leuchte");
    expect(translateShopSearchQuery("polc", "hu")).toBe("regal");
    expect(translateShopSearchQuery("párna", "hu")).toBe("kissen");
    expect(translateShopSearchQuery("zsámoly", "hu")).toBe("hocker");
    expect(translateShopSearchQuery("asztali lámpa", "hu")).toBe("tischleuchte");
  });

  it("translateShopSearchQuery lässt deutsche Suchbegriffe unverändert", () => {
    expect(translateShopSearchQuery("Stuhl", "de")).toBe("Stuhl");
  });

  it("Auftrag E12-03b §2: neue HU-Suchwörter (bútorcsúszka/dohányzóasztal/vászon párna/párnakészlet) übersetzen auf das passende deutsche Suchwort, bestehende Einträge bleiben", () => {
    expect(translateShopSearchQuery("bútorcsúszka", "hu")).toBe("bodengleiter");
    expect(translateShopSearchQuery("bútorcsúszkák", "hu")).toBe("bodengleiter");
    expect(translateShopSearchQuery("Bútorcsúszka-készlet", "hu")).toBe("bodengleiter-set");
    expect(translateShopSearchQuery("dohányzóasztal", "hu")).toBe("beistelltisch");
    expect(translateShopSearchQuery("Lino dohányzóasztal", "hu")).toBe("Lino beistelltisch");
    expect(translateShopSearchQuery("vászon párna", "hu")).toBe("leinen");
    expect(translateShopSearchQuery("párnakészlet", "hu")).toBe("kissen");
    // bestehende Einträge (E10-02b/E11-02a) bleiben unverändert erhalten
    expect(translateShopSearchQuery("bútorcsúszó", "hu")).toBe("bodengleiter");
    expect(translateShopSearchQuery("kisasztal", "hu")).toBe("beistelltisch");
  });

  it("Auftrag E12-04e Punkt 6: Mehrwort-Oberflächennamen mit abweichender/zusammengeschriebener deutscher Wortstellung treffen jetzt exakt statt nur übers Gattungswort", () => {
    expect(translateShopSearchQuery("Stipa polc", "hu")).toBe("regal stipa");
    expect(translateShopSearchQuery("Stipa polcok", "hu")).toBe("regal stipa");
    expect(translateShopSearchQuery("Vászon párnakészlet", "hu")).toBe("kissenset leinen");
    expect(translateShopSearchQuery("Vászon párnakészletek", "hu")).toBe("kissenset leinen");
    expect(translateShopSearchQuery("Stipa shelf", "en")).toBe("regal stipa");
    expect(translateShopSearchQuery("Stipa shelves", "en")).toBe("regal stipa");
    expect(translateShopSearchQuery("Floor glide set", "en")).toBe("bodengleiter-set");
    expect(translateShopSearchQuery("Linen cushion set", "en")).toBe("kissenset leinen");
  });

  it("Auftrag E12-03b §2: für alle 12 Shop-SKUs führt der ungarische Oberflächenname (hu.json) bzw. dessen Gattungswort über translateShopSearchQuery zu einem deutschen Suchwort, das im Katalognamen/der SKU des richtigen Artikels vorkommt (seit Auftrag E12-04e Punkt 6 auch 'Stipa polc' über den vollen Oberflächennamen)", () => {
    const casesBySku: Array<[string, string, string]> = [
      ["luna-stuhl", "Luna szék", "stuhl"],
      ["nova-stuhl", "Nova szék", "stuhl"],
      ["bosco-hocker", "Bosco bárszék", "hocker"],
      ["arc-tisch", "Arc asztal", "tisch"],
      ["lino-beistelltisch", "Lino dohányzóasztal", "beistelltisch"],
      ["dena-schreibtisch", "Dena íróasztal", "schreibtisch"],
      ["luma-leuchte", "Luma állólámpa", "leuchte"],
      ["vio-tischleuchte", "Vio asztali lámpa", "tischleuchte"],
      ["stripe-led", "Stripe LED-szalag", "led"],
      ["regal-stipa", "Stipa polc", "regal stipa"],
      ["bodengleiter-set", "Bútorcsúszka-készlet", "bodengleiter-set"],
      ["kissenset-leinen", "Vászon párnakészlet", "kissenset leinen"],
    ];
    for (const [sku, huQuery, expectedGermanFragment] of casesBySku) {
      expect(translateShopSearchQuery(huQuery, "hu").toLowerCase(), `SKU ${sku}: "${huQuery}"`).toContain(expectedGermanFragment);
    }
  });

  it("Auftrag E12-04e Punkt 6: für alle 12 Shop-SKUs führt der englische Oberflächenname (en.json) bzw. dessen Gattungswort über translateShopSearchQuery zu einem deutschen Suchwort, das im Katalognamen/der SKU des richtigen Artikels vorkommt", () => {
    const casesBySku: Array<[string, string, string]> = [
      ["luna-stuhl", "Luna chair", "stuhl"],
      ["nova-stuhl", "Nova chair", "stuhl"],
      ["bosco-hocker", "Bosco bar stool", "hocker"],
      ["arc-tisch", "Arc table", "tisch"],
      ["lino-beistelltisch", "Lino side table", "beistelltisch"],
      ["dena-schreibtisch", "Dena desk", "schreibtisch"],
      ["luma-leuchte", "Luma floor lamp", "leuchte"],
      ["vio-tischleuchte", "Vio table lamp", "tischleuchte"],
      ["stripe-led", "Stripe LED strip", "led"],
      ["regal-stipa", "Stipa shelf", "regal stipa"],
      ["bodengleiter-set", "Floor glide set", "bodengleiter-set"],
      ["kissenset-leinen", "Linen cushion set", "kissenset leinen"],
    ];
    for (const [sku, enQuery, expectedGermanFragment] of casesBySku) {
      expect(translateShopSearchQuery(enQuery, "en").toLowerCase(), `SKU ${sku}: "${enQuery}"`).toContain(expectedGermanFragment);
    }
  });
});

describe("lib/i18n/demo-content.ts - productDescriptionText gegen apps/web/src/i18n (Auftrag E13-02 §1)", () => {
  const CATALOG_SKUS = [
    "luna-stuhl",
    "nova-stuhl",
    "bosco-hocker",
    "arc-tisch",
    "lino-beistelltisch",
    "dena-schreibtisch",
    "luma-leuchte",
    "vio-tischleuchte",
    "stripe-led",
    "regal-stipa",
    "bodengleiter-set",
    "kissenset-leinen",
  ] as const;

  const testDir = dirname(fileURLToPath(import.meta.url));
  function loadWebI18n(lang: "de" | "en" | "hu"): Record<string, unknown> {
    const raw = readFileSync(join(testDir, "../../web/src/i18n", `${lang}.json`), "utf8");
    return JSON.parse(raw) as Record<string, unknown>;
  }
  const webI18n = { de: loadWebI18n("de"), en: loadWebI18n("en"), hu: loadWebI18n("hu") };

  it("deckt genau die 12 Katalog-SKUs ab wie PRODUCT_NAME_EN/HU (Selbstschutz gegen Drift der SKU-Liste)", () => {
    for (const sku of CATALOG_SKUS) {
      expect(productNameText(sku, "Platzhalter", "en")).not.toBe("Platzhalter");
    }
  });

  it.each(CATALOG_SKUS)("%s: productDescriptionText(sku, lang) stimmt wörtlich mit shop.product.<sku>.description aus apps/web/src/i18n/{de,en,hu}.json überein", (sku) => {
    for (const lang of LANGS) {
      const key = `shop.product.${sku}.description`;
      const expected = webI18n[lang][key];
      expect(typeof expected, `${key} fehlt oder ist kein String in ${lang}.json`).toBe("string");
      expect(productDescriptionText(sku, lang), `productDescriptionText(${sku}, ${lang})`).toBe(expected);
    }
  });
});
