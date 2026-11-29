// Responsive-Prüfung für Docs/Etappen/E2-01-VoiceStage-Basis.md, erweitert um
// /demo/shop (Auftrag E2-02). Seit Auftrag E4-02 verbindet sich /demo/shop mit
// dem echten Backend (GET /api/session/mode); ohne laufendes Backend (reines
// `vite preview`) bleibt die Seite im Zustand "nicht verfügbar" stehen - die
// generische Overflow-Prüfung gilt unverändert, die frühere fest verdrahtete
// Prüfung auf den Mock-Button "Gespräch beenden" entfällt (kein statisch
// garantiertes Element mehr, siehe Docs/Etappen/E4-02-Web-Anbindung.md).
// Voraussetzung: `pnpm --filter @simeas/web run dev` bzw. `vite preview` läuft
// unter der in BASE_URL angegebenen Adresse.
// Aufruf: node scripts/check-responsive.mjs [baseUrl]
import { chromium } from "playwright";
import sharp from "sharp";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const widths = [320, 390, 768, 1024, 1440];
const pages = [
  ["/", "Startseite"],
  ["/demo", "Szenariowahl (Demo)"],
  ["/demo/shop", "Demo-Grundgerüst (Bestell-Hotline)"],
  ["/so-funktioniert-es", "So funktioniert es"],
  // Auftrag E9-05 §4: die beiden neuen Seiten (Kennzahlentabelle, Beispiele, Grundsätze, Schritte)
  // mitprüfen - gleiche Breiten wie alle anderen öffentlichen Seiten.
  ["/praxis", "Aus der Praxis"],
  ["/verantwortung", "Verantwortung"],
  ["/ueber", "Über SIMEAS"],
  ["/rechtliches", "Rechtliches"],
  // Auftrag E10-01b §2: englische Routen mitprüfen (zusätzlich zu den deutschen Seiten oben).
  ["/en", "Startseite (EN)"],
  ["/en/how-it-works", "How it works (EN)"],
  ["/en/in-practice", "In practice (EN)"],
  ["/en/responsibility", "Responsibility (EN)"],
  ["/en/about", "About (EN)"],
  ["/en/demo", "Scenario picker (Demo, EN)"],
  // Auftrag E10-01c Teil D2: explizit gefordert - englische Rechtstexte (Übersetzungshinweis
  // plus Link auf die deutsche Fassung, siehe apps/web/src/routes/Legal.tsx) auf Überlauf prüfen.
  ["/en/privacy", "Privacy Policy (EN)"],
  // Auftrag E11-01a §3: ungarische Routen mitprüfen (nginx-Fallback liefert bis E11-01b das
  // deutsche dist/index.html, die SPA selbst rendert aber bereits die ungarische Fassung).
  ["/hu", "Startseite (HU)"],
  ["/hu/igy-mukodik", "Így működik (HU)"],
  ["/hu/a-gyakorlatban", "A gyakorlatban (HU)"],
  ["/hu/felelosseg", "Felelősség (HU)"],
  ["/hu/rolunk", "Rólunk (HU)"],
  ["/hu/demo", "Szcenárióválasztó (Demo, HU)"],
  // Auftrag E11-01b §1: eigene ungarische Rechtstextfassung (siehe apps/web/src/legal/content.ts
  // getLegalSectionsHu) mit dem Übersetzungshinweis + Link auf die deutsche Fassung.
  ["/hu/adatvedelem", "Adatvédelem (HU)"],
  // Auftrag E15-04a §4: Patientenservice. Ohne Backend (reines `vite preview`) zeigt der Rahmen
  // "nicht verfügbar"; die Dev-Zustände (`?state=…`) liefern Vorgespräch/Startkarten und die
  // Gesprächsfläche ohne Netzwerkzugriff.
  ["/demo/emotive", "Patientenservice (ohne Backend: nicht verfügbar)"],
  ["/demo/emotive?state=roleSelected", "Patientenservice: Vorgespräch und Startkarten (Dev-Zustand)"],
  ["/demo/emotive?state=active", "Patientenservice: Gespräch (Dev-Zustand)"],
  ["/demo/emotive?state=ended", "Patientenservice: Ergebnis (Dev-Zustand)"],
  // Auftrag E15-04b §5: Fachreiter mit Daten, Abschnitt "Was passt der Agent an?", Nachfragen.
  ["/demo/emotive?state=active&role=offer", "Patientenservice: Termine mit Angebot und Countdown (Dev-Zustand)"],
  ["/demo/emotive?state=active&role=booked", "Patientenservice: gebucht, Vorgang, Übergabe, Beobachtungen (Dev-Zustand)"],
  ["/demo/emotive?state=active&role=empty", "Patientenservice: Abschnitt ohne Beobachtungen, Hinweis verborgen (Dev-Zustand)"],
  ["/demo/emotive?state=afterCall&role=offer", "Patientenservice: Nachgespräch mit Nachfragen (Dev-Zustand)"],
  ["/demo/emotive?state=ended&role=booked", "Patientenservice: Ergebnis mit Nachfragen (Dev-Zustand)"],
];

const browser = await chromium.launch();
const results = [];

for (const [path, label] of pages) {
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto(BASE_URL + path, { waitUntil: "networkidle" });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));

    results.push({
      label,
      path,
      width,
      scrollWidth: overflow.scrollWidth,
      ok: overflow.scrollWidth <= overflow.innerWidth,
    });
    await context.close();
  }
}

await browser.close();

// --- Patientenservice auf dem Smartphone (Auftrag E15-04a §4): Stopptaste und Gesprächsfläche
// (Sprachanzeige) müssen ohne Scrollen im sichtbaren Bereich liegen. ---
const phoneBrowser = await chromium.launch();
for (const [width, height] of [
  [320, 640],
  [390, 844],
]) {
  const context = await phoneBrowser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/emotive?state=active`, { waitUntil: "networkidle" });
  const inViewport = async (locator) => {
    const box = await locator.first().boundingBox();
    return Boolean(box) && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width;
  };
  const stopOk = await inViewport(page.getByRole("button", { name: /Gespräch beenden/ }));
  const stageOk = await inViewport(page.locator('[data-state="listening"]'));
  results.push({
    label: "Patientenservice: Stopptaste und Sprachanzeige ohne Scrollen sichtbar",
    path: "/demo/emotive?state=active",
    width,
    scrollWidth: "",
    ok: stopOk && stageOk,
    detail: `Stopptaste ${stopOk ? "sichtbar" : "NICHT sichtbar"}, Sprachanzeige ${stageOk ? "sichtbar" : "NICHT sichtbar"} (Viewport ${width}x${height})`,
  });
  await context.close();
}
await phoneBrowser.close();

// --- Textkontrast Hero/Abschluss (Auftrag E8-13 §2/§5) ---
// WCAG-Kontrastformel (relative Luminanz, https://www.w3.org/TR/WCAG21/#contrast-minimum).
function relativeLuminance([r, g, b]) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [rl, gl, bl] = [r, g, b].map(toLinear);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

function contrastRatio(rgbA, rgbB) {
  const [l1, l2] = [relativeLuminance(rgbA), relativeLuminance(rgbB)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

function parseCssColor(css) {
  const match = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [255, 255, 255];
}

async function sampleClip(page, clip) {
  const png = await page.screenshot({ clip });
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    n += 1;
  }
  return [r / n, g / n, b / n];
}

// Sampelt den tatsächlich gerenderten Hintergrund (Bild + Overlay + Verlauf) direkt über dem
// Element per Screenshot, statt CSS `background-size: cover` selbst nachzurechnen - ein schmaler
// Streifen oberhalb der Textzeile liegt noch in der dunklen Textsicherheitszone, aber außerhalb
// der Buchstabenglyphen. Für Überschriften, die direkt auf dem Hero-/Abschluss-Bild sitzen.
async function sampleBackgroundAbove(page, locator) {
  const box = await locator.boundingBox();
  const clip = { x: Math.max(box.x, 0), y: Math.max(box.y - 14, 0), width: Math.max(Math.min(box.width, 240), 10), height: 8 };
  return sampleClip(page, clip);
}

// Für Buttons mit eigener Füllfarbe: eine Ecke innerhalb der Fläche (Padding), nicht darüber -
// dort sitzt der Text auf der Button-Füllung, nicht auf dem Hero-/Abschluss-Bild dahinter.
async function sampleButtonFill(page, locator) {
  const box = await locator.boundingBox();
  const clip = { x: box.x + 6, y: box.y + 4, width: 10, height: Math.max(Math.min(box.height - 8, 8), 4) };
  return sampleClip(page, clip);
}

async function reportContrast(label, page, locator, sampler = sampleBackgroundAbove) {
  const color = await locator.evaluate((el) => getComputedStyle(el).color);
  const textRgb = parseCssColor(color);
  const bgRgb = await sampler(page, locator);
  const ratio = contrastRatio(textRgb, bgRgb);
  results.push({
    label,
    path: "(Kontrast)",
    width: "",
    scrollWidth: "",
    ok: ratio >= 4.5,
    detail: `Kontrast ${ratio.toFixed(2)}:1 (Text rgb(${textRgb.map((v) => Math.round(v)).join(",")}) auf Hintergrund rgb(${bgRgb.map((v) => Math.round(v)).join(",")}))`,
  });
}

const contrastBrowser = await chromium.launch();
for (const width of [390, 1440]) {
  const context = await contrastBrowser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await reportContrast(`Hero-Überschrift Kontrast bei ${width}px`, page, page.locator("h1"));
  await reportContrast(`Hero-CTA Kontrast bei ${width}px`, page, page.getByRole("link", { name: "Live-Demo erleben", exact: false }).first(), sampleButtonFill);
  await page.locator("h2", { hasText: "Bereit für ein Gespräch?" }).scrollIntoViewIfNeeded();
  await reportContrast(`Abschluss-Überschrift Kontrast bei ${width}px`, page, page.locator("h2", { hasText: "Bereit für ein Gespräch?" }));
  await reportContrast(
    `Abschluss-CTA Kontrast bei ${width}px`,
    page,
    page.getByRole("link", { name: "Live-Demo erleben", exact: false }).last(),
    sampleButtonFill,
  );
  await context.close();
}
await contrastBrowser.close();

// --- Gesamtgewicht Startseite (Auftrag E8-13 §5): HTML+CSS+JS+Bilder (first view) bei 390/1440px ---
const weightRows = [];
const weightBrowser = await chromium.launch();
for (const width of [390, 1440]) {
  const context = await weightBrowser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const bytesByType = { html: 0, css: 0, js: 0, image: 0, other: 0 };
  page.on("response", async (response) => {
    try {
      const buffer = await response.body();
      const contentType = response.headers()["content-type"] ?? "";
      let bucket = "other";
      if (contentType.includes("text/html")) bucket = "html";
      else if (contentType.includes("text/css")) bucket = "css";
      else if (contentType.includes("javascript")) bucket = "js";
      else if (contentType.startsWith("image/")) bucket = "image";
      bytesByType[bucket] += buffer.length;
    } catch {
      // Antworten ohne Body (z. B. Redirects) tragen nichts zum Gewicht bei.
    }
  });
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  const withoutImages = bytesByType.html + bytesByType.css + bytesByType.js + bytesByType.other;
  const withImages = withoutImages + bytesByType.image;
  weightRows.push({ width, bytesByType, withoutImages, withImages });
  await context.close();
}
await weightBrowser.close();

console.log("Seite | Breite | scrollWidth | Befund");
console.log("--- | --- | --- | ---");
for (const r of results) {
  console.log(`${r.label} (${r.path}) | ${r.width} | ${r.scrollWidth} | ${r.ok ? "OK" : "OVERFLOW/FEHLER"}${r.detail ? " | " + r.detail : ""}`);
}

console.log("\nGesamtgewicht Startseite (first view) | Breite | HTML+CSS+JS+Sonstiges (vorher, ohne Bilder) | + Bilder (nachher) | Bilder");
console.log("--- | --- | --- | --- | ---");
for (const row of weightRows) {
  console.log(
    `Startseite | ${row.width}px | ${(row.withoutImages / 1024).toFixed(1)} kB | ${(row.withImages / 1024).toFixed(1)} kB | ${(row.bytesByType.image / 1024).toFixed(1)} kB`,
  );
}

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.error("\nFehlgeschlagen:", JSON.stringify(failed, null, 2));
  process.exit(1);
}
