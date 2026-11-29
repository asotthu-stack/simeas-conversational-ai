// Playwright-Prüfung für Auftrag E8-02 §8 (generischer Rahmen der drei neuen Szenarien):
// Rolle wählen (auch per Tastatur) -> Sitzung startet -> Reiter wechseln -> "Aktuell passiert"
// zeigt ein bestätigtes Ereignis -> Nachgespräch (Ergebnisübersicht). Vollständig gegen ein
// gemocktes Backend (kein echtes ElevenLabs-Gespräch nötig, da `START_SUCCEEDED`
// unabhängig vom tatsächlichen WebRTC-Verbindungsaufbau dispatcht wird - siehe
// `RealScenarioSessionContext.tsx`), inkl. gemocktem SSE-Ereignisstrom (`event: workflow`-Frame).
// Aufruf: node scripts/check-scenario-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail) {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

function jsonRoute(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

const MODE_INFO = {
  mode: "test",
  ticketing: false,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } },
    support: { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } },
  },
};

const ROLES = [
  { id: "role-a", displayName: "Rolle A", summary: "Kurzanliegen A", visibleIds: ["TEST-0001"] },
  { id: "role-b", displayName: "Rolle B", summary: "Kurzanliegen B", visibleIds: [] },
];

const STARTED_SESSION = {
  sessionId: "sess-flow-1",
  sessionToken: "b".repeat(64),
  conversationToken: "conv-flow-1",
  agentId: "agent_support_test",
  budgetSeconds: 900,
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
};

const CONFIRMED_ROLE = { id: "role-a", scenario: "support", displayName: "Rolle A", summary: "Kurzanliegen A", contact: "rolle.a@example.com" };

const WORKFLOW_EVENT = {
  eventId: "evt-flow-1",
  sessionId: STARTED_SESSION.sessionId,
  toolCallId: "tc-flow-1",
  executionId: "ex-flow-1",
  workflowVersion: "v1",
  stepId: "context_read",
  attempt: 0,
  sequence: 1,
  timestamp: new Date().toISOString(),
  status: "succeeded",
  display: {},
};

async function registerMocks(page) {
  // Auftrag E8-02 §8: Playwright prüft `page.route()`-Handler in umgekehrter Registrierreihenfolge
  // (zuletzt registriert = höchste Priorität) - der generische Sitzungs-Snapshot-Catch-all muss
  // deshalb zuerst registriert werden, sonst überschattet er `/api/session/mode`/`/roles` (beide
  // passen auch auf `/\/api\/session\/[^/]+$/`).
  await page.route(/\/api\/session\/[^/]+$/, (route) => jsonRoute(route, { id: STARTED_SESSION.sessionId, scenario: "support", state: "active", remainingSeconds: 800 }));
  await page.route(/\/api\/session\/[^/]+\/end$/, (route) => jsonRoute(route, { id: STARTED_SESSION.sessionId, state: "ended" }));
  await page.route(/\/api\/session\/[^/]+\/events/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: workflow\nid: 1\ndata: ${JSON.stringify(WORKFLOW_EVENT)}\n\n`,
    }),
  );
  await page.route(/\/api\/session\/[^/]+\/role$/, (route) => {
    if (route.request().method() === "POST") return jsonRoute(route, { ok: true, role: CONFIRMED_ROLE });
    return jsonRoute(route, { role: CONFIRMED_ROLE, locked: false });
  });
  await page.route("**/api/session/start", (route) => jsonRoute(route, STARTED_SESSION, 201));
  await page.route("**/api/session/roles*", (route) => jsonRoute(route, { roles: ROLES }));
  await page.route("**/api/session/mode", (route) => jsonRoute(route, MODE_INFO));
  await page.route("**/api/ticket/status", (route) =>
    jsonRoute(route, { state: "active", budgetRemainingSeconds: 500, expiresAt: new Date(Date.now() + 500_000).toISOString() }),
  );
}

// Auftrag E8-13 §2/§3/§4: Bild einer Szenario-Card geladen und mit natürlichen Maßen > 0
// (kein kaputter/leerer `<img>`). `locator` zeigt auf das `<img>` innerhalb der Karte.
async function reportImageLoaded(label, locator) {
  // `loading="lazy"` (Auftrag E8-13 §5) lädt unterhalb des Viewports erst nach dem Scrollen -
  // ohne das bleibt naturalWidth bei schmalen Breiten (Karten stapeln sich) fälschlich 0.
  await locator.scrollIntoViewIfNeeded();
  const handle = await locator.elementHandle();
  if (!handle) {
    report(label, false, "Element nicht gefunden");
    return;
  }
  await locator.page().waitForFunction((img) => img.complete, handle, { timeout: 5000 }).catch(() => {});
  const dims = await handle.evaluate((img) => ({
    complete: img.complete,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
  }));
  report(label, dims.complete && dims.naturalWidth > 0 && dims.naturalHeight > 0, JSON.stringify(dims));
}

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

for (const width of [390, 1440]) {
  // Auftrag E8-13 §3: Szenarioauswahl unter /demo - dieselben vier Scenario-Cards-Bilder wie auf
  // der Startseite, geladen und mit natürlichen Maßen > 0. Eigener, kurzlebiger Kontext mit einem
  // gültigen Ticket in sessionStorage (überspringt E-Mail/Code, Demo.tsx `TICKET_HYDRATED`) - ein
  // `addInitScript` gilt für die gesamte Kontext-Lebensdauer, würde also auch den Testcode-Weg von
  // `/demo/support` unten verfälschen (`RealScenarioSessionContext` liest denselben Ticket-Key).
  {
    const scenarioPickerContext = await browser.newContext({ viewport: { width, height: 900 } });
    const scenarioPickerPage = await scenarioPickerContext.newPage();
    await registerMocks(scenarioPickerPage);
    await scenarioPickerContext.addInitScript(() => {
      sessionStorage.setItem(
        "simeas.demo.ticket",
        JSON.stringify({ ticketToken: "t".repeat(64), expiresAt: new Date(Date.now() + 500_000).toISOString(), budgetRemainingSeconds: 500 }),
      );
    });
    await scenarioPickerPage.goto(`${BASE_URL}/demo`, { waitUntil: "networkidle" });
    await scenarioPickerPage.getByRole("heading", { name: "Szenario wählen" }).waitFor({ state: "visible", timeout: 5000 });
    const scenarioCardImages = scenarioPickerPage.getByRole("group", { name: "Szenario auswählen" }).locator("img");
    const imageCount = await scenarioCardImages.count();
    report(`Szenarioauswahl zeigt 4 Bilder bei ${width}px`, imageCount === 4, `count=${imageCount}`);
    for (let i = 0; i < imageCount; i++) {
      await reportImageLoaded(`Szenario-Card-Bild ${i + 1} geladen bei ${width}px`, scenarioCardImages.nth(i));
    }
    await scenarioPickerContext.close();
  }

  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();
  await registerMocks(page);

  await page.goto(`${BASE_URL}/demo/support`, { waitUntil: "networkidle" });

  await page.getByRole("textbox", { name: "Testcode" }).fill("test-code-123");
  await page.getByRole("button", { name: "Weiter" }).click();

  await page.getByRole("heading", { name: "Mikrofonprüfung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Mikrofon prüfen" }).click();

  await page.getByRole("heading", { name: "Hinweis zur Datenverarbeitung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Verstanden, weiter" }).click();

  // Rollenwahl per Tastatur (Auftrag E8-02 §8): erste Karte fokussieren, mit ArrowDown zur
  // zweiten wechseln, dann zurück zur ersten und per Enter/Klick bestätigen.
  const roleHeading = page.getByRole("heading", { name: "Rolle wählen" });
  await roleHeading.waitFor({ state: "visible", timeout: 5000 });
  const roleGroup = page.getByRole("radiogroup", { name: "Rolle auswählen" });
  const radios = roleGroup.getByRole("radio");
  report(`Rollenwahl zeigt beide Rollen bei ${width}px`, (await radios.count()) === 2, `radios=${await radios.count()}`);

  // Erst per Klick auswählen (setzt echten Browser-Fokus und tabIndex=0 auf die gewählte Karte,
  // wie im echten Bedienfluss), danach ist die Karte per Pfeiltaste bedienbar.
  await radios.first().click();
  report(`Klick wählt die erste Rolle bei ${width}px`, (await radios.first().getAttribute("aria-checked")) === "true", "");
  await page.keyboard.press("ArrowDown");
  report(`Pfeiltaste wechselt die Auswahl bei ${width}px`, (await radios.nth(1).getAttribute("aria-checked")) === "true", "");
  await page.keyboard.press("ArrowUp");
  report(`Pfeiltaste zurück zur ersten Rolle bei ${width}px`, (await radios.first().getAttribute("aria-checked")) === "true", "");

  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("heading", { name: "Bereit zum Start" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Gespräch starten" }).click();

  // Sitzung startet (Auftrag E8-02 §8): der Wechsel nach "active" hängt nur am Backend
  // (`START_SUCCEEDED`), nicht am tatsächlichen WebRTC-Verbindungsaufbau.
  const tablist = page.getByRole("tablist", { name: "Ansicht wählen" });
  await tablist.waitFor({ state: "visible", timeout: 10_000 });
  report(`Rollenkarte zeigt die gewählte Rolle bei ${width}px`, (await page.getByText("Ihre Rolle: Rolle A").count()) > 0, "");

  // Reiter wechseln (mobil: umschaltbar; am Desktop zusätzlich per Klick erreichbar). Seit
  // Auftrag E8-04 zeigen beide Reiter echte Ansichten statt Platzhaltertext - ohne gemocktes
  // `GET .../support/state` (hier bewusst nicht Teil dieses generischen Rahmen-Checks, siehe
  // `check-support-flow.mjs` für den vollen, datengetriebenen Durchlauf) bleibt der Kundenkontext
  // leer, aber die Ansichten selbst rendern.
  await page.getByRole("tab", { name: "Termine" }).click();
  report(`Reiter 'Termine' erreichbar bei ${width}px`, (await page.getByText("Angebotene Termine").count()) > 0, "");
  await page.getByRole("tab", { name: "Vorgänge" }).click();
  report(`Reiter 'Vorgänge' erreichbar bei ${width}px`, (await page.getByText("Noch kein Kundenkontext geladen.").count()) > 0, "");

  // "Aktuell passiert" (Briefing §4.4): zeigt das gemockte bestätigte Ereignis, unabhängig vom Reiter.
  await page.getByText("Angefordert").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  const statusText = await page.locator("p[aria-live='polite']").allTextContents();
  const hasConfirmedStatus = statusText.some((text) => text.includes("Erfolgreich"));
  report(`'Aktuell passiert' zeigt das bestätigte Ereignis bei ${width}px`, hasConfirmedStatus, statusText.join(" | "));

  // Nachgespräch: "Gespräch beenden" (zweistufige Bestätigung) -> Ergebnisübersicht.
  await page.getByRole("button", { name: "Gespräch beenden" }).click();
  await page.getByRole("button", { name: "Ja" }).click();
  const resultHeading = page.getByRole("heading", { name: "Ergebnisübersicht" });
  await resultHeading.waitFor({ state: "visible", timeout: 5000 });
  report(`Nachgespräch zeigt die Ergebnisübersicht bei ${width}px`, await resultHeading.isVisible(), "");

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow bei ${width}px (voller Rahmen-Durchlauf)`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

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
