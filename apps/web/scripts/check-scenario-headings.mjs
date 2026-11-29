// Messung für Auftrag E15-07b §2: Die Szenarioüberschrift (`h1`) der Gesprächsseite darf bei
// keiner Breite abgeschnitten sein, aus ihrer Spalte laufen oder den Reiterbereich überlappen.
// Geprüft je Sprache, Szenario, Zustand und Breite:
//   - `scrollWidth <= clientWidth` der `h1` (kein abgeschnittener/überlaufender Text),
//   - Bounding-Box der `h1` innerhalb der Elternspalte (Toleranz 0.5 px),
//   - keine Überschneidung mit der Reiterleiste (`[role=tablist]`), falls vorhanden.
// `emotive` gibt es nur deutsch (/en|/hu leiten auf die Auswahl um, Auftrag E15-04a) - der Titel
// „Patientenservice“ ist in allen drei Sprachen gleich.
// Voraussetzung: `vite preview` läuft unter BASE_URL. Mit `--baseline` werden die E15-07b-Regeln
// per eingefügtem CSS neutralisiert (Vorher-Messung).
// Aufruf: node scripts/check-scenario-headings.mjs [baseUrl] [--baseline]
import { chromium } from "playwright";

const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const BASE_URL = args.find((arg) => !arg.startsWith("--")) ?? "http://localhost:4173";
const widths = [320, 375, 768, 1200, 1440, 1920];
const locales = [
  ["de", ""],
  ["en", "/en"],
  ["hu", "/hu"],
];
const scenarios = ["support", "hotel", "techsupport", "shop", "emotive"];
const states = ["active", "start"];
const BASELINE_CSS = `
  h1 { font-size: var(--text-h1) !important; line-height: normal !important; overflow-wrap: normal !important; hyphens: manual !important; }
  [class*="topGroup"] { min-width: auto !important; }
`;

const browser = await chromium.launch();
const rows = [];
let failures = 0;

for (const [locale, prefix] of locales) {
  for (const scenario of scenarios) {
    if (scenario === "emotive" && locale !== "de") continue;
    for (const state of states) {
      for (const width of widths) {
        const context = await browser.newContext({ viewport: { width, height: 900 } });
        const page = await context.newPage();
        const query = state === "start" ? "" : `?state=${state}`;
        const url = `${BASE_URL}${prefix}/demo/${scenario}${query}`;
        await page.goto(url, { waitUntil: "networkidle" });
        if (baseline) await page.addStyleTag({ content: BASELINE_CSS });
        await page.waitForSelector("h1");
        const m = await page.evaluate(() => {
          const h1 = document.querySelector("h1");
          const parent = h1.parentElement;
          const hr = h1.getBoundingClientRect();
          const pr = parent.getBoundingClientRect();
          const tablist = document.querySelector("[role=tablist]");
          const tr = tablist ? tablist.getBoundingClientRect() : null;
          const range = document.createRange();
          range.selectNodeContents(h1);
          const textRight = Math.max(...Array.from(range.getClientRects(), (r) => r.right));
          // Überlappung mit dem tatsächlichen Textende, nicht nur mit der (ggf. schmaleren) h1-Box.
          const right = Math.max(hr.right, textRight);
          const overlap =
            tr !== null && tr.width > 0 && hr.left < tr.right && right > tr.left && hr.top < tr.bottom && hr.bottom > tr.top;
          return {
            text: h1.textContent,
            fontSize: getComputedStyle(h1).fontSize,
            scrollWidth: h1.scrollWidth,
            clientWidth: h1.clientWidth,
            h1Left: hr.left,
            h1Right: hr.right,
            textRight,
            parentLeft: pr.left,
            parentRight: pr.right,
            tabsLeft: tr ? tr.left : null,
            overlap,
            height: hr.height,
          };
        });
        const inParent = m.h1Left >= m.parentLeft - 0.5 && m.h1Right <= m.parentRight + 0.5 && m.textRight <= m.parentRight + 0.5;
        const ok = m.scrollWidth <= m.clientWidth && inParent && !m.overlap;
        if (!ok) failures += 1;
        rows.push({ locale, scenario, state, width, ok, ...m });
        await context.close();
      }
    }
  }
}

await browser.close();

console.log(`Messung E15-07b §2${baseline ? " (BASELINE: Regeln neutralisiert)" : ""}, ${BASE_URL}`);
console.log("Sprache | Szenario | Zustand | Breite | Text | font-size | Höhe | scrollW/clientW | Textende/Spaltenende | Reiter links | Überlappung | ok");
for (const r of rows) {
  console.log(
    [
      r.locale,
      r.scenario,
      r.state,
      r.width,
      r.text,
      r.fontSize,
      r.height.toFixed(0),
      `${r.scrollWidth}/${r.clientWidth}`,
      `${r.textRight.toFixed(1)}/${r.parentRight.toFixed(1)}`,
      r.tabsLeft === null ? "–" : r.tabsLeft.toFixed(1),
      r.overlap ? "JA" : "nein",
      r.ok ? "ok" : "FEHLER",
    ].join(" | "),
  );
}
console.log(`\n${rows.length} Messungen, ${failures} Fehler.`);
process.exit(failures > 0 ? 1 : 0);
