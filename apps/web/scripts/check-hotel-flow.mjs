// Playwright-Prüfung für Auftrag E8-08 §5 (Hotel-Oberfläche "Zimmer"/"Aufenthalt"): Rolle Anna
// (neues Angebot -> Reservierung -> Gästewunsch), Rolle Kovács (bestehende Buchung -> Umbuchung,
// Version 2) und Rolle Michael (eingecheckt, Late-Checkout-Anfrage). Vollständig gegen ein
// gemocktes Backend, wie `check-tech-flow.mjs`/`check-support-flow.mjs` (Auftrag E8-02 §8).
//
// Wie bei Technik/Service hängt in diesem gemockten Aufbau kein sichtbarer Zustand von einer
// echten ElevenLabs-Werkzeugantwort ab (`page.routeWebSocket` liefert keine SDK-Nachrichten, also
// feuert `onAgentToolResponse`/`onHotelToolResponse` hier nie) - alle Übergänge kommen aus
// `GET .../hotel/state` (SSE-ausgelöster Refresh, `HOTEL_DATA_REFRESH_STEP_IDS`). Die
// Zimmerkarten-Verfügbarkeit (`hotel_find_availability`), die Positionsliste eines Angebots
// (`hotel_quote_stay`) und Ablehnungsnachrichten (`hotel_commit_booking`/`hotel_cancel_booking`)
// entstehen ausschließlich aus der Werkzeugantwort selbst und sind deshalb hier grundsätzlich nicht
// nachstellbar - dieselbe Lücke wie die Quellenkarte/angebotenen Slots bei Service/Technik, siehe
// `apps/web/test/demo/real-scenario/hotel/data.test.ts` und `views/HotelRoomsView.test.tsx` für die
// Vitest-Abdeckung dieser Fälle. Ein `retry: 100`-Feld im SSE-Strom verkürzt den Browser-eigenen
// Reconnect-Abstand.
//
// Aufruf: node scripts/check-hotel-flow.mjs [baseUrl]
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
    hotel: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  },
};

const T0 = "2026-09-26";
const WEEKDAY_FORMATTER = new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "UTC" });
const CATEGORY_TOTALS = { single: 12, comfort_double: 18, superior_double: 12, family: 6 };

function dateAt(offset) {
  return new Date(new Date(`${T0}T00:00:00Z`).getTime() + offset * 86_400_000).toISOString().slice(0, 10);
}
function weekdayAt(offset) {
  return WEEKDAY_FORMATTER.format(new Date(`${dateAt(offset)}T00:00:00Z`));
}
function civilDate(date) {
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year}`;
}
const DAY_MONTH_FORMATTER = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", timeZone: "UTC" });
function dayMonthAt(offset) {
  return DAY_MONTH_FORMATTER.format(new Date(`${dateAt(offset)}T12:00:00Z`));
}
function buildOccupancy(categoryDeductions = {}, parkingDeductions = []) {
  const nights = [];
  for (let i = 0; i < 22; i += 1) {
    const date = dateAt(i);
    const categories = {};
    for (const category of Object.keys(CATEGORY_TOTALS)) {
      const total = CATEGORY_TOTALS[category];
      const deducted = (categoryDeductions[category] ?? []).includes(date) ? 1 : 0;
      categories[category] = { free: total - deducted, total };
    }
    const parkingTotal = 12;
    const parkingDeducted = parkingDeductions.includes(date) ? 1 : 0;
    nights.push({ date, weekdayLabel: weekdayAt(i), categories, parking: { free: parkingTotal - parkingDeducted, total: parkingTotal } });
  }
  return nights;
}

function workflowEvent(sessionId, stepId, display = {}) {
  return { eventId: `evt-${sessionId}-${stepId}`, sessionId, toolCallId: `tc-${stepId}`, executionId: `ex-${stepId}`, workflowVersion: "v1", stepId, attempt: 0, sequence: 1, timestamp: new Date().toISOString(), status: "succeeded", display };
}

async function registerCommonMocks(page, { session, role, roles }) {
  await page.routeWebSocket(/livekit\.rtc\.elevenlabs\.io/, () => {});
  await page.route(/\/api\/session\/[^/]+$/, (route) => jsonRoute(route, { id: session.sessionId, scenario: "hotel", state: "active", remainingSeconds: 800 }));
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

async function runAnnaFlow(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  const session = { sessionId: "sess-hotel-anna", sessionToken: "a".repeat(64), conversationToken: "conv-hotel-anna", agentId: "agent_hotel_test", budgetSeconds: 900, expiresAt: new Date(Date.now() + 900_000).toISOString() };
  const role = { id: "HT-G301", scenario: "hotel", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer für zwei Personen", contact: "anna.seidel@example.com" };
  const roles = [{ id: "HT-G301", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer für zwei Personen", visibleIds: ["HT-G301"] }];

  const arrival = dateAt(7);
  const departure = dateAt(9);
  const roleView = { id: "HT-G301", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer für zwei Personen" };

  const STATE_BEFORE = { role: roleView, bookings: [], activeQuote: null, guestRequests: [], occupancy: buildOccupancy(), outbox: [], t0Date: T0 };
  const STATE_QUOTE = { ...STATE_BEFORE, activeQuote: { quoteId: "HT-Q1", category: "comfort_double", arrivalDate: arrival, departureDate: departure, totalEur: 326, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), bookingId: null, parking: true } };
  const booking = {
    bookingId: "HT-B9DLM73",
    status: "confirmed",
    version: 1,
    category: "comfort_double",
    arrivalDate: arrival,
    departureDate: departure,
    weekdayLabelArrival: weekdayAt(7),
    weekdayLabelDeparture: weekdayAt(9),
    nights: 2,
    adults: 2,
    childrenAges: [],
    breakfast: true,
    parking: true,
    positions: [
      { label: "Komfort-Doppelzimmer, 2 Nacht/Nächte × 119 €", totalEur: 238 },
      { label: "Frühstück, 2 Nacht/Nächte × 32 €", totalEur: 64 },
      { label: "Parkplatz, 2 Nacht/Nächte × 12 €", totalEur: 24 },
    ],
    totalEur: 326,
    arrivalNote: null,
  };
  const STATE_COMMITTED = { role: roleView, bookings: [booking], activeQuote: null, guestRequests: [], occupancy: buildOccupancy({ comfort_double: [arrival, dateAt(8)] }, [arrival, dateAt(8)]), outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "HT-B9DLM73: Demo-Reservierung bestätigt (326 €)." }], t0Date: T0 };
  const STATE_REQUESTED = {
    ...STATE_COMMITTED,
    bookings: [{ ...booking, arrivalNote: "Ankunft voraussichtlich gegen 23 Uhr" }],
    guestRequests: [{ requestId: "HT-RF1", bookingId: "HT-B9DLM73", type: "late_arrival", status: "noted", description: "Ankunft voraussichtlich gegen 23 Uhr", createdAt: new Date().toISOString() }],
    outbox: [...STATE_COMMITTED.outbox, { label: "Demo-Bestätigung – nicht versendet", detail: "HT-RF1: Anreisehinweis vermerkt." }],
  };

  const quoteEvent = workflowEvent(session.sessionId, "hotel_quote_create", { schritt: "Angebot", betrag: "326 €" });
  const commitEvent = workflowEvent(session.sessionId, "hotel_booking_commit", { schritt: "Reservierung", erfolgreich: "ja" });
  const confirmEvent = workflowEvent(session.sessionId, "hotel_confirmation_prepare", { schritt: "Bestätigung" });
  const requestEvent = workflowEvent(session.sessionId, "hotel_guest_request", { schritt: "Gästewunsch", status: "vermerkt" });

  let sseStage = 1;

  await registerCommonMocks(page, { session, role, roles });
  await page.route(/\/api\/session\/[^/]+\/events/, (route) => {
    const events = sseStage === 1 ? [] : sseStage === 2 ? [quoteEvent] : sseStage === 3 ? [quoteEvent, commitEvent, confirmEvent] : [quoteEvent, commitEvent, confirmEvent, requestEvent];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody(events) });
  });
  await page.route(/\/api\/session\/[^/]+\/hotel\/state$/, (route) => {
    const body = sseStage === 1 ? STATE_BEFORE : sseStage === 2 ? STATE_QUOTE : sseStage === 3 ? STATE_COMMITTED : STATE_REQUESTED;
    return jsonRoute(route, body);
  });

  await page.goto(`${BASE_URL}/demo/hotel`, { waitUntil: "networkidle" });
  await driveToActiveSession(page, "Anna Seidel");

  report(`"Zimmer" ist der voreingestellte Reiter bei ${width}px`, (await page.getByRole("tab", { name: "Zimmer", selected: true }).count()) > 0);
  await page.getByText("Komfort-Doppelzimmer").first().waitFor({ state: "visible", timeout: 5000 });
  report(`alle vier Zimmerkategorien sichtbar bei ${width}px`, (await page.getByText("Einzelzimmer").count()) > 0 && (await page.getByText("Familienzimmer").count()) > 0);

  await page.getByRole("tab", { name: "Aufenthalt" }).click();
  await page.getByText("Noch keine Buchung.").first().waitFor({ state: "visible", timeout: 5000 });
  report(`Anna zeigt vor dem Angebot noch keine Buchung bei ${width}px`, true);

  sseStage = 2;
  await page.getByText("326,00 €").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`Angebotskarte 326 € nach dem hotel_quote_create-Ereignis bei ${width}px`, true);

  // K-06 (Auftrag E8-10 §8, E8-08 §5.2 Restpunkt 1): activeQuote.parking markiert die
  // Parkplatzzeile im Kalender bereits VOR der Buchung, solange die Anfrage noch läuft (Zahlen
  // bleiben 12/12 - der Parkplatz ist erst ab der committeten Buchung tatsächlich reserviert).
  await page.getByRole("tab", { name: "Zimmer" }).click();
  const parkingRequestedCell = page.locator(`td[aria-label="${weekdayAt(7)}, ${dayMonthAt(7)}, Parkplatz: 12 von 12 frei"]`);
  await parkingRequestedCell.waitFor({ state: "visible", timeout: 5000 });
  const parkingRequestedClass = await parkingRequestedCell.getAttribute("class");
  report(`Kalender markiert Parkplatzzeile als laufende Anfrage vor der Buchung bei ${width}px`, Boolean(parkingRequestedClass?.includes("occupancyCellRequested")), parkingRequestedClass ?? "");
  await page.getByRole("tab", { name: "Aufenthalt" }).click();

  sseStage = 3;
  await page.getByText("bestätigt (Demo)").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`Buchung "bestätigt (Demo)" in "Aufenthalt" nach dem hotel_booking_commit-Ereignis bei ${width}px`, true);

  await page.getByRole("tab", { name: "Zimmer" }).click();
  const comfortCell = page.locator('td[aria-label*="Komfort-Doppelzimmer: 17 von 18 frei"]');
  await comfortCell.first().waitFor({ state: "visible", timeout: 5000 });
  report(`Kalender zeigt Komfort 17/18 markiert nach der Buchung bei ${width}px`, (await comfortCell.count()) === 2, `${await comfortCell.count()} Zellen`);
  const parkingCell = page.locator('td[aria-label*="Parkplatz: 11 von 12 frei"]');
  report(`Kalender zeigt Parkplatz 11/12 markiert für beide Nächte bei ${width}px`, (await parkingCell.count()) === 2, `${await parkingCell.count()} Zellen`);

  await page.getByRole("tab", { name: "Aufenthalt" }).click();
  sseStage = 4;
  await page.getByText("vermerkt").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`Gästewunsch (late_arrival) "vermerkt" nach dem hotel_guest_request-Ereignis bei ${width}px`, true);

  await endCallAndCheckResult(page, [{ label: `Ergebnisübersicht zeigt die gesicherte Buchung bei ${width}px`, pattern: /HT-B9DLM73/ }]);

  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Seiten-Overflow bei ${width}px (Belegungskalender scrollt intern)`, overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);

  await context.close();
}

async function runKovacsFlow(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  const session = { sessionId: "sess-hotel-kovacs", sessionToken: "b".repeat(64), conversationToken: "conv-hotel-kovacs", agentId: "agent_hotel_test", budgetSeconds: 900, expiresAt: new Date(Date.now() + 900_000).toISOString() };
  const role = { id: "HT-G302", scenario: "hotel", displayName: "Familie Kovács", summary: "Bestehende Familienbuchung", contact: "kovacs@example.com" };
  const roles = [{ id: "HT-G302", displayName: "Familie Kovács", summary: "Bestehende Familienbuchung", visibleIds: ["HT-G302", "HT-B302"] }];
  const roleView = { id: "HT-G302", displayName: "Familie Kovács", summary: "Bestehende Familienbuchung" };

  const oldArrival = dateAt(10);
  const oldDeparture = dateAt(13);
  const newArrival = dateAt(17);
  const newDeparture = dateAt(20);
  const positions = [
    { label: "Familienzimmer, 3 Nacht/Nächte × 189 €", totalEur: 567 },
    { label: "Frühstück, 3 Nacht/Nächte × 40 €", totalEur: 120 },
  ];
  const oldBooking = { bookingId: "HT-B302", status: "confirmed", version: 1, category: "family", arrivalDate: oldArrival, departureDate: oldDeparture, weekdayLabelArrival: weekdayAt(10), weekdayLabelDeparture: weekdayAt(13), nights: 3, adults: 2, childrenAges: [5, 9], breakfast: true, parking: false, positions, totalEur: 687, arrivalNote: null };
  const newBooking = { ...oldBooking, version: 2, arrivalDate: newArrival, departureDate: newDeparture, weekdayLabelArrival: weekdayAt(17), weekdayLabelDeparture: weekdayAt(20) };

  const STATE_BEFORE = { role: roleView, bookings: [oldBooking], activeQuote: null, guestRequests: [], occupancy: buildOccupancy({ family: [oldArrival, dateAt(11), dateAt(12)] }), outbox: [], t0Date: T0 };
  const STATE_QUOTE = { ...STATE_BEFORE, activeQuote: { quoteId: "HT-Q2", category: "family", arrivalDate: newArrival, departureDate: newDeparture, totalEur: 687, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), bookingId: "HT-B302", parking: false } };
  const STATE_COMMITTED = { role: roleView, bookings: [newBooking], activeQuote: null, guestRequests: [], occupancy: buildOccupancy({ family: [newArrival, dateAt(18), dateAt(19)] }), outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "HT-B302: Umbuchung bestätigt (Version 2, 687 €)." }], t0Date: T0 };

  const quoteEvent = workflowEvent(session.sessionId, "hotel_quote_create", { schritt: "Angebot" });
  const commitEvent = workflowEvent(session.sessionId, "hotel_booking_commit", { schritt: "Reservierung" });
  const confirmEvent = workflowEvent(session.sessionId, "hotel_confirmation_prepare", { schritt: "Bestätigung" });

  let sseStage = 1;

  await registerCommonMocks(page, { session, role, roles });
  await page.route(/\/api\/session\/[^/]+\/events/, (route) => {
    const events = sseStage === 1 ? [] : sseStage === 2 ? [quoteEvent] : [quoteEvent, commitEvent, confirmEvent];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody(events) });
  });
  await page.route(/\/api\/session\/[^/]+\/hotel\/state$/, (route) => {
    const body = sseStage === 1 ? STATE_BEFORE : sseStage === 2 ? STATE_QUOTE : STATE_COMMITTED;
    return jsonRoute(route, body);
  });

  await page.goto(`${BASE_URL}/demo/hotel`, { waitUntil: "networkidle" });
  await driveToActiveSession(page, "Familie Kovács");

  await page.getByRole("tab", { name: "Aufenthalt" }).click();
  await page.getByText("Version 1").first().waitFor({ state: "visible", timeout: 5000 });
  report(`bestehende Buchung HT-B302 (Version 1, ${civilDate(oldArrival)}) sichtbar bei ${width}px`, (await page.getByText(civilDate(oldArrival)).count()) > 0);

  sseStage = 3;
  await page.getByText("Version 2").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`nach der Umbuchung Version 2 sichtbar bei ${width}px`, true);
  report(`neuer Zeitraum (${civilDate(newArrival)}) sichtbar bei ${width}px`, (await page.getByText(civilDate(newArrival)).count()) > 0);
  // Auf den Abschnitt "Buchungen" beschränkt (dieselbe `resultItem`-Klasse trägt auch die immer sichtbare, kompakte Ergebnisübersicht rechts) - `getByText` liefert ohne `exact` sonst auch textenthaltende Vorfahren mit.
  // Direkte `<li>`-Kinder der äußeren Buchungsliste (nicht die verschachtelte Positionsliste je Buchung, nicht `resultItemDetail` - Klassennamen-Teilstring-Treffer wie `[class*="resultItem"]` würden auch diese mitzählen).
  const bookingsSection = page.locator("section", { has: page.getByRole("heading", { name: "Buchungen" }) });
  const bookingItems = bookingsSection.locator('[class*="resultList"] > li');
  report(`weiterhin genau eine Buchung HT-B302 (Version 2, keine zweite Reservierung, "Version 1" verschwunden) bei ${width}px`, (await bookingItems.count()) === 1 && (await page.getByText("Version 1").count()) === 0);
  report(`Gesamtpreis nach Umbuchung weiterhin 687,00 € (keine Preisänderung bei gleicher Aufenthaltsdauer) bei ${width}px`, (await page.getByText("687,00 €").count()) > 0);

  await page.getByRole("tab", { name: "Zimmer" }).click();
  const freedCell = page.locator(`td[aria-label*="Familienzimmer: 6 von 6 frei"]`);
  report(`Familienzimmer am ursprünglichen Zeitraum wieder vollständig frei bei ${width}px`, (await freedCell.count()) > 0);
  const newlyBookedCell = page.locator('td[aria-label*="Familienzimmer: 5 von 6 frei"]');
  report(`Familienzimmer am neuen Zeitraum um die eigene Buchung reduziert bei ${width}px`, (await newlyBookedCell.count()) > 0);

  await endCallAndCheckResult(page, [{ label: `Ergebnisübersicht zeigt die geänderte Buchung bei ${width}px`, pattern: /HT-B302/ }]);

  await context.close();
}

async function runMichaelFlow(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["microphone"] });
  const page = await context.newPage();

  const session = { sessionId: "sess-hotel-michael", sessionToken: "c".repeat(64), conversationToken: "conv-hotel-michael", agentId: "agent_hotel_test", budgetSeconds: 900, expiresAt: new Date(Date.now() + 900_000).toISOString() };
  const role = { id: "HT-G303", scenario: "hotel", displayName: "Michael Brandt", summary: "Bereits eingecheckt", contact: "michael.brandt@example.com" };
  const roles = [{ id: "HT-G303", displayName: "Michael Brandt", summary: "Bereits eingecheckt", visibleIds: ["HT-G303", "HT-B303"] }];
  const roleView = { id: "HT-G303", displayName: "Michael Brandt", summary: "Bereits eingecheckt" };

  const booking = {
    bookingId: "HT-B303",
    status: "checked_in",
    version: 1,
    category: "superior_double",
    arrivalDate: dateAt(-1),
    departureDate: dateAt(1),
    weekdayLabelArrival: weekdayAt(-1),
    weekdayLabelDeparture: weekdayAt(1),
    nights: 2,
    adults: 1,
    childrenAges: [],
    breakfast: false,
    parking: false,
    positions: [{ label: "Superior-Doppelzimmer, 2 Nacht/Nächte × 149 €", totalEur: 298 }],
    totalEur: 298,
    arrivalNote: null,
  };
  const STATE_BEFORE = { role: roleView, bookings: [booking], activeQuote: null, guestRequests: [], occupancy: buildOccupancy({ superior_double: [T0] }), outbox: [], t0Date: T0 };
  const STATE_REQUESTED = { ...STATE_BEFORE, guestRequests: [{ requestId: "HT-R9", bookingId: "HT-B303", type: "late_checkout", status: "pending_review", description: "Später Check-out gewünscht, bis ca. 13 Uhr.", createdAt: new Date().toISOString() }] };

  const requestEvent = workflowEvent(session.sessionId, "hotel_guest_request", { schritt: "Gästewunsch", status: "in Prüfung" });
  let sseStage = 1;

  await registerCommonMocks(page, { session, role, roles });
  await page.route(/\/api\/session\/[^/]+\/events/, (route) => route.fulfill({ status: 200, contentType: "text/event-stream", body: sseBody(sseStage === 1 ? [] : [requestEvent]) }));
  await page.route(/\/api\/session\/[^/]+\/hotel\/state$/, (route) => jsonRoute(route, sseStage === 1 ? STATE_BEFORE : STATE_REQUESTED));

  await page.goto(`${BASE_URL}/demo/hotel`, { waitUntil: "networkidle" });
  await driveToActiveSession(page, "Michael Brandt");

  await page.getByRole("tab", { name: "Aufenthalt" }).click();
  await page.getByText("eingecheckt").first().waitFor({ state: "visible", timeout: 5000 });
  report(`Buchung HT-B303 zeigt "eingecheckt" bei ${width}px`, true);
  // Für "wie oft" zählt der CSS-Modul-Klassenname der Positionszeile (`positionRow`), nicht der Text - `getByText` würde ohne `exact` auch alle textenthaltenden Vorfahren (Card/Liste/Gesamtpreis-Zeile) mitzählen.
  const positionRows = page.locator('[class*="positionRow"]');
  report(`einzige Preisposition ist das Zimmer (298,00 €), kein Late-Checkout-Betrag bei ${width}px`, (await positionRows.count()) === 1 && (await page.getByText("298,00 €").count()) > 0);

  sseStage = 2;
  await page.getByText("in Prüfung").first().waitFor({ state: "visible", timeout: 15_000 });
  report(`Late-Checkout-Wunsch "in Prüfung" nach dem hotel_guest_request-Ereignis bei ${width}px`, true);
  report(`Late Check-out erscheint weiterhin nie als Preisposition bei ${width}px`, (await positionRows.count()) === 1);

  // K-05 (Auftrag E8-10 §8): der Late-Checkout-Wunsch bleibt pending_review - das Gespräch endet
  // deshalb erst im Nachgespräch ("afterCall"), nicht direkt in der Ergebnisübersicht (Muster
  // support/techsupport). Erst "Sitzung beenden" schließt die Sitzung tatsächlich ab.
  await page.getByRole("button", { name: "Gespräch beenden" }).click();
  await page.getByRole("button", { name: "Ja" }).click();
  await page.getByRole("heading", { name: "Gespräch beendet" }).waitFor({ state: "visible", timeout: 5000 });
  report(`Nachgespräch zeigt den Hinweis "Ihr Wunsch liegt der Rezeption vor." bei ${width}px`, (await page.getByText("Ihr Wunsch liegt der Rezeption vor.").count()) > 0);
  await page.getByRole("button", { name: "Sitzung beenden" }).click();
  const resultHeading = page.getByRole("heading", { name: "Ergebnisübersicht" });
  await resultHeading.waitFor({ state: "visible", timeout: 5000 });
  report(`Nachgespräch zeigt die Ergebnisübersicht bei ${width}px`, await resultHeading.isVisible());
  report(`Ergebnisübersicht zeigt den Late-Checkout-Wunsch weiterhin als offen bei ${width}px`, (await page.getByText(/Später Check-out/).count()) > 0);

  await context.close();
}

async function runKeyboardCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/hotel?state=active&role=anna`, { waitUntil: "networkidle" });
  const roomsTab = page.getByRole("tab", { name: "Zimmer" });
  await roomsTab.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("tab", { name: "Aufenthalt", selected: true }).waitFor({ state: "visible", timeout: 5000 });
  report("Pfeiltaste wechselt vom Reiter 'Zimmer' zu 'Aufenthalt' (Dev-Zustand)", (await page.getByRole("tab", { name: "Aufenthalt", selected: true }).count()) > 0);
  await context.close();
}

async function runAfterCallReadableCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/hotel?state=afterCall&role=michael`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Aufenthalt" }).click();
  await page.getByText("eingecheckt").first().waitFor({ state: "visible", timeout: 5000 });
  report("Nachgespräch (Dev-Zustand Michael) zeigt den Buchungsstatus weiterhin lesbar ('eingecheckt')", (await page.getByText("eingecheckt").count()) > 0);
  report("Nachgespräch zeigt den Late-Checkout-Wunsch weiterhin 'in Prüfung'", (await page.getByText("in Prüfung").count()) > 0);
  await context.close();
}

async function run390CalendarCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/demo/hotel?state=active&role=anna`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Zimmer" }).click();
  await page.getByText("Belegungskalender").first().waitFor({ state: "visible", timeout: 5000 });
  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report("kein horizontaler Seiten-Overflow bei 390px (Dev-Zustand, Kalender scrollt intern)", overflow.scrollWidth <= overflow.innerWidth, `${overflow.scrollWidth}/${overflow.innerWidth}`);
  await context.close();
}

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });

for (const width of [390, 1440]) {
  await runAnnaFlow(browser, width);
  await runKovacsFlow(browser, width);
  await runMichaelFlow(browser, width);
}

await runKeyboardCheck(browser);
await runAfterCallReadableCheck(browser);
await run390CalendarCheck(browser);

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
