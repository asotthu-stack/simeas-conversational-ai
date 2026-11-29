// Playwright-Prüfung für Docs/Etappen/E5-02-Shop-Oberflaeche.md (Auftrag E5-02 §9), erweitert um
// Auftrag E8-12 §4/§11 (B-01/B-02):
// 1) Dry-Sitzung aus `GET /api/internal/selftest?scenario=shop-full` (Session 1) in
//    sessionStorage legen, Seite laden. Diese Sitzung ist zum Zeitpunkt der Antwort bereits
//    `state:"ended"` (der Selbsttest beendet jede Sitzung serverseitig, sobald ihre Schritte
//    durchgelaufen sind) - die Seite geht deshalb den Wiederherstellungspfad für eine bereits
//    beendete Sitzung (Auftrag E5-02 §7), nicht den Live-Warenkorb; `GET .../shop/state`
//    verlangt eine aktive Sitzung (Konzept §15.4) und ist für diesen Pfad bewusst nicht
//    abrufbar - geprüft wird deshalb die Ergebnisübersicht mit den echten Ablauf-Ereignissen,
//    nicht ein Warenkorb-Tab. Live-Warenkorb/-Kartenansichten sind über Vitest
//    (`realSessionReducer.test.ts`, `RealSessionContext.test.tsx`, `RealCartView`-Statuslogik)
//    mit synthetischem Snapshot abgedeckt, da der Selbsttest keine dauerhaft aktive Sitzung zum
//    Anklicken liefert.
// 1b) Dieselbe Wiederherstellung für Session 4 (`shop-full`, Nachbestand/Reklamation als Gast,
//    Auftrag E8-12 §9): die Ergebnisübersicht zeigt die neuen Schritte "Reklamation angelegt"/
//    "Benachrichtigung vorgemerkt" in der Ablauf-Zeitleiste (`RealWorkflowTimeline`, generisch
//    über `display`/`stepId`) - die (nur im aktiven Warenkorb-Tab sichtbaren) Reklamations-/
//    Benachrichtigungskarten selbst liegen außerhalb dieses Wiederherstellungspfads, siehe oben.
// 2) Start-Flow bis zur Kundenwahl (Auftrag E5-02 §2), mit gemocktem `POST /api/session/start`,
//    ohne echtes Backend - Responsive-Check bei 390/1440.
// Voraussetzung für 1): ein laufendes Backend mit Datenbank unter BASE_URL (z. B.
// `https://test.simeas.org` nach Deploy, Basic-Auth/VPN-Zugang siehe Docs/PM-Zugang.md).
// Aufruf: node scripts/check-shop-state.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail) {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

// Auftrag E8-13 §4: Produktbilder in der Bestellbestätigung geladen und mit natürlichen Maßen > 0.
async function reportImagesLoaded(label, page, locator) {
  const count = await locator.count();
  if (count === 0) {
    report(label, false, "keine Bilder gefunden");
    return;
  }
  let allOk = true;
  const details = [];
  for (let i = 0; i < count; i++) {
    const img = locator.nth(i);
    await img.scrollIntoViewIfNeeded();
    const handle = await img.elementHandle();
    if (!handle) {
      allOk = false;
      details.push("kein Element");
      continue;
    }
    await page.waitForFunction((el) => el.complete, handle, { timeout: 5000 }).catch(() => {});
    const dims = await handle.evaluate((el) => ({ naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight }));
    if (!(dims.naturalWidth > 0 && dims.naturalHeight > 0)) allOk = false;
    details.push(`${dims.naturalWidth}x${dims.naturalHeight}`);
  }
  report(label, allOk, `count=${count} dims=${details.join(",")}`);
}

// Fake-Mikrofon (anders als check-mic-flow.mjs, das bewusst vor der Mikrofonprüfung stoppt):
// Auftrag E5-02 §9 verlangt den Start-Flow "bis Kundenwahl", also über den Mikrofon-/
// Datenschutz-Schritt hinaus - dafür reicht Chromiums Fake-Gerät, ohne echte Hardware.
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

// --- 1) Dry-Sitzung (Session 1) wiederherstellen -> Ergebnisübersicht ---
try {
  const selftestResponse = await fetch(`${BASE_URL}/api/internal/selftest?scenario=shop-full`);
  if (!selftestResponse.ok) {
    report("selftest erreichbar", false, `HTTP ${selftestResponse.status}`);
  } else {
    const body = await selftestResponse.json();
    const session1 = body.session1;
    report("selftest liefert session1", Boolean(session1?.sessionId && session1?.sessionToken), JSON.stringify({ sessionId: session1?.sessionId }));

    for (const width of [390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await context.addInitScript(
        ([sessionId, sessionToken]) => {
          sessionStorage.setItem("simeas.demo.shop.session", JSON.stringify({ sessionId, sessionToken }));
        },
        [session1.sessionId, session1.sessionToken],
      );
      await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });

      const heading = page.getByRole("heading", { name: "Ergebnisübersicht" });
      await heading.waitFor({ state: "visible", timeout: 10_000 });

      const eventItemCount = await page.locator("ol li").count();
      const hasOrderComplete = (await page.getByText("Auftrag abgeschlossen").count()) > 0;
      const hasPaymentStep = (await page.getByText("Demo-Zahlung eingegangen").count()) > 0;

      const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
      const ok = eventItemCount > 0 && hasOrderComplete && hasPaymentStep && overflow.scrollWidth <= overflow.innerWidth;
      report(
        `Ergebnisübersicht bei ${width}px (Session 1, dry)`,
        ok,
        `events=${eventItemCount} orderComplete=${hasOrderComplete} paymentReceived=${hasPaymentStep} scrollWidth=${overflow.scrollWidth}/${overflow.innerWidth}`,
      );
      await reportImagesLoaded(`Bestellbestätigung zeigt Produktbilder bei ${width}px (Session 1, dry)`, page, page.locator("ul li img"));
      await context.close();
    }

    // --- 1b) Session 4 (Nachbestand/Reklamation als Gast, Auftrag E8-12 §9) wiederherstellen ---
    const session4 = body.session4;
    report("selftest liefert session4", Boolean(session4?.sessionId && session4?.sessionToken), JSON.stringify({ sessionId: session4?.sessionId }));
    if (session4?.sessionId && session4?.sessionToken) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await context.addInitScript(
        ([sessionId, sessionToken]) => {
          sessionStorage.setItem("simeas.demo.shop.session", JSON.stringify({ sessionId, sessionToken }));
        },
        [session4.sessionId, session4.sessionToken],
      );
      await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Ergebnisübersicht" }).waitFor({ state: "visible", timeout: 10_000 });

      const hasComplaintStep = (await page.getByText("Reklamation angelegt").count()) > 0;
      const hasRestockStep = (await page.getByText("Benachrichtigung vorgemerkt").count()) > 0;
      report(
        "Ergebnisübersicht zeigt Reklamations-/Nachbestand-Schritte (Session 4, dry, Auftrag E8-12 §9)",
        hasComplaintStep && hasRestockStep,
        `complaintStep=${hasComplaintStep} restockStep=${hasRestockStep}`,
      );
      await context.close();
    }
  }
} catch (error) {
  report("Dry-Sitzung-Wiederherstellung", false, String(error));
}

// --- 2) Start-Flow bis Kundenwahl (Auftrag E5-02 §9), gemocktes Backend, Responsive-Check ---
for (const width of [390, 1440]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  await page.route("**/api/session/mode", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "test", ticketing: false }) }),
  );

  await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "Testcode" }).fill("test-code-123");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByRole("heading", { name: "Mikrofonprüfung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Mikrofon prüfen" }).click();
  await page.getByRole("heading", { name: "Hinweis zur Datenverarbeitung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Verstanden, weiter" }).click();

  const customerHeading = page.getByRole("heading", { name: "Kundenrolle wählen" });
  await customerHeading.waitFor({ state: "visible", timeout: 5000 });
  const radioCount = await page.getByRole("radio").count();
  report(`Kundenwahl erreicht bei ${width}px (Auftrag E5-02 §2/§9)`, await customerHeading.isVisible(), `radios=${radioCount}`);
  report(`Kundenwahl zeigt 3 Optionen bei ${width}px (2 Kunden + 'Ohne Kundenkonto')`, radioCount === 3, `radios=${radioCount}`);

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow bei ${width}px (Start-Flow bis Kundenwahl)`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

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
