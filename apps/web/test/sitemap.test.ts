import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ScenarioIdSchema, type ScenarioId } from "@simeas/shared";
import { ROUTE_KEYS, routePath, type RouteKey } from "../src/i18n/routes";

const here = path.dirname(fileURLToPath(import.meta.url));
const sitemap = readFileSync(path.join(here, "..", "public", "sitemap.xml"), "utf8");
const BASE = "https://simeas.org";
const LOCALES = ["de", "en", "hu"] as const;

/** Pfad der Szenarioseite genau so, wie die Pfadtabelle in `src/i18n/routes.ts` ihn liefert. */
function scenarioPath(scenario: ScenarioId, locale: (typeof LOCALES)[number]): string {
  return scenario === "emotive" ? routePath("demoEmotive", locale) : routePath("demoScenario", locale, { scenario });
}

/** Alle `<url>`-Blöcke der Sitemap, nach `<loc>` geschlüsselt. */
function urlBlocks(): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const match of sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(match[1])?.[1];
    if (loc) blocks.set(loc, match[1]);
  }
  return blocks;
}

/**
 * Befund B-16, Auftrag E15-09f §4: Das fünfte Szenario fehlte in der Sitemap, ohne dass eine
 * Prüfung es bemerkte. Analog zum `SCENARIO_ORDER`-Test der OpsPage (E15-07d) wird jede Kennung
 * aus `ScenarioIdSchema` in allen drei Sprachen gegen `public/sitemap.xml` geprüft - ein neues
 * Szenario ohne Sitemap-Einträge macht diesen Test rot.
 */
describe("sitemap.xml – Szenarioseiten vollständig (Befund B-16, Auftrag E15-09f §4)", () => {
  const blocks = urlBlocks();

  it.each(ScenarioIdSchema.options.flatMap((scenario) => LOCALES.map((locale) => [scenario, locale] as const)))(
    "%s/%s hat einen Eintrag mit allen vier hreflang-Alternativen",
    (scenario, locale) => {
      const block = blocks.get(BASE + scenarioPath(scenario, locale));
      expect(block, `${BASE}${scenarioPath(scenario, locale)} fehlt in sitemap.xml`).toBeDefined();
      for (const alternate of LOCALES) {
        expect(block).toContain(`<xhtml:link rel="alternate" hreflang="${alternate}" href="${BASE}${scenarioPath(scenario, alternate)}" />`);
      }
      expect(block).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${BASE}${scenarioPath(scenario, "de")}" />`);
    },
  );

  it("enthält jede URL nur einmal", () => {
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(new Set(locs).size).toBe(locs.length);
  });
});

/**
 * Befund B-26, Auftrag E16-01 §3: „Aus der Praxis“ und „Verantwortung“ fehlten in der Sitemap.
 * Jede öffentliche Seite aus `src/i18n/routes.ts` wird in allen drei Sprachen gegen die Sitemap
 * geprüft. Die Szenarioseiten (`demo*`) deckt der Test oben ab. Bewusst fehlende Seiten stehen
 * mit Begründung in `INTENTIONALLY_NOT_IN_SITEMAP`.
 */
const INTENTIONALLY_NOT_IN_SITEMAP: Partial<Record<RouteKey, string>> = {
  demoScenario: "Pfadvorlage mit :scenario; die konkreten Szenarioseiten prüft der Test oben",
  imprint: "Rechts-Unterseite; nur die Sammelseite /rechtliches ist gelistet",
  privacy: "Rechts-Unterseite; nur die Sammelseite /rechtliches ist gelistet",
  terms: "Rechts-Unterseite; nur die Sammelseite /rechtliches ist gelistet",
};

describe("sitemap.xml – alle öffentlichen Seiten aus routes.ts (Befund B-26, Auftrag E16-01 §3)", () => {
  const blocks = urlBlocks();
  const keys = ROUTE_KEYS.filter((key) => !(key in INTENTIONALLY_NOT_IN_SITEMAP));

  it.each(keys.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    "%s/%s hat einen Eintrag mit allen vier hreflang-Alternativen",
    (key, locale) => {
      const url = BASE + routePath(key, locale);
      const block = blocks.get(url);
      expect(block, `${url} fehlt in sitemap.xml (Route ${key}); bewusst fehlend? -> INTENTIONALLY_NOT_IN_SITEMAP`).toBeDefined();
      for (const alternate of LOCALES) {
        expect(block).toContain(`<xhtml:link rel="alternate" hreflang="${alternate}" href="${BASE}${routePath(key, alternate)}" />`);
      }
      expect(block).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${BASE}${routePath(key, "de")}" />`);
    },
  );

  it("jede Ausnahme hat eine Begründung", () => {
    for (const reason of Object.values(INTENTIONALLY_NOT_IN_SITEMAP)) expect(reason?.length ?? 0).toBeGreaterThan(10);
  });
});
