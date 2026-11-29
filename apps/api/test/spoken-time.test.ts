import { describe, expect, it } from "vitest";
import { spokenDateTimeLabel } from "../src/lib/i18n/dates.js";
import { spokenLabelFindings } from "../src/lib/selftest-emotive.js";

describe("spokenDateTimeLabel (Auftrag E15-07a §3)", () => {
  it("Sommerzeit: 07:20 UTC wird 9:20 Uhr", () => {
    expect(spokenDateTimeLabel(new Date("2026-10-19T07:20:00.000Z"), "de")).toBe("Montag, 19. Oktober, 9:20 Uhr");
  });

  it("nach der Zeitumstellung: 08:20 UTC wird 9:20 Uhr", () => {
    expect(spokenDateTimeLabel(new Date("2026-11-02T08:20:00.000Z"), "de")).toBe("Montag, 2. November, 9:20 Uhr");
  });

  it("Mitternachtsgrenze: spätabends UTC liegt am Folgetag", () => {
    expect(spokenDateTimeLabel(new Date("2026-10-19T22:30:00.000Z"), "de")).toBe("Dienstag, 20. Oktober, 0:30 Uhr");
  });

  it("englisch und ungarisch strukturgleich, lokale Stunde", () => {
    expect(spokenDateTimeLabel(new Date("2026-10-19T07:20:00.000Z"), "en")).toBe("Monday, 19 October, 9:20");
    expect(spokenDateTimeLabel(new Date("2026-10-19T07:20:00.000Z"), "hu")).toBe("hétfő, október 19., 9:20");
  });

  it.each(["de", "en", "hu"] as const)("%s: kein Z, kein ISO-T, keine ISO-Zeichenkette", (lang) => {
    const label = spokenDateTimeLabel(new Date("2026-10-19T07:20:00.000Z"), lang);
    expect(label).not.toMatch(/\d{4}-\d{2}-\d{2}|\dT\d|\dZ\b/);
  });
});

describe("spokenLabelFindings - Selbsttest-Prüfer sprachfähig (Auftrag E15-09e, B-15)", () => {
  const instant = "2026-10-19T07:20:00.000Z";
  const labels = { de: "Montag, 19. Oktober, 9:20 Uhr", en: "Monday, 19 October, 9:20", hu: "hétfő, október 19., 9:20" } as const;

  it.each(["de", "en", "hu"] as const)("%s: korrektes Label ergibt keinen Befund", (lang) => {
    expect(spokenLabelFindings("find.slots", instant, labels[lang], lang)).toEqual([]);
  });

  it("Label einer anderen Sprache wird bemängelt (z. B. deutsches \"Uhr\" in einer ungarischen Sitzung)", () => {
    expect(spokenLabelFindings("find.slots", instant, labels.de, "hu")).toHaveLength(1);
    expect(spokenLabelFindings("find.slots", instant, labels.hu, "de")).toHaveLength(1);
  });

  it.each(["de", "en", "hu"] as const)("%s: UTC-Zeit statt Ortszeit wird bemängelt", (lang) => {
    const utcLabel = labels[lang].replace("9:20", "7:20");
    const findings = spokenLabelFindings("find.slots", instant, utcLabel, lang);
    expect(findings.some((f) => f.includes("lokale Zeit 9:20 nicht im Label"))).toBe(true);
  });

  it.each(["de", "en", "hu"] as const)("%s: ISO-Wert und fehlendes Label werden bemängelt", (lang) => {
    expect(spokenLabelFindings("find.slots", instant, instant, lang).some((f) => f.includes("ISO-Wert"))).toBe(true);
    expect(spokenLabelFindings("find.slots", instant, undefined, lang)).toEqual(["find.slots: startsAtLabel fehlt"]);
  });
});
