// Messung für Auftrag E15-11 (B-24): Szenarioraster der Seite /demo (Schritt 3, Kartenwahl) mit
// vier bzw. fünf Karten, je Sprache (/demo, /en/demo, /hu/demo) und Breite (320/768/1200/1440/1920).
// Geschwisterskript zu check-home-scenarios.mjs. Erwartung: fünf Karten wie auf der Startseite -
// ab 1200 px 3+2, bei 768 px 2+2+1, letzte Zeile mittig, alle Karten gleich breit (≤ 1 px);
// vier Karten: ab 1200 px 4 in einer Zeile. Kein Ticket wird angelegt: ein Ticket kommt nur aus
// `sessionStorage`, `GET /api/ticket/status` und `GET /api/session/mode` werden per Stub beantwortet,
// alle Nicht-GET-Anfragen an /api werden blockiert (und gezählt: muss 0 bleiben).
// Voraussetzung: `vite preview` (o. ä.) läuft unter BASE_URL.
// Aufruf: node scripts/check-demo-scenarios.mjs [baseUrl]
import { URL } from "node:url";
import { chromium } from "playwright";

const BASE_URL = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "http://localhost:4173";
const widths = [320, 768, 1200, 1440, 1920];
const locales = [
  ["de", "/demo"],
  ["en", "/en/demo"],
  ["hu", "/hu/demo"],
];
const ON = { enabled: true, agentConfigured: true, languages: { de: true, en: true, hu: true } };
const OFF = { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } };
const modeFor = (emotive) => ({
  mode: "test",
  ticketing: true,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  capacityUnavailableReason: null,
  scenarios: { shop: ON, support: ON, hotel: ON, techsupport: ON, emotive },
  qualityAnalysis: "off",
});

function measure() {
  const grid = document.querySelector('div[role="group"][class*="scenarioGrid"]');
  if (!grid) return null;
  const g = grid.getBoundingClientRect();
  const cards = [...grid.children].map((card) => {
    const r = card.getBoundingClientRect();
    const texts = [...card.querySelectorAll("h3, p")];
    const textOverflow = texts.filter((el) => {
      const t = el.getBoundingClientRect();
      return el.scrollWidth > el.clientWidth + 0.5 || t.left < r.left - 0.5 || t.right > r.right + 0.5;
    }).length;
    return {
      left: r.left,
      right: r.right,
      top: Math.round(r.top + window.scrollY),
      width: r.width,
      overflow: card.scrollWidth > card.clientWidth + 0.5 || r.left < g.left - 0.5 || r.right > g.right + 0.5,
      textOverflow,
    };
  });
  const rows = new Map();
  for (const card of cards) rows.set(card.top, [...(rows.get(card.top) ?? []), card]);
  const rowList = [...rows.values()];
  const last = rowList[rowList.length - 1];
  const widthsAll = cards.map((card) => card.width);
  const maxPerRow = Math.max(...rowList.map((row) => row.length));
  let centerDelta = 0;
  if (last.length < maxPerRow) centerDelta = Math.abs(last[0].left - g.left - (g.right - last[last.length - 1].right));
  return {
    count: cards.length,
    perRow: rowList.map((row) => row.length).join("+"),
    cardWidth: Math.round(widthsAll[0]),
    widthSpread: Math.max(...widthsAll) - Math.min(...widthsAll),
    centerDelta,
    overflowCards: cards.filter((card) => card.overflow).length,
    textOverflow: cards.reduce((sum, card) => sum + card.textOverflow, 0),
    pageScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}

const browser = await chromium.launch();
let failures = 0;
console.log("variant | locale | width | Karten | Zeilen | Kartenbreite | Breitenstreuung | Mitte Δ | Überlauf Karte/Text | scrollX | blockierte Nicht-GET");
for (const variant of ["five", "four"]) {
  for (const [locale, route] of locales) {
    for (const width of widths) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      let blocked = 0;
      await page.addInitScript(() => {
        sessionStorage.setItem(
          "simeas.demo.ticket",
          JSON.stringify({ ticketToken: "stub-not-a-real-ticket", expiresAt: new Date(Date.now() + 900_000).toISOString(), budgetRemainingSeconds: 800 }),
        );
      });
      await page.route("**/api/**", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== "GET") {
          blocked += 1;
          return route.abort();
        }
        const body = url.pathname === "/api/session/mode" ? modeFor(variant === "five" ? ON : OFF) : url.pathname === "/api/ticket/status"
          ? { state: "active", budgetRemainingSeconds: 800, expiresAt: new Date(Date.now() + 800_000).toISOString() }
          : null;
        if (!body) return route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"stub"}' });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      });
      await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
      const expected = variant === "five" ? 5 : 4;
      await page
        .waitForFunction((n) => document.querySelector('div[role="group"][class*="scenarioGrid"]')?.children.length === n, expected, { timeout: 5000 })
        .catch(() => undefined);
      await page.evaluate(async () => {
        const grid = document.querySelector('div[role="group"][class*="scenarioGrid"]');
        grid?.scrollIntoView();
        await Promise.all([...(grid?.querySelectorAll("img") ?? [])].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; }))));
      });
      const m = await page.evaluate(measure);
      const problems = [];
      if (!m) problems.push("Raster fehlt");
      else {
        if (m.count !== expected) problems.push(`Karten ${m.count}≠${expected}`);
        if (m.overflowCards || m.textOverflow) problems.push("Überlauf");
        if (m.pageScrollX > 0) problems.push("waagerechtes Scrollen");
        if (m.widthSpread > 1) problems.push("ungleiche Kartenbreite");
        if (m.centerDelta > 1) problems.push("letzte Zeile nicht mittig");
        const want = { five: { 1200: "3+2", 1440: "3+2", 1920: "3+2", 768: "2+2+1", 320: "1+1+1+1+1" }, four: { 1200: "4", 1440: "4", 1920: "4", 768: "2+2", 320: "1+1+1+1" } }[variant][width];
        if (m.perRow !== want) problems.push(`Zeilen ${m.perRow}≠${want}`);
      }
      if (blocked > 0) problems.push(`Nicht-GET-Anfragen ${blocked}`);
      if (problems.length) failures += 1;
      console.log(
        m
          ? `${variant} | ${locale} | ${width} | ${m.count} | ${m.perRow} | ${m.cardWidth} | ${m.widthSpread.toFixed(1)} | ${m.centerDelta.toFixed(1)} | ${m.overflowCards}/${m.textOverflow} | ${m.pageScrollX} | ${blocked}${problems.length ? ` | FEHLER: ${problems.join(", ")}` : ""}`
          : `${variant} | ${locale} | ${width} | FEHLER: ${problems.join(", ")}`,
      );
      await context.close();
    }
  }
}
await browser.close();
console.log(`\n${failures === 0 ? "OK" : `FEHLER: ${failures}`}`);
process.exit(failures === 0 ? 0 : 1);
