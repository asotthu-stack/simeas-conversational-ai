// Playwright-Prüfung für Docs/Etappen/E6-02-Tickets-Web.md (Auftrag E6-02 §7), analog zu
// apps/web/scripts/check-shop-state.mjs (E5-02 §9). Läuft gegen den lokalen Streaming-Proxy
// (apps/web/dist + echtes Backend auf 127.0.0.1:3110, siehe Bericht). `/api/ticket/request` und
// `/api/ticket/redeem` werden gemockt (kein Zugriff auf eine echte E-Mail-Adresse für den Code
// möglich - siehe Bericht, Abschnitt "Offene Punkte" zur Selbsttest-Ticket-Frage); alle anderen
// Routen laufen gegen das echte Backend.
// Aufruf: node scripts/check-ticket-flow.mjs [baseUrl] (Voraussetzung wie check-shop-state.mjs:
// ein laufendes Backend mit Datenbank unter BASE_URL, z. B. über einen lokalen Streaming-Proxy
// auf apps/web/dist + die echte Backend-Instanz, siehe Bericht Abschnitt "Prüfungen").
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://127.0.0.1:4174";
const results = [];
let anyFailed = false;

function report(label, ok, detail) {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

const MODE_OK = { mode: "test", ticketing: true, maintenance: false, capacityAvailable: true };
const MODE_MAINTENANCE = { mode: "test", ticketing: true, maintenance: true, capacityAvailable: true };

async function mockTicketRoutes(page, { mode = MODE_OK } = {}) {
  await page.route("**/api/session/mode", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mode) }));
  await page.route("**/api/ticket/request", (route) =>
    route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ ok: true, message: "Falls die Adresse gültig ist ..." }) }),
  );
  await page.route("**/api/ticket/redeem", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ticketToken: "e2e-ticket-token", budgetRemainingSeconds: 900, expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() }),
    }),
  );
}

const browser = await chromium.launch();

// --- 1) Ticketflow: anfordern -> Code eingeben -> Szenario waehlen -> Startseite des Flows ---
for (const width of [390, 1440]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();
  await mockTicketRoutes(page);

  await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Zugang zur Demo" }).waitFor({ state: "visible", timeout: 5000 });

  await page.getByLabel("E-Mail-Adresse").fill("besucher@example.org");
  await page.getByLabel(/mindestens 16 Jahre alt/).check();
  await page.getByRole("button", { name: "Zugangscode anfordern" }).click();

  await page.getByRole("heading", { name: "Zugangscode eingeben" }).waitFor({ state: "visible", timeout: 5000 });
  report(`nach Anforderung: neutraler Hinweis sichtbar bei ${width}px`, (await page.getByText(/Spam-Ordner/).count()) > 0, "");

  const codeInput = page.getByRole("textbox", { name: "Zugangscode", exact: true });
  await codeInput.fill("abcd2345");
  report(`Code-Eingabe erzwingt Großschreibung bei ${width}px`, (await codeInput.inputValue()) === "ABCD2345", await codeInput.inputValue());

  await page.getByRole("button", { name: "Code bestätigen" }).click();
  await page.getByRole("heading", { name: "Ticket gültig" }).waitFor({ state: "visible", timeout: 5000 });
  report(`Schritt 3 zeigt Restbudget bei ${width}px`, (await page.getByText(/15:00 Gesprächszeit/).count()) > 0, "");

  const shopCard = page.getByRole("radio", { name: /Bestell-Hotline/ });
  report(`Bestell-Hotline auswählbar (role=radio) bei ${width}px`, (await shopCard.count()) > 0, "");
  report(`übrige Szenarien zeigen "folgt" bei ${width}px`, (await page.getByText("folgt").count()) === 3, `count=${await page.getByText("folgt").count()}`);

  await shopCard.click();
  const startHeading = page.getByRole("heading", { name: "Mikrofonprüfung" });
  await startHeading.waitFor({ state: "visible", timeout: 10_000 });
  report(`Startseite des Flows (Mikrofonprüfung) erreicht bei ${width}px`, await startHeading.isVisible(), "");

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Ticketflow) bei ${width}px`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
}

// --- 2) Wartungszustand (Mode-Antwort gemockt) ---
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await mockTicketRoutes(page, { mode: MODE_MAINTENANCE });

  await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Zugang zur Demo" }).waitFor({ state: "visible", timeout: 5000 });

  report("Wartungshinweis sichtbar", (await page.getByText("Die Demo ist gerade in Wartung").count()) > 0, "");
  const requestButton = page.getByRole("button", { name: "Zugangscode anfordern" });
  report("Anforderung bei Wartung deaktiviert", await requestButton.isDisabled(), "");

  await context.close();
}

// --- 3) Tastaturbedienung: E-Mail -> Tab -> Button, Enter auf der Szenariokarte ---
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();
  await mockTicketRoutes(page);

  await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
  await page.getByLabel("E-Mail-Adresse").fill("besucher@example.org");
  await page.getByLabel(/mindestens 16 Jahre alt/).check();
  await page.getByLabel("E-Mail-Adresse").press("Enter");
  await page.getByRole("heading", { name: "Zugangscode eingeben" }).waitFor({ state: "visible", timeout: 5000 });
  report("Enter im E-Mail-Feld sendet das Formular ab", true, "");

  const codeInput = page.getByRole("textbox", { name: "Zugangscode", exact: true });
  await codeInput.fill("ABCD2345");
  await codeInput.press("Enter");
  await page.getByRole("heading", { name: "Ticket gültig" }).waitFor({ state: "visible", timeout: 5000 });
  report("Enter im Code-Feld sendet das Formular ab", true, "");

  const shopCard = page.getByRole("radio", { name: /Bestell-Hotline/ });
  await shopCard.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Mikrofonprüfung" }).waitFor({ state: "visible", timeout: 10_000 });
  report("Enter auf der fokussierten Szenariokarte navigiert weiter", true, "");

  await context.close();
}

await browser.close();

console.log("Prüfung | Befund | Details");
console.log("--- | --- | ---");
for (const r of results) {
  console.log(`${r.label} | ${r.ok ? "OK" : "FEHLER"} | ${r.detail}`);
}

if (anyFailed) {
  console.error("\nMindestens eine Prüfung ist fehlgeschlagen.");
  process.exit(1);
}
