import type { ReleasedWebLanguage } from "@simeas/shared";

/**
 * Auftrag E10-01 §A2, erweitert um Auftrag E11-01a: zentrale Pfadtabelle je Sprache. Deutsch
 * bleibt ohne Präfix unter den bisherigen Pfaden, Englisch liegt unter `/en`, Ungarisch unter
 * `/hu` - jeweils mit eigenen, sprachspezifischen (ASCII-)Pfadsegmenten. Der Sprachumschalter und
 * `matchRoute()` (Rückrichtung: Pfad -> Sprache/Routenschlüssel) nutzen dieselbe Tabelle, damit
 * beide Richtungen nie auseinanderlaufen können.
 */
export const ROUTE_KEYS = [
  "home",
  "demo",
  // Auftrag E15-04a: vor `demoScenario`, damit `matchRoute` `/demo/emotive` eindeutig diesem Schlüssel zuordnet.
  "demoEmotive",
  "demoScenario",
  "howItWorks",
  "practice",
  "responsibility",
  "about",
  "legal",
  "imprint",
  "privacy",
  "terms",
] as const;

export type RouteKey = (typeof ROUTE_KEYS)[number];

const ROUTE_PATHS: Record<ReleasedWebLanguage, Record<RouteKey, string>> = {
  de: {
    home: "/",
    demo: "/demo",
    demoEmotive: "/demo/emotive",
    demoScenario: "/demo/:scenario",
    howItWorks: "/so-funktioniert-es",
    practice: "/praxis",
    responsibility: "/verantwortung",
    about: "/ueber",
    legal: "/rechtliches",
    imprint: "/impressum",
    privacy: "/datenschutz",
    terms: "/nutzungshinweise",
  },
  en: {
    home: "/en",
    demo: "/en/demo",
    // Kein eigener Slug; ist der Patientenservice in der Sprache nicht startbar, führt `DemoScenario` auf die Szenarioauswahl (E15-09g).
    demoEmotive: "/en/demo/emotive",
    demoScenario: "/en/demo/:scenario",
    howItWorks: "/en/how-it-works",
    practice: "/en/in-practice",
    responsibility: "/en/responsibility",
    about: "/en/about",
    legal: "/en/legal",
    imprint: "/en/imprint",
    privacy: "/en/privacy",
    terms: "/en/terms",
  },
  hu: {
    home: "/hu",
    demo: "/hu/demo",
    demoEmotive: "/hu/demo/emotive",
    demoScenario: "/hu/demo/:scenario",
    howItWorks: "/hu/igy-mukodik",
    practice: "/hu/a-gyakorlatban",
    responsibility: "/hu/felelosseg",
    about: "/hu/rolunk",
    legal: "/hu/jogi-informaciok",
    imprint: "/hu/impresszum",
    privacy: "/hu/adatvedelem",
    terms: "/hu/felhasznalasi-feltetelek",
  },
};

/** Liefert den Pfad einer Route in der gegebenen Sprache, mit `:platzhalter` aus `params` ersetzt. */
export function routePath(key: RouteKey, locale: ReleasedWebLanguage, params: Record<string, string> = {}): string {
  const template = ROUTE_PATHS[locale][key];
  return template.replace(/:([a-zA-Z]+)/g, (_match, name: string) => params[name] ?? "");
}

export interface RouteMatch {
  locale: ReleasedWebLanguage;
  key: RouteKey;
  params: Record<string, string>;
}

/**
 * Erkennt zu einem Pfadnamen (ohne Suche/Fragment) Sprache, Routenschlüssel und Parameter -
 * Grundlage für den Sprachumschalter (führt auf die ENTSPRECHENDE Seite der anderen Sprache)
 * sowie für `<html lang>`/`hreflang` je Seite. Liefert `null` für Pfade außerhalb dieser Tabelle
 * (z. B. `/admin/*`, die absichtlich nicht lokalisiert sind).
 */
export function matchRoute(pathname: string): RouteMatch | null {
  for (const locale of ["de", "en", "hu"] as const) {
    for (const key of ROUTE_KEYS) {
      const template = ROUTE_PATHS[locale][key];
      const paramNames: string[] = [];
      const patternSource = template.replace(/:([a-zA-Z]+)/g, (_match, name: string) => {
        paramNames.push(name);
        return "([^/]+)";
      });
      const match = new RegExp(`^${patternSource}/?$`).exec(pathname);
      if (match) {
        const params: Record<string, string> = {};
        paramNames.forEach((name, index) => {
          params[name] = decodeURIComponent(match[index + 1]);
        });
        return { locale, key, params };
      }
    }
  }
  return null;
}
