// Playwright-Prüfung für Auftrag E12-02 §2/§4: VideoSection zeigt je Route (/, /en, /hu) nur den
// videos.json-Eintrag der passenden Seitensprache, kein Rückfall auf eine andere Sprache. Läuft
// gegen die gebaute SPA (`vite preview`, siehe check-responsive.mjs); `/media/video/videos.json`
// wird gemockt (wie in check-admin-flow.mjs) - kein echtes Medienverzeichnis/nginx-Routing nötig,
// das prüft Docs/Etappen/E12-02-Videos-je-Sprache.md separat (isolierter nginx-Testcontainer).
// Aufruf: node scripts/check-video-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail = "") {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

const MULTI_LANG_MANIFEST = [
  {
    id: "de-1",
    language: "de",
    title: "Rundgang durch die Demo",
    description: "Kurzer Überblick über die Demo.",
    src: "/media/video/de-1.mp4",
    poster: "/media/video/de-1.jpg",
    captions: "/media/video/de-1.de.vtt",
  },
  {
    id: "en-1",
    language: "en",
    title: "Demo walkthrough",
    description: "Short overview of the demo.",
    src: "/media/video/en-1.mp4",
    poster: "/media/video/en-1.jpg",
    captions: [{ src: "/media/video/en-1.en.vtt", srcLang: "en", label: "English" }],
  },
  // bewusst kein hu-Eintrag - prüft "kein Rückfall auf eine andere Sprache" für /hu.
];

async function mockVideosJson(page, body) {
  await page.route("**/media/video/videos.json", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
}

const browser = await chromium.launch();

async function checkRoute(path, label, expectVisible, expectedTitle) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockVideosJson(page, MULTI_LANG_MANIFEST);
  await page.goto(BASE_URL + path, { waitUntil: "networkidle" });

  const section = page.locator("section:has(video)");
  const visible = (await section.count()) > 0;
  report(`${label}: Sektion ${expectVisible ? "sichtbar" : "verborgen"}`, visible === expectVisible, `erwartet ${expectVisible}, erhalten ${visible}`);

  if (expectVisible && visible) {
    const heading = await page.getByRole("heading", { level: 3 }).first().textContent();
    report(`${label}: richtiger Titel`, heading === expectedTitle, `erwartet "${expectedTitle}", erhalten "${heading}"`);

    const video = page.locator("video").first();
    report(`${label}: preload="none"`, (await video.getAttribute("preload")) === "none");
    report(`${label}: kein autoplay`, (await video.getAttribute("autoplay")) === null);
    report(`${label}: aria-label gesetzt`, (await video.getAttribute("aria-label")) === expectedTitle);
    report(`${label}: poster gesetzt`, Boolean(await video.getAttribute("poster")));
  }

  await context.close();
}

await checkRoute("/", "Startseite (DE)", true, "Rundgang durch die Demo");
await checkRoute("/en", "Startseite (EN)", true, "Demo walkthrough");
await checkRoute("/hu", "Startseite (HU, kein Eintrag -> verborgen)", false, null);

// Leere Liste -> auf allen Sprachen verborgen (Auftrag E9-04 §C, unverändert).
{
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockVideosJson(page, []);
  await page.goto(BASE_URL + "/", { waitUntil: "networkidle" });
  const visible = (await page.locator("section:has(video)").count()) > 0;
  report("Startseite (DE), leere Liste: Sektion verborgen", !visible);
  await context.close();
}

await browser.close();

console.log("Prüfung | Befund | Detail");
console.log("--- | --- | ---");
for (const r of results) {
  console.log(`${r.label} | ${r.ok ? "OK" : "FEHLER"} | ${r.detail}`);
}

if (anyFailed) {
  console.error("\nFehlgeschlagen:", JSON.stringify(results.filter((r) => !r.ok), null, 2));
  process.exit(1);
}
