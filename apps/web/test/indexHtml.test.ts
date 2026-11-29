import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const html = readFileSync(path.join(here, "..", "index.html"), "utf8");

/**
 * Auftrag E9-04 §B2/§B3: index.html enthält die Open-Graph-/Twitter-Card-Tags statisch (Vorschau-
 * Crawler führen kein JavaScript aus) - Prüfung auf dem Quelltext, nicht auf einem gebauten Build
 * (die beiden Build-Variablen `%VITE_PUBLIC_BASE_URL%`/`%VITE_ROBOTS_CONTENT%` werden erst von
 * Vite beim Build ersetzt, siehe deploy/scripts/deploy.sh).
 */
describe("index.html – Linkvorschau/robots (Auftrag E9-04 §B2/§B3)", () => {
  it("enthält og:type, og:locale, og:title, og:description, twitter:card", () => {
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta property="og:locale" content="de_DE" />');
    expect(html).toContain('<meta property="og:title" content="SIMEAS – Sprachassistenten, die Anliegen erledigen" />');
    expect(html).toContain("Fünf KI-Sprachassistenten buchen, bestellen und lösen Anliegen");
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it("og:image und og:url nutzen die Build-Variable VITE_PUBLIC_BASE_URL (absolute URL je Umgebung)", () => {
    expect(html).toContain('<meta property="og:url" content="%VITE_PUBLIC_BASE_URL%/" />');
    expect(html).toContain('<meta property="og:image" content="%VITE_PUBLIC_BASE_URL%/brand/og-image.png" />');
  });

  it("robots-Meta-Tag ist eine Build-Variable (Testumgebung noindex,nofollow, Produktiv index,follow)", () => {
    expect(html).toContain('<meta name="robots" content="%VITE_ROBOTS_CONTENT%" />');
  });

  it("hat eine Standard-Beschreibung als Fallback, bevor der clientseitige Hook läuft", () => {
    expect(html).toMatch(/<meta name="description" content="[^"]+" \/>/);
  });
});
