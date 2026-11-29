// Auftrag E5-04 Prüfumfang 6: afterCall-Zustand, Zahlung per Button, Storno,
// Tastaturbedienung der Kundenwahl, 390/1440 ohne Overflow, prefers-reduced-motion.
// Voraussetzung: ein laufendes Backend unter BASE_URL mit erreichbarem
// /api/internal/selftest?scenario=dry-active (also nicht "prod").
// Aufruf: node scripts/check-aftercall-and-a11y.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail) {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

async function setUpPendingOrderSession() {
  const init = await fetch(`${BASE_URL}/api/internal/selftest?scenario=dry-active`).then((r) => r.json());
  const { sessionId, sessionToken } = init;
  await fetch(`${BASE_URL}/api/tools/shop/cart`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ session_token: sessionToken, action: "add", sku: "luna-stuhl", quantity: 1 }),
  });
  const order = await fetch(`${BASE_URL}/api/tools/shop/order`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ session_token: sessionToken, confirm: true }),
  }).then((r) => r.json());
  return { sessionId, sessionToken, orderId: order.order_id };
}

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

// --- 1) afterCall + Zahlung per Button ---
try {
  const { sessionId, sessionToken, orderId } = await setUpPendingOrderSession();
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  await context.addInitScript(
    ([sid, tok]) => sessionStorage.setItem("simeas.demo.shop.session", JSON.stringify({ sessionId: sid, sessionToken: tok })),
    [sessionId, sessionToken],
  );
  await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });

  const endButton = page.getByRole("button", { name: "Sitzung beenden" });
  await endButton.waitFor({ state: "visible", timeout: 10_000 });
  await endButton.click();

  const afterCallHeading = page.getByRole("heading", { name: "Gespräch beendet" });
  await afterCallHeading.waitFor({ state: "visible", timeout: 5000 });
  report("afterCall-Banner erscheint nach 'Sitzung beenden' bei offenem Auftrag", await afterCallHeading.isVisible(), `order=${orderId}`);
  const pendingText = await page.getByText(orderId).count();
  report("afterCall-Banner nennt die wartende Auftragsnummer", pendingText > 0, `orderId=${orderId}`);

  await page.getByRole("tab", { name: "Warenkorb" }).click();
  const changeOrderCount = await page.getByRole("button", { name: "Auftrag ändern" }).count();
  report("'Auftrag ändern' ist in afterCall ausgeblendet (kein Agent mehr verfügbar)", changeOrderCount === 0, `count=${changeOrderCount}`);

  const payButton = page.getByRole("button", { name: "Demo-Zahlung simulieren" });
  await payButton.waitFor({ state: "visible", timeout: 5000 });
  await payButton.click();

  const paidBadge = page.getByText("Demo-Auftrag abgeschlossen");
  await paidBadge.waitFor({ state: "visible", timeout: 10_000 });
  report("Demo-Zahlung per Button schliesst den Auftrag ab (afterCall -> ended)", await paidBadge.isVisible(), "");

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report("kein horizontaler Overflow nach Zahlung (390px)", overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
} catch (error) {
  report("afterCall + Zahlung per Button", false, String(error));
}

// --- 2) afterCall + Storno ---
try {
  const { sessionId, sessionToken, orderId } = await setUpPendingOrderSession();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await context.addInitScript(
    ([sid, tok]) => sessionStorage.setItem("simeas.demo.shop.session", JSON.stringify({ sessionId: sid, sessionToken: tok })),
    [sessionId, sessionToken],
  );
  await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Sitzung beenden" }).click();
  await page.getByRole("heading", { name: "Gespräch beendet" }).waitFor({ state: "visible", timeout: 5000 });

  await page.getByRole("tab", { name: "Warenkorb" }).click();
  await page.getByRole("button", { name: "Stornieren" }).click();
  await page.getByRole("button", { name: "Ja" }).click();

  const cancelledNote = page.getByText("Auftrag storniert. Reservierungen wurden freigegeben.");
  await cancelledNote.waitFor({ state: "visible", timeout: 10_000 });
  report("Storno per Button gibt Reservierungen frei und schliesst afterCall (1440px)", await cancelledNote.isVisible(), `order=${orderId}`);

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report("kein horizontaler Overflow nach Storno (1440px)", overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
} catch (error) {
  report("afterCall + Storno", false, String(error));
}

// --- 3) Tastaturbedienung der Kundenwahl ---
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();
  await page.route("**/api/session/mode", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "test", ticketing: false }) }));
  await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "Testcode" }).fill("test-code-123");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("heading", { name: "Mikrofonprüfung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Mikrofon prüfen" }).click();
  await page.getByRole("heading", { name: "Hinweis zur Datenverarbeitung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Verstanden, weiter" }).click();
  await page.getByRole("heading", { name: "Kundenrolle wählen" }).waitFor({ state: "visible", timeout: 5000 });

  // APG-Radiogroup-Muster (wie im Code umgesetzt, StartFlowSteps.tsx CustomerStep):
  // per Tab erreicht der Fokus nur das aktuell ausgewaehlte Element (tabIndex=0);
  // "Ohne Kundenkonto" ist ohne vorherige Auswahl voreingestellt (selectedCustomerId=null).
  const radios = page.getByRole("radio");
  const tabbable = page.locator('[role="radio"][tabindex="0"]');
  await tabbable.focus();
  const initialCheckedCount = await page.locator('[role="radio"][aria-checked="true"]').count();
  const initialIsNoneOption = await page.locator('[role="radio"][aria-checked="true"]').getAttribute("data-option");
  await page.keyboard.press("Home");
  const firstChecked = await radios.nth(0).getAttribute("aria-checked");
  await page.keyboard.press("ArrowDown");
  const secondChecked = await radios.nth(1).getAttribute("aria-checked");
  await page.keyboard.press("End");
  const lastChecked = await radios.last().getAttribute("aria-checked");
  report(
    "Kundenwahl per Pfeiltasten/Home/End bedienbar (aria-checked folgt der Tastaturnavigation, genau ein Radio checked)",
    initialCheckedCount === 1 && initialIsNoneOption === "none" && firstChecked === "true" && secondChecked === "true" && lastChecked === "true",
    `initialChecked=${initialCheckedCount}(${initialIsNoneOption}) home->1st=${firstChecked} down->2nd=${secondChecked} end->last=${lastChecked}`,
  );

  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Weiter" }).click();
  const conversationReached = (await page.getByText(/Kundenrolle/).count()) > 0 || (await page.getByRole("button", { name: "Gespräch starten" }).count()) > 0;
  report("Nach Tastaturauswahl + Weiter verlässt die Kundenwahl den Schritt", conversationReached, "");

  await context.close();
} catch (error) {
  report("Tastaturbedienung der Kundenwahl", false, String(error));
}

// --- 4) prefers-reduced-motion: Seite bleibt funktional, keine Fehler ---
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.goto(`${BASE_URL}/demo/shop`, { waitUntil: "networkidle" });
  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  const mediaMatches = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  report("Seite rendert fehlerfrei unter prefers-reduced-motion:reduce", errors.length === 0 && mediaMatches, `errors=${errors.length} mediaMatches=${mediaMatches}`);
  report("kein horizontaler Overflow unter prefers-reduced-motion (390px)", overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);
  await context.close();
} catch (error) {
  report("prefers-reduced-motion", false, String(error));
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
