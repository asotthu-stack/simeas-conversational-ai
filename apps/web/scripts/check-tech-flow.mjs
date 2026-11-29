// Playwright-Prüfung für Auftrag E8-06 §5 (Technik-Oberfläche "System"/"Diagnose"): Rolle Mira
// (Standortwechsel-Besucheraktion, Verbindungsfarbe grau->gelb->grün) und Rolle Eva (Ticket ohne
// Rückruf -> Rückruf vereinbart). Vollständig gegen ein gemocktes Backend, wie
// `check-support-flow.mjs`/`check-scenario-flow.mjs` (Auftrag E8-02 §8).
//
// Die Zustandsübergänge kommen ausschließlich aus `GET .../techsupport/state` (SSE-ausgelöster
// Refresh, `TECH_DATA_REFRESH_STEP_IDS`) - anders als beim Service ist das hier vollständig
// mockbar, weil weder die Diagnose- noch die Standortwechsel-Anzeige von einer ElevenLabs-
// Werkzeugantwort abhängen (die ephemeren Werkzeugkarten aus `onTechToolResponse` bleiben, wie bei
// `support`, allein durch Vitest belegt). Ein `retry: 100`-Feld im SSE-Strom verkürzt den
// Browser-eigenen Reconnect-Abstand, damit die zweite Ereigniswelle (`tech_verification`/
// `tech_callback_book`) den Test nicht mit dem Standard-Reconnect von 3s ausbremst.
//
// Aufruf: node scripts/check-tech-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail = "") {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

function jsonRoute(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function sseBody(events) {
  const parts = ["retry: 100\n"];
  events.forEach((event, index) => parts.push(`event: workflow\nid: ${index + 1}\ndata: ${JSON.stringify(event)}\n\n`));
  return parts.join("");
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
    techsupport: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
};

function hubDevice(deviceId) {
  return { deviceId, kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 };
}

function workflowEvent(sessionId, stepId, display = {}) {
  return { eventId: `evt-${sessionId}-${stepId}`, sessionId, toolCallId: `tc-${stepId}`, executionId: `ex-${stepId}`, workflowVersion: "v1", stepId, attempt: 0, sequence: 1, timestamp: new Date().toISOString(), status: "succeeded", display };
}

async function registerCommonMocks(page, { session, role, roles }) {
  await page.routeWebSocket(/livekit\.rtc\.elevenlabs\.io/, () => {});
  await page.route(/\/api\/session\/[^/]+$/, (route) => jsonRoute(route, { id: session.sessionId, scenario: "techsupport", state: "active", remainingSeconds: 800 }));
  await page.route(/\/api\/session\/[^/]+\/end$/, (route) => jsonRoute(route, { id: session.sessionId, state: "ended" }));
  await page.route(/\/api\/session\/[^/]+\/role$/, (route) => {
    if (route.request().method() === "POST") return jsonRoute(route, { ok: true, role });
    return jsonRoute(route, { role, locked: false });
  });
  await page.route("**/api/session/start", (route) => jsonRoute(route, session, 201));
  await page.route("**/api/session/roles*", (route) => jsonRoute(route, { roles }));
  await page.route("**/api/session/mode", (route) => jsonRoute(route, MODE_INFO));
}

async function driveToActiveSession(page, roleName) {
  await page.getByRole("textbox", { name: "Testcode" }).fill("test-code-123");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("heading", { name: "Mikrofonprüfung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Mikrofon prüfen" }).click();
  await page.getByRole("heading", { name: "Hinweis zur Datenverarbeitung" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Verstanden, weiter" }).click();

  const roleGroup = page.getByRole("radiogroup", { name: "Rolle auswählen" });
  await roleGroup.waitFor({ state: "visible", timeout: 5000 });
  await roleGroup.getByRole("radio").first().click();
  report(`Rolle ${roleName} sichtbar`, (await page.getByText(roleName).count()) > 0);

  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("heading", { name: "Bereit zum Start" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByRole("button", { name: "Gespräch starten" }).click();

  const tablist = page.getByRole("tablist", { name: "Ansicht wählen" });
  await tablist.waitFor({ state: "visible", timeout: 10_000 });
}

async function endCallAndCheckResult(page, checks) {
  await page.getByRole("button", { name: "Gespräch beenden" }).click();
  await page.getByRole("button", { name: "Ja" }).click();
  const resultHeading = page.getByRole("heading", { name: "Ergebnisübersicht" });
  await resultHeading.waitFor({ state: "visible", timeout: 5000 });
  report("Nachgespräch zeigt die Ergebnisübersicht", await resultHeading.isVisible());
  for (const check of checks) {
    report(check.label, (await page.getByText(check.pattern).count()) > 0);
  }
}

async function runMiraFlow(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  const session = { sessionId: "sess-tech-mira", sessionToken: "d".repeat(64), conversationToken: "conv-tech-mira", agentId: "agent_tech_test", budgetSeconds: 900, expiresAt: new Date(Date.now() + 900_000).toISOString() };
  const role = { id: "TS-C201", scenario: "techsupport", displayName: "Mira König", summary: "WLAN im Arbeitszimmer ist langsam", contact: "mira.koenig@example.com" };
  const roles = [{ id: "TS-C201", displayName: "Mira König", summary: "WLAN im Arbeitszimmer ist langsam", visibleIds: ["TS-C201", "TS-K5011", "H1-5011", "N1-5012"] }];

  const STATE_BEFORE = {
    role: { id: "TS-C201", displayName: "Mira König", summary: "WLAN im Arbeitszimmer ist langsam", contractRef: "TS-K5011" },
    devices: [hubDevice("H1-5011"), { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 18, location: "Arbeitszimmer", version: 1 }],
    diagnostics: [],
    diagnosisState: "unexamined",
    actions: [],
    tickets: [],
    outbox: [],
    t0Date: "2026-09-26",
  };
  const STATE_DIAGNOSED = { ...STATE_BEFORE, diagnostics: [{ diagnosticId: "TS-D1", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }], diagnosisState: "diagnosed" };
  const STATE_VERIFIED = {
    ...STATE_DIAGNOSED,
    devices: [hubDevice("H1-5011"), { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 72, location: "Wohnzimmer, näher am Hub", version: 3 }],
    diagnostics: [{ diagnosticId: "TS-D2", deviceId: "N1-5012", testType: "speed", code: null, values: { mbit_s: 72 }, simulated: true, createdAt: "2026-09-26T09:10:00.000Z" }, ...STATE_DIAGNOSED.diagnostics],
    diagnosisState: "verified",
  };

  const diagnosticsEvent = workflowEvent(session.sessionId, "tech_diagnostics", { schritt: "Diagnose", befund: "SIM-W01" });
  const verificationEvent = workflowEvent(session.sessionId, "tech_verification", { schritt: "Nachprüfung", befund: "kein Problem" });

  let sseStage = 1; // 1 = nur Diagnose gemeldet, 2 = zusätzlich Nachprüfung nach der Standortwechsel-Aktion
  let stateCalls = 0;
  const relocateCalls = [];

  await registerCommonMocks(page, { session, role, roles });
  await page.route(/\/api\/session\/[^/]+\/events/, (route) => {
    const events = sseStage === 1 ? [diagnosticsEvent] : [diagnosticsEvent, verificationEvent];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody(events) });
  });
  await page.route(/\/api\/session\/[^/]+\/techsupport\/state$/, (route) => {
    stateCalls += 1;
    const body = stateCalls === 1 ? STATE_BEFORE : sseStage === 1 ? STATE_DIAGNOSED : STATE_VERIFIED;
    return jsonRoute(route, body);
  });
  await page.route(/\/api\/session\/[^/]+\/techsupport\/relocate-node$/, (route) => {
    relocateCalls.push({ method: route.request().method(), authorization: route.request().headers().authorization });
    sseStage = 2;
    return jsonRoute(route, { ok: true, device: { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 72, location: "Wohnzimmer, näher am Hub", version: 3 } });
  });

  await page.goto(`${BASE_URL}/demo/techsupport`, { waitUntil: "networkidle" });
  await driveToActiveSession(page, "Mira König");

  report(`"System" ist der voreingestellte Reiter bei ${width}px`, (await page.getByRole("tab", { name: "System", selected: true }).count()) > 0);
  await page.getByText(/Hub H1 · H1-5011/).first().waitFor({ state: "visible", timeout: 5000 });
  await page.getByText(/Knoten N1 · N1-5012/).first().waitFor({ state: "visible", timeout: 5000 });

  // Nach dem SSE-Ereignis `tech_diagnostics` lädt der Rahmen `techsupport/state` neu - gelbe Verbindung.
  await page.getByText("Befund liegt vor / Aktion läuft").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`gelbe Verbindung nach tech_diagnostics-Ereignis bei ${width}px`, true);

  await page.getByRole("tab", { name: "Diagnose" }).click();
  await page.getByText(/schwaches Signal/).first().waitFor({ state: "visible", timeout: 5000 });
  report(`Befund SIM-W01 ("schwaches Signal") mit "Simulation" sichtbar bei ${width}px`, (await page.getByText("Simulation").count()) > 0);

  await page.getByRole("tab", { name: "System" }).click();
  const relocateButton = page.getByRole("button", { name: "Standort im Simulator ändern" });
  await relocateButton.waitFor({ state: "visible", timeout: 5000 });
  report(`Standortwechsel-Schaltfläche aktiv nach Diagnose SIM-W01 bei ${width}px`, await relocateButton.isEnabled());

  await relocateButton.click();
  await page.getByText("Standort geändert – sagen Sie Alex Bescheid, damit er nachmisst.").first().waitFor({ state: "visible", timeout: 5000 });
  report(`relocate-node im Mock aufgerufen (Bearer-Token geprüft) bei ${width}px`, relocateCalls.length >= 1 && relocateCalls[0].authorization === `Bearer ${session.sessionToken}`, JSON.stringify(relocateCalls[0] ?? null));
  report(`Hinweiskarte nach erfolgreichem Standortwechsel bei ${width}px`, true);

  // Nach dem SSE-Ereignis `tech_verification` lädt der Rahmen erneut - grüne Verbindung, verified.
  await page.getByText("geprüft, unauffällig").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`grüne Verbindung nach tech_verification-Ereignis bei ${width}px`, true);

  await endCallAndCheckResult(page, [{ label: `Ergebnisübersicht zeigt "gesichert" mit 18 → 72 Mbit/s bei ${width}px`, pattern: /18 → 72 Mbit\/s, Simulation/ }]);

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow bei ${width}px`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
}

async function runEvaFlow(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  const session = { sessionId: "sess-tech-eva", sessionToken: "e".repeat(64), conversationToken: "conv-tech-eva", agentId: "agent_tech_test", budgetSeconds: 900, expiresAt: new Date(Date.now() + 900_000).toISOString() };
  const role = { id: "TS-C203", scenario: "techsupport", displayName: "Eva Hartmann", summary: "Problem an den Support übergeben", contact: "eva.hartmann@example.com" };
  const roles = [{ id: "TS-C203", displayName: "Eva Hartmann", summary: "Problem an den Support übergeben", visibleIds: ["TS-C203", "TS-K5031", "H1-5031"] }];

  const STATE_OPEN_TICKET = {
    role: { id: "TS-C203", displayName: "Eva Hartmann", summary: "Problem an den Support übergeben", contractRef: "TS-K5031" },
    devices: [hubDevice("H1-5031")],
    diagnostics: [{ diagnosticId: "TS-D3", deviceId: "H1-5031", testType: "connection", code: "SIM-U03", values: { lokal: "erreichbar", extern: "ausgefallen" }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }],
    diagnosisState: "escalated",
    actions: [],
    tickets: [{ ticketId: "TS-T1", summary: "Bekannte Anschlussstörung, kein Neustart möglich.", diagnosticIds: ["TS-D3"], stepsTaken: ["Diagnose (connection)"], contactPreference: "phone", priority: "high", status: "open", version: 1, callback: null }],
    outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "TS-T1: Supportticket angelegt (Priorität hoch)." }],
    t0Date: "2026-09-26",
  };
  const STATE_CALLBACK_BOOKED = {
    ...STATE_OPEN_TICKET,
    tickets: [{ ...STATE_OPEN_TICKET.tickets[0], status: "callback_scheduled", version: 2, callback: { id: "appt-eva-1", start: "2026-09-30T08:00:00.000Z", end: "2026-09-30T08:30:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 } }],
    outbox: [...STATE_OPEN_TICKET.outbox, { label: "Demo-Bestätigung – nicht versendet", detail: "TS-T1: Rückruf bestätigt, Mittwoch 30.09.2026." }],
  };

  const callbackBookEvent = workflowEvent(session.sessionId, "tech_callback_book", { schritt: "Rückruf gebucht" });
  let stateCalls = 0;

  await registerCommonMocks(page, { session, role, roles });
  await page.route(/\/api\/session\/[^/]+\/events/, (route) => route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody([callbackBookEvent]) }));
  await page.route(/\/api\/session\/[^/]+\/techsupport\/state$/, (route) => {
    stateCalls += 1;
    return jsonRoute(route, stateCalls === 1 ? STATE_OPEN_TICKET : STATE_CALLBACK_BOOKED);
  });

  await page.goto(`${BASE_URL}/demo/techsupport`, { waitUntil: "networkidle" });
  await driveToActiveSession(page, "Eva Hartmann");

  const redConnectionOk = await page
    .getByText("gestört / eskaliert")
    .first()
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  report(`rote Verbindung bei Eva (SIM-U03/eskaliert) bei ${width}px`, redConnectionOk);

  await page.getByRole("tab", { name: "Diagnose" }).click();
  await page.getByText("Ticket TS-T1", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
  report(`Ticketkarte zeigt "offen" vor dem Rückruf bei ${width}px`, (await page.getByText("Rückruf vereinbart").count()) === 0);

  // Nach dem SSE-Ereignis `tech_callback_book` lädt der Rahmen erneut - Rückruf vereinbart, mit Wochentag.
  await page.getByText("Rückruf vereinbart").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`"Rückruf vereinbart" mit Wochentag nach tech_callback_book-Ereignis bei ${width}px`, (await page.getByText(/Mittwoch/).count()) > 0);

  await endCallAndCheckResult(page, [{ label: `Ergebnisübersicht zeigt den vereinbarten Rückruf bei ${width}px`, pattern: /TS-T1.*Mittwoch/ }]);

  await context.close();
}

async function runKeyboardAndAfterCallCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/techsupport?state=active&role=mira`, { waitUntil: "networkidle" });

  const systemTab = page.getByRole("tab", { name: "System" });
  await systemTab.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("tab", { name: "Diagnose", selected: true }).waitFor({ state: "visible", timeout: 5000 });
  report("Pfeiltaste wechselt vom Reiter 'System' zu 'Diagnose' (Dev-Zustand)", (await page.getByRole("tab", { name: "Diagnose", selected: true }).count()) > 0);
  await context.close();
}

async function runAfterCallDisabledCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/techsupport?state=afterCall&role=mira`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "System" }).click();
  const relocateButton = page.getByRole("button", { name: "Standort im Simulator ändern" });
  await relocateButton.waitFor({ state: "visible", timeout: 5000 });
  report("Standortwechsel-Schaltfläche im Nachgespräch dauerhaft deaktiviert (Dev-Zustand)", await relocateButton.isDisabled());
  await context.close();
}

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

for (const width of [390, 1440]) {
  await runMiraFlow(browser, width);
  await runEvaFlow(browser, width);
}

await runKeyboardAndAfterCallCheck(browser);
await runAfterCallDisabledCheck(browser);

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
