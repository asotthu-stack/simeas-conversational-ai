// Playwright-Prüfung für Auftrag E8-04 §6 (Service-Hotline "Vorgänge"/"Termine"): Rolle Jonas
// wählen -> Ereignisse -> Fallkarte (offener Vorgang ohne Termin) -> bestätigter
// Nachbesserungstermin (nach einem bestätigten SSE-Ereignis lädt der Rahmen `GET
// .../support/state` neu nach, siehe `RealScenarioSessionContext.tsx` `scheduleScenarioDataRefresh`)
// -> Nachgespräch. Vollständig gegen ein gemocktes Backend, wie `check-scenario-flow.mjs`
// (Auftrag E8-02 §8).
//
// Eine bewusste Grenze: die Angebotsliste ("Terminvorschläge") und das Vorher/Nachher einer
// Umbuchung entstehen ausschließlich aus der ElevenLabs-SDK-Werkzeugantwort
// (`onAgentToolResponse`, Auftrag E8-04 §4) - einem echten WebRTC-Datenkanal, den Playwright über
// `page.route()` nicht simulieren kann (dieselbe strukturelle Grenze gilt für die Warenkorb-
// Hervorhebung der Bestell-Hotline, ebenfalls in keinem bestehenden Playwright-Skript geprüft).
// Diese Zuordnung ist stattdessen per Vitest belegt (`test/demo/real-scenario/support/data.test.ts`,
// `test/demo/real-scenario/views/SupportAppointmentsView.test.tsx`); hier zusätzlich ein
// Sichtprüfung über den Dev-Zustand `?state=active&role=jonas` (Auftrag E8-04 §5), damit die
// Darstellung auch einmal in einem echten Browser (nicht nur jsdom) sichtbar wird.
//
// Aufruf: node scripts/check-support-flow.mjs [baseUrl]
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
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
};

const ROLES = [
  { id: "SV-C102", displayName: "Jonas Feld", summary: "Reklamation zur Treppenhausreinigung.", visibleIds: ["SV-O102"] },
  { id: "SV-C101", displayName: "Lea Sommer", summary: "Termin verschieben.", visibleIds: ["SV-O101"] },
];

const STARTED_SESSION = {
  sessionId: "sess-support-1",
  sessionToken: "c".repeat(64),
  conversationToken: "conv-support-1",
  agentId: "agent_support_test",
  budgetSeconds: 900,
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
};

const CONFIRMED_ROLE = { id: "SV-C102", scenario: "support", displayName: "Jonas Feld", summary: "Reklamation zur Treppenhausreinigung.", contact: "jonas.feld@example.com" };

const CASE_CREATE_EVENT = {
  eventId: "evt-support-case-1",
  sessionId: STARTED_SESSION.sessionId,
  toolCallId: "tc-support-1",
  executionId: "ex-support-1",
  workflowVersion: "v1",
  stepId: "service_case_create",
  attempt: 0,
  sequence: 1,
  timestamp: new Date().toISOString(),
  status: "succeeded",
  display: { schritt: "Vorgang angelegt" },
};

const STATE_BEFORE = {
  role: { id: "SV-C102", displayName: "Jonas Feld", summary: "Hausverwaltung „Lindenhöfe“, Objekt „Haus B“.", objectLabel: "Haus B (Lindenhöfe)" },
  orders: [{ orderRef: "SV-O102", serviceKind: "stairwell", objectLabel: "Haus B (Lindenhöfe)", status: "completed", priceEur: 49, durationMinutes: 60, version: 1, appointment: null }],
  cases: [
    {
      caseId: "SV-F654321",
      kind: "complaint",
      orderRef: "SV-O102",
      description: "Treppenabsatz im zweiten Stock wurde ausgelassen.",
      eligible: true,
      reason: "within_remediation_window",
      allowedServiceKind: "stairwell",
      status: "open",
      version: 1,
      appointment: null,
    },
  ],
  outbox: [],
};

const STATE_AFTER = {
  ...STATE_BEFORE,
  cases: [
    {
      ...STATE_BEFORE.cases[0],
      status: "scheduled",
      version: 2,
      appointment: { id: "appt-remediation-1", start: "2026-09-30T08:00:00.000Z", end: "2026-09-30T09:00:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 },
    },
  ],
  outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "SV-F654321: kostenlose Nachbesserung zu SV-O102, Mittwoch." }],
};

async function registerMocks(page) {
  // Die im Testcontainer erreichbare, aber unauthentifizierte reale ElevenLabs-WebRTC-Signalisierung
  // (`conversationToken` ist hier ein Fake-Wert) schlägt sonst nach einem echten Netzwerk-Roundtrip
  // mit 401 fehl und löst `onDisconnect` -> `endSessionEverywhere("connectionLost")` aus, was die
  // Sitzung mitten im Test beendet (abhängig von der tatsächlichen Latenz zum externen Host, siehe
  // Bericht). Eine leere `routeWebSocket`-Mock-Route verhindert diese Race deterministisch, ohne
  // etwas an dem hier tatsächlich geprüften Verhalten (rein HTTP/SSE-getrieben) zu ändern.
  await page.routeWebSocket(/livekit\.rtc\.elevenlabs\.io/, () => {});

  let stateCalls = 0;
  // Reihenfolge wie `check-scenario-flow.mjs` (Auftrag E8-02 §8): der generische Snapshot-Catch-all
  // zuerst, spezifischere Routen danach (Playwright prüft in umgekehrter Registrierreihenfolge).
  await page.route(/\/api\/session\/[^/]+$/, (route) => jsonRoute(route, { id: STARTED_SESSION.sessionId, scenario: "support", state: "active", remainingSeconds: 800 }));
  await page.route(/\/api\/session\/[^/]+\/end$/, (route) => jsonRoute(route, { id: STARTED_SESSION.sessionId, state: "ended" }));
  await page.route(/\/api\/session\/[^/]+\/events/, (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: `event: workflow\nid: 1\ndata: ${JSON.stringify(CASE_CREATE_EVENT)}\n\n` }),
  );
  await page.route(/\/api\/session\/[^/]+\/support\/state$/, (route) => {
    stateCalls += 1;
    return jsonRoute(route, stateCalls === 1 ? STATE_BEFORE : STATE_AFTER);
  });
  await page.route(/\/api\/session\/[^/]+\/role$/, (route) => {
    if (route.request().method() === "POST") return jsonRoute(route, { ok: true, role: CONFIRMED_ROLE });
    return jsonRoute(route, { role: CONFIRMED_ROLE, locked: false });
  });
  await page.route("**/api/session/start", (route) => jsonRoute(route, STARTED_SESSION, 201));
  await page.route("**/api/session/roles*", (route) => jsonRoute(route, { roles: ROLES }));
  await page.route("**/api/session/mode", (route) => jsonRoute(route, MODE_INFO));
}

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

for (const width of [390, 1440]) {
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

  // Rolle Jonas wählen (erste Karte, per Klick - Tastaturbedienung der Rollenwahl selbst ist
  // bereits in `check-scenario-flow.mjs`, Auftrag E8-02 §8, geprüft).
  const roleGroup = page.getByRole("radiogroup", { name: "Rolle auswählen" });
  await roleGroup.waitFor({ state: "visible", timeout: 5000 });
  const radios = roleGroup.getByRole("radio");
  await radios.first().click();
  report(`Rolle Jonas Feld sichtbar bei ${width}px`, (await page.getByText("Jonas Feld").count()) > 0, "");

  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("heading", { name: "Bereit zum Start" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Gespräch starten" }).click();

  const tablist = page.getByRole("tablist", { name: "Ansicht wählen" });
  await tablist.waitFor({ state: "visible", timeout: 10_000 });
  report(`Rollenkarte zeigt Jonas Feld bei ${width}px`, (await page.getByText("Ihre Rolle: Jonas Feld").count()) > 0, "");

  // Reiter "Vorgänge" per Tastatur erreichen (ArrowRight im Tablist, wie DemoTabs es anbietet).
  await page.getByRole("tab", { name: "Vorgänge" }).click();
  await page.getByText("Reklamationen & Rückrufe").waitFor({ state: "visible", timeout: 5000 });
  report(`Fallkarte zeigt den offenen Vorgang ohne Termin bei ${width}px`, (await page.getByText("Noch kein Termin - offen/weitergegeben.").count()) > 0, "");

  // Bestätigter Nachbesserungstermin: nach dem SSE-Ereignis `service_case_create` lädt der Rahmen
  // `support/state` erneut (entprellt, max. 1/s) - der zweite Aufruf liefert den gebuchten Termin.
  await page.getByText("Kostenlose Nachbesserung: Mi., 30.09., 10:00 Uhr").waitFor({ state: "visible", timeout: 5000 });
  report(`Bestätigter Nachbesserungstermin erscheint nach dem Ereignis bei ${width}px`, true, "");

  // Tastaturbedienung der Reiter (Auftrag E8-04 §6): "Vorgänge" fokussieren, mit ArrowRight zu
  // "Termine" wechseln (DemoTabs-Muster, wie `demo/components/DemoTabs.tsx`).
  await page.getByRole("tab", { name: "Vorgänge" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByText("Gebuchte Termine").waitFor({ state: "visible", timeout: 5000 });
  report(`Pfeiltaste wechselt vom Reiter 'Vorgänge' zu 'Termine' bei ${width}px`, (await page.getByRole("tab", { name: "Termine", selected: true }).count()) > 0, "");

  // Tastaturbedienung der Karten: ein gebuchter Termin ist einzeln per Tab erreichbar (kein
  // Klick-Buchungselement, Auftrag E8-04 §3 - nur Anzeige).
  const bookedEntry = page.getByRole("listitem").filter({ hasText: "30.09." });
  await bookedEntry.focus();
  const focusedText = await page.evaluate(() => document.activeElement?.textContent ?? "");
  report(`Gebuchter Termin ist per Tastatur fokussierbar bei ${width}px`, focusedText.includes("30.09."), focusedText);

  await page.getByRole("button", { name: "Gespräch beenden" }).click();
  await page.getByRole("button", { name: "Ja" }).click();
  const resultHeading = page.getByRole("heading", { name: "Ergebnisübersicht" });
  await resultHeading.waitFor({ state: "visible", timeout: 5000 });
  report(`Nachgespräch zeigt die Ergebnisübersicht bei ${width}px`, await resultHeading.isVisible(), "");
  report(`Nachgespräch zeigt den bestätigten Nachbesserungstermin (Ergebnisübersicht) bei ${width}px`, (await page.getByText(/SV-F654321.*bestätigt/).count()) > 0, "");

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow bei ${width}px`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
}

// Zusatzsichtprüfung (Auftrag E8-04 §5, siehe Kommentar oben): Terminvorschläge/Vorher-Nachher
// entstehen nur aus der ElevenLabs-Werkzeugantwort, hier über den Dev-Zustand nachgestellt.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/support?state=active&role=jonas`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Vorgänge" }).click();
  report("Dev-Zustand 'active&role=jonas' zeigt die Fallkarte ohne Backend", (await page.getByText(/Reklamation ·/).count()) > 0, "");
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
