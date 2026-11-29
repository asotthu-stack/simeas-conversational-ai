// Auftrag E6-04 (unabhaengige Pruefung Etappe 6): ergaenzt E6-02s check-ticket-flow.mjs um
// Faelle, die dort fehlten: Fehlertexte (falscher Code, abgelaufen, Wartung bereits dort,
// zu viele Fehlversuche, ausgebucht) und eine REALE (nicht gemockte) Restbudget-Anzeige nach
// bereits verbrauchter Zeit (Szenariowechsel-Effekt) ueber einen echten, direkt in
// simeas_test eingefuegten Ticket-Datensatz (kein Zugriff auf eine echte Mailbox fuer den
// Code noetig - Token-Hash ist pepper-unabhaengig, siehe Pruefbericht).
// Aufruf: node scripts/check-ticket-errors-and-budget.mjs [baseUrl] [ticketToken]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://127.0.0.1:4174";
const REAL_TICKET_TOKEN = process.argv[3];
const results = [];
let anyFailed = false;

function report(label, ok, detail = "") {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

const MODE_OK = { mode: "test", ticketing: true, maintenance: false, capacityAvailable: true };

async function mockMode(page, mode = MODE_OK) {
  await page.route("**/api/session/mode", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mode) }));
}

const browser = await chromium.launch();

// --- 1) Fehlertexte beim Code-Schritt ---
const codeErrorCases = [
  { label: "falscher Code", status: 401, body: { error: { code: "invalid_code", message: "Code oder E-Mail-Adresse ungültig." } }, expectText: "Code oder E-Mail-Adresse ungültig" },
  { label: "abgelaufener Code", status: 410, body: { error: { code: "ticket_expired", message: "Dieses Ticket ist abgelaufen." } }, expectText: "abgelaufen" },
  { label: "zu viele Fehlversuche", status: 429, body: { error: { code: "too_many_attempts", message: "Zu viele Fehlversuche - Ticket gesperrt." } }, expectText: "Zu viele Fehlversuche" },
];

for (const testCase of codeErrorCases) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await mockMode(page);
  await page.route("**/api/ticket/request", (route) => route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ ok: true, message: "..." }) }));
  await page.route("**/api/ticket/redeem", (route) => route.fulfill({ status: testCase.status, contentType: "application/json", body: JSON.stringify(testCase.body) }));

  await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
  await page.getByLabel("E-Mail-Adresse").fill("besucher@example.org");
  await page.getByLabel(/mindestens 16 Jahre alt/).check();
  await page.getByRole("button", { name: "Zugangscode anfordern" }).click();
  await page.getByRole("heading", { name: "Zugangscode eingeben" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("textbox", { name: "Zugangscode", exact: true }).fill("ABCD2345");
  await page.getByRole("button", { name: "Code bestätigen" }).click();

  await page.waitForTimeout(300);
  const visible = (await page.getByText(new RegExp(testCase.expectText)).count()) > 0;
  report(`Fehlertext "${testCase.label}" sichtbar`, visible, visible ? "" : "Text nicht gefunden");
  const stillOnCodeStep = (await page.getByRole("heading", { name: "Zugangscode eingeben" }).count()) > 0;
  report(`bleibt nach "${testCase.label}" auf Schritt 2`, stillOnCodeStep, "");

  await context.close();
}

// --- 2) Ausgebucht (capacity) beim Anforderungsschritt ---
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await mockMode(page);
  await page.route("**/api/ticket/request", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "capacity", message: "Kapazität derzeit erschöpft." } }) }),
  );

  await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
  await page.getByLabel("E-Mail-Adresse").fill("besucher@example.org");
  await page.getByLabel(/mindestens 16 Jahre alt/).check();
  await page.getByRole("button", { name: "Zugangscode anfordern" }).click();
  await page.waitForTimeout(300);
  const visible = (await page.getByText("Die Demo ist derzeit ausgebucht").count()) > 0;
  report("Fehlertext \"ausgebucht\" (capacity) sichtbar", visible, "");
  const stillOnEmailStep = (await page.getByRole("heading", { name: "Zugang zur Demo" }).count()) > 0;
  report("bleibt bei \"ausgebucht\" auf Schritt 1 (kein falscher Fortschritt)", stillOnEmailStep, "");

  await context.close();
}

// --- 3) Reale (nicht gemockte) Restbudget-Anzeige: echtes Ticket mit bereits verbrauchter
//        Zeit (600 von 900s) direkt in simeas_test eingefuegt, ueber sessionStorage geladen.
//        Zeigt, dass Schritt 3 nicht die volle 15:00, sondern die tatsaechliche serverseitige
//        Restzeit anzeigt - der fuer "Szenario wechseln" entscheidende Anzeigepfad
//        (GET /api/ticket/status), ohne eine echte ElevenLabs-Wortverbindung aufzubauen.
if (REAL_TICKET_TOKEN) {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(
      (ticket) => {
        sessionStorage.setItem("simeas.demo.ticket", JSON.stringify(ticket));
      },
      { ticketToken: REAL_TICKET_TOKEN, expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(), budgetRemainingSeconds: 300 },
    );

    await page.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Ticket gültig" }).waitFor({ state: "visible", timeout: 5000 });
    const bodyText = await page.locator("body").innerText();
    const shows5min = /5:00|04:5\d|300/.test(bodyText) && !/15:00/.test(bodyText);
    report(`Schritt 3 zeigt reales Restbudget ~5:00 (nicht 15:00) bei ${width}px`, shows5min, bodyText.match(/\d{1,2}:\d{2}/g)?.join(",") ?? "kein Zeitmuster gefunden");

    const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
    report(`kein horizontaler Overflow (Restbudget-Ansicht) bei ${width}px`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

    await context.close();
  }
} else {
  report("reale Restbudget-Anzeige (Schritt 3) geprüft", false, "kein REAL_TICKET_TOKEN übergeben - übersprungen");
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
