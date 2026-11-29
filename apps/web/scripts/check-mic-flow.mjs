// Playwright-Prüfung für Docs/Etappen/E4-02-Web-Anbindung.md (Auftrag E4-02 §7):
// Gesprächsstart-Flow bis zur Mikrofonprüfung, ohne echtes Mikrofon/Gerät, bei
// 390 und 1440 CSS-Pixeln. `GET /api/session/mode` wird auf "test" gemockt,
// damit die Prüfung ohne laufendes Backend auskommt; getUserMedia() wird
// bewusst NICHT aufgerufen (kein echtes Gerät im Testlauf verfügbar/nötig).
// Voraussetzung: `pnpm --filter @simeas/web run dev` bzw. `vite preview` läuft
// unter der in BASE_URL angegebenen Adresse.
// Aufruf: node scripts/check-mic-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const widths = [390, 1440];

const browser = await chromium.launch();
const results = [];

for (const width of widths) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();

  await page.route("**/api/session/mode", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ mode: "test", ticketing: false }),
    }),
  );

  await page.goto(BASE_URL + "/demo/shop", { waitUntil: "networkidle" });

  await page.getByRole("textbox", { name: "Testcode" }).fill("test-code-123");
  await page.getByRole("button", { name: "Weiter" }).click();

  const micHeading = page.getByRole("heading", { name: "Mikrofonprüfung" });
  await micHeading.waitFor({ state: "visible", timeout: 5000 });
  const micButton = page.getByRole("button", { name: "Mikrofon prüfen" });

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  results.push({
    width,
    headingVisible: await micHeading.isVisible(),
    micButtonVisible: await micButton.isVisible(),
    scrollWidth: overflow.scrollWidth,
    innerWidth: overflow.innerWidth,
    ok: (await micHeading.isVisible()) && (await micButton.isVisible()) && overflow.scrollWidth <= overflow.innerWidth,
  });

  await context.close();
}

await browser.close();

console.log("Breite | Mikrofonprüfung sichtbar | scrollWidth | Befund");
console.log("--- | --- | --- | ---");
for (const r of results) {
  console.log(`${r.width} | ${r.headingVisible && r.micButtonVisible} | ${r.scrollWidth} | ${r.ok ? "OK" : "FEHLER"}`);
}

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.error("\nFehlgeschlagen:", JSON.stringify(failed, null, 2));
  process.exit(1);
}
