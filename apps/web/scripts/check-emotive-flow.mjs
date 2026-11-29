// Playwright-Prüfung für Auftrag E15-04b §5 (Patientenservice): Vorgespräch mit Kartenwahl, beide
// Fachreiter mit Daten, Angebots-Countdown, gebuchter Termin, Vorgang, vorgemerkte Übergabe,
// Abschnitt "Was passt der Agent an?" (auch leer) und die drei freiwilligen Nachfragen inklusive
// "Überspringen". Läuft vollständig über die Dev-Zustände (`?state=…&role=offer|booked|empty`),
// ohne Backend - nur der Feedback-Aufruf wird gemockt.
//
// Aufruf: node scripts/check-emotive-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail = "") {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

async function open(browser, path, width = 390, height = 844) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}${path}`, { waitUntil: "networkidle" });
  return { page, context };
}

async function has(page, text) {
  return (await page.getByText(text, { exact: false }).count()) > 0;
}

async function noOverflow(page, label) {
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
  report(`${label}: kein horizontales Scrollen`, o.s <= o.w, `${o.s}/${o.w}`);
}

async function checkPreface(browser) {
  const { page, context } = await open(browser, "/demo/emotive?state=roleSelected");
  report("Vorgespräch: Hinweis fiktive Beratungssituation", await has(page, "Fiktive Beratungssituation mit KI"));
  report("Vorgespräch: 'keine Audioanalyse' sichtbar", await has(page, "keine Audioanalyse"));
  const group = page.getByRole("radiogroup", { name: "Startkarte auswählen" });
  const radios = group.getByRole("radio");
  report("Vorgespräch: vier Startkarten", (await radios.count()) === 4, String(await radios.count()));
  await radios.first().click();
  report("Vorgespräch: Karte wählbar", (await radios.first().getAttribute("aria-checked")) === "true");
  report("Vorgespräch: Schalter 'vor dem Agenten verbergen'", (await page.getByText("Hinweis vor dem Agenten verbergen").count()) > 0);
  await noOverflow(page, "Vorgespräch");
  await context.close();
}

async function checkOfferTabs(browser, width) {
  const { page, context } = await open(browser, "/demo/emotive?state=active&role=offer", width);
  const prefix = `Termine/Angebot (${width}px)`;
  report(`${prefix}: abgesagter Termin mit Hinweis`, (await page.getByTestId("emotive-cancelled").count()) === 1 && (await has(page, "Von der Praxis abgesagt")));
  report(`${prefix}: zwei Vorschläge`, (await page.getByTestId("emotive-slot").count()) === 2);
  const countdown = page.getByTestId("emotive-offer-countdown");
  const first = (await countdown.textContent()) ?? "";
  report(`${prefix}: Restlaufzeit angezeigt`, /noch \d:\d\d Min\. gültig/.test(first), first);
  await page.waitForTimeout(2200);
  const second = (await countdown.textContent()) ?? "";
  report(`${prefix}: Countdown läuft`, second !== first, `${first} -> ${second}`);
  report(`${prefix}: kein gebuchter Termin`, (await page.getByTestId("emotive-booked").count()) === 0 && (await has(page, "Noch kein Termin gebucht")));
  report(`${prefix}: keine Fachrichtung/Behandlungsanlass`, !(await has(page, "Fachrichtung")) && !(await has(page, "Behandlungsanlass")));
  await noOverflow(page, prefix);

  await page.getByRole("tab", { name: "Anliegen" }).click();
  const cases = "Anliegen (leer)";
  report(`${cases}: kein Vorgang, keine Übergabe`, (await has(page, "Noch kein Vorgang angelegt")) && (await has(page, "Keine Übergabe vorgemerkt")));
  report(`${cases}: Abschnitt 'Was passt der Agent an?' sichtbar`, (await page.getByRole("heading", { name: "Was passt der Agent an?" }).count()) === 1);
  report(`${cases}: leerer Zustand 'Noch keine Beobachtungen'`, (await page.getByTestId("emotive-adapt-empty").count()) === 1);
  report(`${cases}: Karte als Spielanweisung gekennzeichnet`, (await page.getByTestId("emotive-adapt-role").count()) === 1 && (await has(page, "Spielanweisung der Testperson")));
  const adaptText = (await page.getByTestId("emotive-adaptation").textContent()) ?? "";
  report(`${cases}: kein Gefühlsetikett/Prozent/'erkannt'/'gemessen'`, !/erkannt|gemessen|%|Prozent/i.test(adaptText.replace(/keine Erkennung und keine Messung/g, "")), adaptText.slice(0, 60));
  await noOverflow(page, cases);
  await context.close();
}

async function checkBooked(browser, width) {
  const { page, context } = await open(browser, "/demo/emotive?state=active&role=booked", width);
  const prefix = `Termine/gebucht (${width}px)`;
  report(`${prefix}: gebuchter Termin deutlich`, (await page.getByTestId("emotive-booked").count()) === 1 && (await has(page, "Gebucht")));
  report(`${prefix}: kein offenes Angebot`, (await page.getByTestId("emotive-slot").count()) === 0);
  await page.getByRole("tab", { name: "Anliegen" }).click();
  const cases = `Anliegen (${width}px)`;
  report(`${cases}: Vorgang mit Nummer und Art`, (await has(page, "Vorgang EM-C1DEV0 – Nachrückliste")));
  report(`${cases}: Übergabe vorgemerkt, niemand verbunden`, (await page.getByTestId("emotive-handoff").textContent())?.includes("Übergabe an einen Menschen vorgemerkt – es wird niemand verbunden.") === true);
  report(`${cases}: Outbox 'nicht versendet'`, await has(page, "nicht versendet"));
  const observed = (await page.getByTestId("emotive-adapt-observed").textContent()) ?? "";
  report(`${cases}: nur belegte Ereignisse`, observed.includes("Unterbrechung respektiert") && observed.includes("Pause abgewartet"), observed);
  report(`${cases}: kein 'Noch keine Beobachtungen' bei Beobachtungen`, (await page.getByTestId("emotive-adapt-empty").count()) === 0);
  await noOverflow(page, cases);
  await context.close();
}

async function checkHiddenHint(browser) {
  const { page, context } = await open(browser, "/demo/emotive?state=active&role=empty");
  await page.getByRole("tab", { name: "Anliegen" }).click();
  report("Anliegen: 'Vor dem Agenten verborgen' bei verborgenem Hinweis", await has(page, "Vor dem Agenten verborgen"));
  await context.close();
}

async function checkFeedback(browser) {
  // Absenden
  {
    const { page, context } = await open(browser, "/demo/emotive?state=ended&role=booked");
    let body = null;
    await page.route(/\/api\/session\/[^/]+\/emotive\/feedback$/, (route) => {
      body = JSON.parse(route.request().postData() ?? "{}");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    report("Nachfragen: drei Fragen sichtbar", (await has(page, "Haben Sie sich ernst genommen gefühlt?")) && (await has(page, "War das Tempo passend?")) && (await has(page, "War der nächste Schritt verständlich?")));
    report("Nachfragen: 'Überspringen' erreichbar", await page.getByRole("button", { name: "Überspringen" }).isVisible());
    report("Nachfragen: Absenden ohne Antworten gesperrt", await page.getByRole("button", { name: "Absenden" }).isDisabled());
    await page.getByLabel("Ja").first().check();
    await page.getByLabel("Passend").check();
    await page.getByLabel("Ja").nth(1).check();
    await page.getByLabel(/Möchten Sie etwas ergänzen/).fill("Alles gut.");
    await page.getByRole("button", { name: "Absenden" }).click();
    await page.getByTestId("emotive-feedback-thanks").waitFor({ state: "visible", timeout: 5000 });
    report("Nachfragen: Absenden und Danksagung", body?.takenSeriously === "yes" && body?.pace === "ok" && body?.nextStepClear === "yes" && body?.comment === "Alles gut.", JSON.stringify(body));
    report("Nachfragen: nach Danksagung keine weitere Frage", (await page.getByRole("button", { name: "Absenden" }).count()) === 0);
    await context.close();
  }
  // Überspringen, kein erneutes Einblenden
  {
    const { page, context } = await open(browser, "/demo/emotive?state=ended&role=booked");
    await page.getByRole("button", { name: "Überspringen" }).click();
    report("Nachfragen: Überspringen blendet aus", (await page.getByTestId("emotive-feedback").count()) === 0);
    await page.reload({ waitUntil: "networkidle" });
    report("Nachfragen: nach Überspringen kein erneutes Einblenden", (await page.getByTestId("emotive-feedback").count()) === 0);
    await context.close();
  }
  // Scheitern bleibt leise
  {
    const { page, context } = await open(browser, "/demo/emotive?state=ended&role=booked");
    await page.route(/\/api\/session\/[^/]+\/emotive\/feedback$/, (route) => route.abort());
    await page.getByLabel("Teilweise").check();
    await page.getByLabel("Zu schnell").check();
    await page.getByLabel("Nein").nth(1).check();
    await page.getByRole("button", { name: "Absenden" }).click();
    await page.getByTestId("emotive-feedback-failed").waitFor({ state: "visible", timeout: 5000 });
    report("Nachfragen: Scheitern nur Hinweiszeile, Überspringen bleibt", await page.getByRole("button", { name: "Überspringen" }).isEnabled());
    await context.close();
  }
  // Nachgesprächsbereich (afterCall) mit Angebotsmeldung
  {
    const { page, context } = await open(browser, "/demo/emotive?state=afterCall&role=offer");
    report("Nachgespräch: Angebotsmeldung", await has(page, "Ihr Terminvorschlag ist noch wenige Minuten gültig."));
    report("Nachgespräch: Nachfragen sichtbar", (await page.getByTestId("emotive-feedback").count()) === 1);
    await context.close();
  }
  {
    const { page, context } = await open(browser, "/demo/emotive?state=afterCall&role=booked");
    report("Nachgespräch: Vorgangsmeldung", await has(page, "Ihr Anliegen liegt dem Demo-Praxisteam vor."));
    await context.close();
  }
  {
    const { page, context } = await open(browser, "/demo/emotive?state=ended&role=booked", 320, 640);
    await noOverflow(page, "Nachfragen (320px)");
    await context.close();
  }
}

const browser = await chromium.launch();
await checkPreface(browser);
for (const width of [390, 1440]) {
  await checkOfferTabs(browser, width);
  await checkBooked(browser, width);
}
await checkHiddenHint(browser);
await checkFeedback(browser);
await browser.close();

console.log("Prüfung | Befund | Details");
console.log("--- | --- | ---");
for (const r of results) console.log(`${r.label} | ${r.ok ? "OK" : "FEHLER"} | ${r.detail}`);
if (anyFailed) {
  console.error("\nMindestens eine Prüfung ist fehlgeschlagen.");
  process.exit(1);
}
