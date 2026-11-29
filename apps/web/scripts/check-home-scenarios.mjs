// Messung für Auftrag E15-07d §1: Szenarioraster der Startseite mit vier bzw. fünf Karten.
// Je Sprache und Breite (320/768/1200/1440/1920) wird `GET /api/session/mode` entweder per Stub
// beantwortet (`five`: Patientenservice nur deutsch startbar, `fail`: 500) oder - mit `--api <url>`
// - an das echte Backend durchgereicht (`live`). Geprüft:
//   - Kartenzahl: Stub `five` de 5, sonst 4; `fail` 4; `live` je Sprache aus der echten Antwort
//     (Auftrag E15-09h, Befund B-21) - gezählt mit `visibleScenarios` aus
//     `src/content/scenarioAvailability.ts` über `scenarios` aus `src/content/scenarios.tsx`, also
//     derselben Regel und Kartenliste wie die Seite (per `runnerImport` aus Vite geladen, nicht
//     nachgebaut), kein waagerechtes Scrollen der Seite,
//   - keine Karte und kein Text (h3/p) läuft über (`scrollWidth <= clientWidth`, Box in der Karte),
//   - alle Karten im Raster und gleich breit (Toleranz 1 px) - keine breitgezogene Einzelkarte,
//   - eine nicht volle letzte Zeile steht mittig (Abstand links = rechts, Toleranz 1 px),
//   - Bild der Patientenservice-Karte (erkannt am Bild `patientenservice`, Titel je Sprache
//     verschieden) geladen, Untertitel und Etikett vorhanden, sobald sie erwartet wird.
// Zusätzlich `jump`: Antwort 1,5 s verzögert, die Seite ist bis unter das Raster gescrollt - der
// Versatz des sichtbaren Inhalts beim Wechsel von vier auf fünf Karten wird gemessen (Scroll-Anchoring).
// Voraussetzung: `vite preview` (o. ä.) läuft unter BASE_URL.
// Aufruf: node scripts/check-home-scenarios.mjs [baseUrl] [--api http://127.0.0.1:3110]
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { runnerImport } from "vite";

const args = process.argv.slice(2);
const apiIndex = args.indexOf("--api");
const API = apiIndex >= 0 ? args[apiIndex + 1] : null;
const BASE_URL = args.find((arg, i) => !arg.startsWith("--") && i !== apiIndex + 1) ?? "http://localhost:4173";
const widths = [320, 768, 1200, 1440, 1920];
const locales = [
  ["de", "/"],
  ["en", "/en"],
  ["hu", "/hu"],
];
const ON = { enabled: true, agentConfigured: true, languages: { de: true, en: true, hu: true } };
const EMOTIVE_DE = { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } };
const MODE = {
  mode: "test",
  ticketing: true,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  capacityUnavailableReason: null,
  scenarios: { shop: ON, support: ON, hotel: ON, techsupport: ON, emotive: EMOTIVE_DE },
  qualityAnalysis: "off",
};

async function routeMode(page, variant, delayMs = 0) {
  await page.route("**/api/session/mode", async (route) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (variant === "fail") return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"x"}' });
    if (variant === "live") {
      const response = await fetch(`${API}/api/session/mode`);
      return route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MODE) });
  });
}

function measure() {
  const section = document.querySelector('section[aria-labelledby="scenarios-heading"]');
  const grid = section.querySelector("h2 + div");
  const g = grid.getBoundingClientRect();
  const cards = [...grid.children].map((card) => {
    const r = card.getBoundingClientRect();
    const texts = [...card.querySelectorAll("h3, p")];
    const textOverflow = texts.filter((el) => {
      const t = el.getBoundingClientRect();
      return el.scrollWidth > el.clientWidth + 0.5 || t.left < r.left - 0.5 || t.right > r.right + 0.5;
    }).length;
    const img = card.querySelector("img");
    return {
      title: card.querySelector("h3")?.textContent ?? "",
      left: r.left,
      right: r.right,
      top: Math.round(r.top + window.scrollY),
      width: r.width,
      height: r.height,
      overflow: card.scrollWidth > card.clientWidth + 0.5 || r.left < g.left - 0.5 || r.right > g.right + 0.5,
      textOverflow,
      imgLoaded: img ? img.complete && img.naturalWidth > 0 : false,
      imgSrc: img?.currentSrc?.split("/").pop() ?? "",
      subtitle: card.querySelector("h3 + p")?.textContent ?? "",
      badge: card.querySelector("[class*=badge]")?.textContent ?? "",
    };
  });
  const rows = new Map();
  for (const card of cards) rows.set(card.top, [...(rows.get(card.top) ?? []), card]);
  const rowList = [...rows.values()];
  const last = rowList[rowList.length - 1];
  const perRow = rowList.map((row) => row.length);
  const widthsAll = cards.map((card) => card.width);
  const maxPerRow = Math.max(...perRow);
  let centerDelta = 0;
  if (last.length < maxPerRow) {
    const leftGap = last[0].left - g.left;
    const rightGap = g.right - last[last.length - 1].right;
    centerDelta = Math.abs(leftGap - rightGap);
  }
  return {
    count: cards.length,
    perRow: perRow.join("+"),
    cardWidth: Math.round(widthsAll[0]),
    widthSpread: Math.max(...widthsAll) - Math.min(...widthsAll),
    centerDelta,
    gridWidth: Math.round(g.width),
    sectionHeight: Math.round(section.getBoundingClientRect().height),
    overflowCards: cards.filter((card) => card.overflow).length,
    textOverflow: cards.reduce((sum, card) => sum + card.textOverflow, 0),
    pageScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    emotive: cards.find((card) => card.imgSrc.startsWith("patientenservice")) ?? null,
  };
}

// Live: erwartete Kartenzahl je Sprache aus derselben Datenlage und Regel wie die Startseite.
const liveExpected = {};
if (API) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const load = (file) => runnerImport(join(root, "src/content", file), { root, configFile: false, logLevel: "silent" }).then((r) => r.module);
  const [{ visibleScenarios }, { scenarios }] = await Promise.all([load("scenarioAvailability.ts"), load("scenarios.tsx")]);
  const response = await fetch(`${API}/api/session/mode`);
  if (!response.ok) throw new Error(`GET ${API}/api/session/mode -> ${response.status}`);
  const modeInfo = await response.json();
  for (const [locale] of locales) {
    const shown = visibleScenarios(scenarios, modeInfo, locale);
    liveExpected[locale] = { count: shown.length, emotive: shown.some((scenario) => scenario.id === "emotive") };
  }
  console.log(`live erwartet: ${locales.map(([locale]) => `${locale} ${liveExpected[locale].count}`).join(", ")}\n`);
}

const browser = await chromium.launch();
const variants = API ? ["live", "fail"] : ["five", "fail"];
let failures = 0;
console.log("variant | locale | width | Karten | Zeilen | Kartenbreite | Breitenstreuung | Mitte Δ | Raster | Sektionshöhe | Überlauf Karte/Text | scrollX | Patientenservice");
for (const variant of variants) {
  for (const [locale, route] of locales) {
    for (const width of widths) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await routeMode(page, variant);
      await page.addInitScript(() => {
        const t0 = performance.now();
        new MutationObserver(() => {
          const n = document.querySelectorAll('section[aria-labelledby="scenarios-heading"] article').length;
          const timing = (window.__homeTiming ??= {});
          if (n === 4 && timing.four === undefined) timing.four = Math.round(performance.now() - t0);
          if (n === 5 && timing.five === undefined) timing.five = Math.round(performance.now() - t0);
        }).observe(document, { childList: true, subtree: true });
      });
      await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
      const expected = variant === "live" ? liveExpected[locale].count : variant === "five" && locale === "de" ? 5 : 4;
      const emotiveExpected = variant === "live" ? liveExpected[locale].emotive : expected === 5;
      if (expected > 4) await page.waitForFunction((n) => document.querySelectorAll('section[aria-labelledby="scenarios-heading"] article').length === n, expected, { timeout: 5000 }).catch(() => undefined);
      // Zeitpunkt der fünften Karte relativ zum ersten Rendern der vier (MutationObserver ab Seitenstart).
      const timing = await page.evaluate(() => window.__homeTiming ?? null);
      await page.evaluate(async () => {
        const section = document.querySelector('section[aria-labelledby="scenarios-heading"]');
        section.scrollIntoView();
        await Promise.all([...section.querySelectorAll("img")].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; }))));
      });
      const m = await page.evaluate(measure);
      const problems = [];
      if (m.count !== expected) problems.push(`Karten ${m.count}≠${expected}`);
      if (m.overflowCards || m.textOverflow) problems.push("Überlauf");
      if (m.pageScrollX > 0) problems.push("waagerechtes Scrollen");
      if (m.widthSpread > 1) problems.push("ungleiche Kartenbreite");
      if (m.centerDelta > 1) problems.push("letzte Zeile nicht mittig");
      if (emotiveExpected && !(m.emotive?.imgLoaded && m.emotive.subtitle && m.emotive.badge)) problems.push("Patientenservice unvollständig");
      if (problems.length) failures += 1;
      const emo = m.emotive ? `Bild ${m.emotive.imgLoaded ? "ok" : "FEHLT"} (${m.emotive.imgSrc}), „${m.emotive.subtitle}“, [${m.emotive.badge}]` : "-";
      console.log(
        `${variant} | ${locale} | ${width} | ${m.count} | ${m.perRow} | ${m.cardWidth} | ${m.widthSpread.toFixed(1)} | ${m.centerDelta.toFixed(1)} | ${m.gridWidth} | ${m.sectionHeight} | ${m.overflowCards}/${m.textOverflow} | ${m.pageScrollX} | ${emo}${timing ? ` | 4 Karten @${timing.four ?? "-"} ms, 5 @${timing.five ?? "-"} ms` : ""}${problems.length ? ` | FEHLER: ${problems.join(", ")}` : ""}`,
      );
      await context.close();
    }
  }
}

// Sprungmessung: verzögerte Antwort, Leser steht unterhalb des Rasters (Überschrift „So funktioniert's“ oben).
if (!API) {
  console.log("\njump | width | Raster-Oberkante beim Laden (px, Viewport 900) | sichtbarer Versatz beim Wechsel 4→5 (px) | Sektionshöhe vorher→nachher");
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await routeMode(page, "five", 1500);
    await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('section[aria-labelledby="scenarios-heading"] article');
    const before = await page.evaluate(() => {
      const section = document.querySelector('section[aria-labelledby="scenarios-heading"]');
      const top = Math.round(section.getBoundingClientRect().top);
      const anchor = document.getElementById("how-it-works-heading");
      window.scrollTo(0, anchor.getBoundingClientRect().top + window.scrollY - 10);
      return { top, height: Math.round(section.getBoundingClientRect().height) };
    });
    await page.waitForTimeout(200);
    const anchorBefore = await page.evaluate(() => document.getElementById("how-it-works-heading").getBoundingClientRect().top);
    await page.waitForFunction(() => document.querySelectorAll('section[aria-labelledby="scenarios-heading"] article').length === 5, null, { timeout: 5000 });
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => ({
      anchor: document.getElementById("how-it-works-heading").getBoundingClientRect().top,
      height: Math.round(document.querySelector('section[aria-labelledby="scenarios-heading"]').getBoundingClientRect().height),
    }));
    const shift = Math.abs(after.anchor - anchorBefore);
    if (shift > 1) failures += 1;
    console.log(`jump | ${width} | ${before.top} | ${shift.toFixed(1)} | ${before.height}→${after.height}${shift > 1 ? " | FEHLER" : ""}`);
    await context.close();
  }
}

await browser.close();
console.log(`\n${failures === 0 ? "OK" : `FEHLER: ${failures}`}`);
process.exit(failures === 0 ? 0 : 1);
