// Playwright-Prüfung für Docs/Etappen/E7-02-Admin-Oberflaeche.md (Auftrag E7-02 §10),
// erweitert um den Qualitätsbereich (Auftrag E7-04 §7: "Vitest/Playwright für die neuen
// Oberflächenbereiche wie in E7-02"). Läuft gegen die gebaute SPA (`vite preview`,
// Voraussetzung: `pnpm --filter @simeas/web build && pnpm --filter @simeas/web preview`).
// Anders als check-ticket-flow.mjs braucht dieses Skript KEIN laufendes Backend: jede
// /api/admin/*-Route wird gemockt (keine echten Zugangsdaten, kein echtes Admin-Konto,
// siehe Bericht "Offene Punkte" - Andreas' echter Inhaberzugang wird nie berührt).
// Aufruf: node scripts/check-admin-flow.mjs [baseUrl]
import { chromium } from "playwright";

const BASE_URL = process.argv[2] ?? "http://localhost:4173";
const results = [];
let anyFailed = false;

function report(label, ok, detail = "") {
  results.push({ label, ok, detail });
  if (!ok) anyFailed = true;
}

const OVERVIEW = {
  demoState: "normal",
  emergency: null,
  scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false },
  activeSessions: 2,
  ticketsToday: { requested: 5, issued: 4, redeemed: 3, mailFailed: 0, dayRange: { start: "2026-09-23T00:00:00.000Z", end: "2026-09-23T23:59:59.999Z" } },
  minutes: { today: 30, month: 400, limitPerDay: 1000, limitPerMonth: 20000 },
  errorsLast24h: {
    toolCallsFailed: 0,
    mailFailed: 0,
    codeOnlyGlobalThrottled: 0,
    eventsRejected: 0,
    total: 0,
    source: "tool_calls.status=failed, ticket_events.type=mail_failed, admin_audit.action=ticket.code_only_global_throttle, admin_audit.action=internal_event.rejected",
  },
  costEstimate: { note: "Schätzung, keine Garantie.", creditsToday: 12, creditsMonth: 340, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
  // Auftrag E12-01 §4: Admin-Karte "ElevenLabs-Guthaben".
  credits: {
    status: "ok",
    usedCredits: 5000,
    totalCredits: 100_000,
    remainingCredits: 95_000,
    percentRemaining: 95,
    tier: "creator",
    nextResetAt: "2026-10-23T00:00:00.000Z",
    fetchedAt: "2026-09-23T09:00:00.000Z",
    warnPercent: 20,
    blockRemaining: 6500,
  },
};

const SESSION_MODE = {
  mode: "test",
  ticketing: true,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: false, agentConfigured: true, languages: { de: true, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
};

const SETTINGS = {
  settings: [
    { key: "MAINTENANCE_MODE", value: false, default: false, source: "env", bounds: "true/false" },
    { key: "MAINTENANCE_MESSAGE", value: "", default: "", source: "env", bounds: "max. 300 Zeichen" },
    { key: "SCENARIOS_ENABLED", value: { shop: true, support: false, hotel: false, techsupport: false }, default: { shop: true, support: false, hotel: false, techsupport: false }, source: "env", bounds: "Map" },
    { key: "TICKETS_PER_EMAIL_PER_DAY", value: 1, default: 1, source: "env", bounds: "1–2" },
    { key: "TICKETS_PER_DAY_GLOBAL", value: 100, default: 100, source: "env", bounds: "1–10000" },
    { key: "TICKET_BUDGET_SECONDS", value: 900, default: 900, source: "env", bounds: "60–900" },
    { key: "MAX_CONCURRENT_SESSIONS", value: 1, default: 1, source: "env", bounds: "1–20" },
    { key: "MAX_MINUTES_PER_DAY", value: 100, default: 100, source: "env", bounds: "1–100000" },
    { key: "MAX_MINUTES_PER_MONTH", value: 1000, default: 1000, source: "env", bounds: "1–1000000" },
  ],
};

const TICKET = {
  id: "ticket-e2e-1",
  email: "a***@example.org",
  issuedAt: "2026-09-23T08:00:00.000Z",
  expiresAt: "2026-09-24T08:00:00.000Z",
  budgetSeconds: 900,
  consumedSeconds: 60,
  state: "issued",
  mailState: "sent",
  mailError: null,
  resendCount: 0,
  attemptsFailed: 0,
  blockedReason: null,
  adminExtended: false,
};

const AUDIT_ENTRIES = [
  { id: "audit-1", adminUserId: "owner-1", actorRole: "owner", action: "settings.update", target: "MAINTENANCE_MESSAGE", oldValue: "", newValue: "Wartung", reason: "geplante Wartung", createdAt: "2026-09-23T09:00:00.000Z" },
  { id: "audit-2", adminUserId: "agent-1", actorRole: "agent", action: "ticket.block", target: "ticket-e2e-1", oldValue: null, newValue: null, reason: "Missbrauch gemeldet", createdAt: "2026-09-23T09:05:00.000Z" },
];

function json(body, status = 200) {
  return { status, contentType: "application/json", body: JSON.stringify(body) };
}

async function mockAdminBackend(page) {
  let authenticated = false;

  await page.route("**/api/admin/me", (route) => route.fulfill(authenticated ? json({ username: "inhaber", role: "owner" }) : json({ error: { code: "unauthorized", message: "Admin-Anmeldung erforderlich." } }, 401)));
  await page.route("**/api/admin/login", (route) => route.fulfill(json({ ok: true, pendingToken: "e2e-pending-token", expiresAt: "2026-09-23T10:05:00.000Z" })));
  await page.route("**/api/admin/login/totp", (route) => {
    authenticated = true;
    route.fulfill(json({ ok: true, username: "inhaber" }));
  });
  await page.route("**/api/admin/overview", (route) => route.fulfill(json(OVERVIEW)));
  await page.route("**/api/session/mode", (route) => route.fulfill(json(SESSION_MODE)));
  page.lastSettingsPatchBody = null;
  await page.route("**/api/admin/settings", (route) => {
    if (route.request().method() === "PATCH") {
      page.lastSettingsPatchBody = route.request().postDataJSON();
      route.fulfill(json({ ok: true, key: page.lastSettingsPatchBody.key, oldValue: null, newValue: page.lastSettingsPatchBody.value }));
    } else {
      route.fulfill(json(SETTINGS));
    }
  });
  await page.route("**/api/admin/audit**", (route) => route.fulfill(json({ entries: AUDIT_ENTRIES, nextCursor: null })));
  await page.route("**/api/admin/tickets**", (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (url.includes(`/tickets/${TICKET.id}/block`)) {
      route.fulfill(json({ ok: true }));
    } else if (url.includes("/tickets/application") && method === "POST") {
      // Auftrag E9-04 §A5 (Bewerbercodes): eigener Zweig, sonst matcht der generische
      // "**/api/admin/tickets**"-Glob zuerst und liefert die falsche Antwortform.
      route.fulfill(json({ ticketId: "app-ticket-e2e-1", code: "ABCD2345", link: `${BASE_URL}/demo#code=ABCD2345`, expiresAt: "2026-10-16T08:00:00.000Z", budgetSeconds: 1800 }, 201));
    } else if (url.includes("/tickets/application")) {
      route.fulfill(json({ items: [] }));
    } else if (url.includes(`/tickets/${TICKET.id}`)) {
      route.fulfill(json(TICKET));
    } else {
      route.fulfill(json({ items: [TICKET], nextCursor: null }));
    }
  });
  await page.route("**/api/admin/sessions**", (route) => route.fulfill(json({ items: [], nextCursor: null })));

  // Auftrag E7-04: Qualitätsbereich (Transkriptsuche, Analyse-Warteschlange, Befunde, Versionen).
  await page.route("**/api/admin/transcripts/search**", (route) =>
    route.fulfill(json({ items: [{ sessionId: "session-e2e-1", scenario: "shop", createdAt: "2026-09-23T09:00:00.000Z", snippet: "…zwei Stühle für den Esstisch…", findingsCount: 1 }] })),
  );
  await page.route("**/api/admin/analysis/jobs**", (route) => {
    if (route.request().method() === "POST") {
      route.fulfill(json({ ok: true, id: "job-e2e-1" }, 201));
    } else {
      route.fulfill(json({ items: [{ id: "job-e2e-1", sessionIds: ["session-e2e-1"], kind: "session_quality", dimensions: ["clarity"], promptHint: null, requestedByRole: "owner", state: "queued", claimedAt: null, finishedAt: null, error: null, createdAt: "2026-09-23T09:00:00.000Z" }], nextCursor: null }));
    }
  });
  await page.route("**/api/admin/findings**", (route) =>
    route.fulfill(
      json({
        items: [
          { id: "finding-e2e-1", analysisJobId: "job-e2e-1", sessionId: "session-e2e-1", dimension: "clarity", severity: "minor", summary: "Antwort war unklar formuliert.", suggestion: null, sources: [{ sessionId: "session-e2e-1", turnIndex: 2 }], status: "open", statusReason: null, createdAt: "2026-09-23T09:00:00.000Z" },
        ],
        nextCursor: null,
      }),
    ),
  );
  await page.route("**/api/admin/versions**", (route) => {
    if (route.request().method() === "POST") {
      route.fulfill(json({ ok: true, id: "version-e2e-2", versionLabel: "v2" }, 201));
    } else {
      route.fulfill(
        json({
          items: [
            { id: "version-e2e-1", kind: "agent_prompt", externalId: "agent_shop_test", versionLabel: "v1", capturedAt: "2026-09-20T09:00:00.000Z", note: null, capturedByRole: "owner" },
          ],
        }),
      );
    }
  });
}

async function loginAsOwner(page) {
  await page.getByLabel("Benutzername").fill("inhaber");
  await page.getByLabel("Passwort").fill("nicht-das-echte-passwort");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByLabel("Bestätigungscode").waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Bestätigungscode").fill("123456");
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await page.getByRole("heading", { name: "Übersicht" }).waitFor({ state: "visible", timeout: 5000 });
  // Die Überschrift steht sofort, die Kennzahlen erst nach dem Auflösen von
  // GET /api/admin/overview - ohne dieses Warten wäre die nächste Prüfung ein Rennen.
  await page.getByText("Schätzung, keine Garantie.").waitFor({ state: "visible", timeout: 5000 });
}

const browser = await chromium.launch();

// --- 1) Anmeldeweg + Übersicht + 390/1440 ohne Overflow ---
for (const width of [390, 1440]) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await mockAdminBackend(page);

  await page.goto(`${BASE_URL}/admin`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Admin-Anmeldung" }).waitFor({ state: "visible", timeout: 5000 });
  report(`Anmeldeformular sichtbar bei ${width}px`, true);

  await loginAsOwner(page);
  report(`Übersicht nach Anmeldung erreicht bei ${width}px`, true);
  report(`Kostenschätzung als Schätzung beschriftet bei ${width}px`, (await page.getByText("Schätzung, keine Garantie.").count()) > 0);

  const overflowDashboard = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Übersicht) bei ${width}px`, overflowDashboard.scrollWidth <= overflowDashboard.innerWidth, `${overflowDashboard.scrollWidth}/${overflowDashboard.innerWidth}`);

  // --- Betrieb: Wartung ein/aus ---
  await page.getByRole("link", { name: "Betrieb" }).click();
  await page.getByRole("heading", { name: "Betrieb" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Wartungsmodus aktiv").check();
  await page.getByLabel("Wartungstext").fill("Wartung heute Nacht");
  const maintenanceSection = page.locator("section", { has: page.getByRole("heading", { name: "Wartung" }) });
  await maintenanceSection.getByLabel("Begründung").fill("Geplante Wartung, Ankündigung erfolgt");
  await maintenanceSection.getByRole("button", { name: "Wartung speichern" }).click();
  await page.getByText("Wartungseinstellungen gespeichert.").waitFor({ state: "visible", timeout: 5000 });
  report(`Wartung ein/aus gespeichert bei ${width}px`, true);

  // --- Betrieb: Szenariofreigaben (Auftrag E8-04c §1) ---
  const scenariosSection = page.locator("section", { has: page.getByRole("heading", { name: "Szenariofreigaben" }) });
  report(
    `Szenariofreigaben: Kästchen ohne Agent deaktiviert mit Hinweis bei ${width}px`,
    await scenariosSection.getByLabel(/Hotel-Rezeption.*Agent nicht konfiguriert/).isDisabled(),
  );
  await scenariosSection.getByLabel("Support-Hotline", { exact: true }).check();
  await scenariosSection.getByLabel("Begründung").fill("Support-Hotline nach Live-Test freigeben");
  await scenariosSection.getByRole("button", { name: "Szenariofreigaben speichern" }).click();
  await page.getByText("Szenariofreigaben gespeichert.").waitFor({ state: "visible", timeout: 5000 });
  const scenarioPatch = page.lastSettingsPatchBody;
  report(
    `Szenariofreigaben: PATCH-Body enthält alle vier Werte bei ${width}px`,
    Boolean(scenarioPatch) &&
      scenarioPatch.key === "SCENARIOS_ENABLED" &&
      typeof scenarioPatch.value?.shop === "boolean" &&
      typeof scenarioPatch.value?.support === "boolean" &&
      typeof scenarioPatch.value?.hotel === "boolean" &&
      typeof scenarioPatch.value?.techsupport === "boolean",
    JSON.stringify(scenarioPatch?.value),
  );
  report(`Szenariofreigaben: Support im PATCH-Body aktiviert bei ${width}px`, scenarioPatch?.value?.support === true);

  // --- Notstopp-Bestätigungsdialog (ohne echten Notstopp auszulösen) ---
  const emergencySection = page.locator("section", { has: page.getByRole("heading", { name: "Notstopp" }) });
  const activateButton = emergencySection.getByRole("button", { name: "Notstopp jetzt auslösen" });
  report(`Notstopp-Schaltfläche zunächst deaktiviert bei ${width}px`, await activateButton.isDisabled());
  await emergencySection.getByLabel("Begründung").fill("Nur Dialogprüfung, kein echter Notstopp");
  await emergencySection.getByRole("checkbox", { name: "Ich verstehe die Folgen" }).check();
  report(`Notstopp-Schaltfläche bleibt deaktiviert ohne "STOPP" bei ${width}px`, await activateButton.isDisabled());
  await emergencySection.getByLabel("Zur Bestätigung „STOPP“ eingeben").fill("STOPP");
  report(`Notstopp-Schaltfläche nach Schalter+"STOPP" aktiv bei ${width}px`, await activateButton.isEnabled());
  // Bewusst NICHT klicken - der Dialog ist geprüft, ein echter Notstopp wird nicht ausgelöst.

  const overflowOps = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Betrieb) bei ${width}px`, overflowOps.scrollWidth <= overflowOps.innerWidth, `${overflowOps.scrollWidth}/${overflowOps.innerWidth}`);

  // --- Ticketaktion ---
  await page.getByRole("link", { name: "Tickets" }).click();
  await page.getByRole("heading", { name: "Tickets" }).waitFor({ state: "visible", timeout: 5000 });
  // Auftrag E9-04 §A5: Karte "Bewerbercodes" ist Teil derselben Seite.
  await page.getByRole("heading", { name: "Bewerbercode anlegen" }).waitFor({ state: "visible", timeout: 5000 });
  report(`Karte "Bewerbercodes" sichtbar bei ${width}px`, await page.getByRole("heading", { name: "Bewerbercodes" }).isVisible());
  await page.getByRole("link", { name: "Details ansehen" }).first().click();
  await page.getByRole("heading", { name: "Ticketdetails" }).waitFor({ state: "visible", timeout: 5000 });
  const ticketSection = page.locator("section", { has: page.getByText(TICKET.email) });
  await ticketSection.getByLabel("Begründung").fill("Missbrauch gemeldet, Ticket wird gesperrt");
  await ticketSection.getByRole("button", { name: "Sperren", exact: true }).click();
  await page.getByText("Ticket gesperrt.").waitFor({ state: "visible", timeout: 5000 });
  report(`Ticketaktion (Sperren) mit Rückmeldung bei ${width}px`, true);

  // --- Protokollansicht ---
  await page.getByRole("link", { name: "Protokoll" }).click();
  await page.getByRole("heading", { name: "Änderungsprotokoll" }).waitFor({ state: "visible", timeout: 5000 });
  report(`Protokoll zeigt Inhaber-Rolle bei ${width}px`, (await page.getByText("Inhaber").count()) > 0);
  report(`Protokoll zeigt Agenten-Rolle unterscheidbar bei ${width}px`, (await page.getByText("Agent").count()) > 0);

  const overflowAudit = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Protokoll) bei ${width}px`, overflowAudit.scrollWidth <= overflowAudit.innerWidth, `${overflowAudit.scrollWidth}/${overflowAudit.innerWidth}`);

  // --- Auftrag E7-04: Gespräche (Volltextsuche) ---
  await page.getByRole("link", { name: "Gespräche" }).click();
  await page.getByRole("heading", { name: "Gespräche" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Suchbegriff").fill("Stühle");
  await page.getByRole("button", { name: "Suchen" }).click();
  await page.getByText(/zwei Stühle für den Esstisch/).waitFor({ state: "visible", timeout: 5000 });
  report(`Gespräche: Suchtreffer sichtbar bei ${width}px`, true);
  const overflowTranscripts = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Gespräche) bei ${width}px`, overflowTranscripts.scrollWidth <= overflowTranscripts.innerWidth, `${overflowTranscripts.scrollWidth}/${overflowTranscripts.innerWidth}`);

  // --- Auftrag E7-04: Qualität (Analyseauftrag anlegen) ---
  await page.getByRole("link", { name: "Qualität" }).click();
  await page.getByRole("heading", { name: "Qualitätsbereich" }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Sitzungs-IDs (eine pro Zeile oder durch Komma getrennt)").fill("session-e2e-1");
  await page.getByLabel("Verständlichkeit").check();
  await page.getByRole("button", { name: "Auftrag anlegen" }).click();
  await page.getByText("Analyseauftrag angelegt.").waitFor({ state: "visible", timeout: 5000 });
  report(`Qualität: Analyseauftrag anlegen bei ${width}px`, true);
  report(`Qualität: Auftragsliste zeigt Zustand "wartend" bei ${width}px`, (await page.getByText("wartend").count()) > 0);
  const overflowAnalysis = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Qualität) bei ${width}px`, overflowAnalysis.scrollWidth <= overflowAnalysis.innerWidth, `${overflowAnalysis.scrollWidth}/${overflowAnalysis.innerWidth}`);

  // --- Auftrag E7-04: Befunde ---
  await page.getByRole("link", { name: "Befunde" }).click();
  await page.getByRole("heading", { name: "Befunde" }).waitFor({ state: "visible", timeout: 5000 });
  // K-02 (E8-04c Restpunkt 1, E8-10 §7): die Liste lädt asynchron nach der Navigation - ohne
  // waitFor auf den erwarteten Befundtext war die Prüfung eine feste Annahme (bei 390px
  // reproduzierbar geflakt, bei 1440px zufällig grün, weil dort mehr Zeit bis zum Zugriff verging).
  await page.getByText("Antwort war unklar formuliert.").waitFor({ state: "visible", timeout: 5000 });
  report(`Befunde: Liste zeigt Befund bei ${width}px`, (await page.getByText("Antwort war unklar formuliert.").count()) > 0);
  const overflowFindings = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Befunde) bei ${width}px`, overflowFindings.scrollWidth <= overflowFindings.innerWidth, `${overflowFindings.scrollWidth}/${overflowFindings.innerWidth}`);

  // --- Auftrag E7-04: Versionen (nur Erfassung, KEINE echte Rückführung ausgelöst) ---
  await page.getByRole("link", { name: "Versionen" }).click();
  await page.getByRole("heading", { name: "Versionen", exact: true }).waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Externe ID (Agent- bzw. Workflow-ID)").fill("agent_shop_test");
  await page.getByRole("button", { name: "Erfassen" }).click();
  await page.getByText("Als v2 gespeichert.").waitFor({ state: "visible", timeout: 5000 });
  report(`Versionen: Erfassung bei ${width}px`, true);
  const restoreButton = page.getByRole("button", { name: "Jetzt zurückführen" });
  report(`Versionen: Rückführung zunächst deaktiviert bei ${width}px`, await restoreButton.isDisabled());
  // Bewusst NICHT auslösen - wie beim Notstopp wird nur der Bestätigungsdialog geprüft.
  const overflowVersions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report(`kein horizontaler Overflow (Versionen) bei ${width}px`, overflowVersions.scrollWidth <= overflowVersions.innerWidth, `${overflowVersions.scrollWidth}/${overflowVersions.innerWidth}`);

  await context.close();
}

// --- 2) Tastaturbedienung: Nav per Tab erreichbar, Formularfelder per Tastatur bedienbar ---
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await mockAdminBackend(page);

  await page.goto(`${BASE_URL}/admin`, { waitUntil: "networkidle" });
  await page.getByLabel("Benutzername").focus();
  await page.keyboard.type("inhaber");
  await page.keyboard.press("Tab");
  await page.keyboard.type("nicht-das-echte-passwort");
  await page.getByRole("button", { name: "Anmelden" }).press("Enter");
  await page.getByLabel("Bestätigungscode").waitFor({ state: "visible", timeout: 5000 });
  await page.getByLabel("Bestätigungscode").focus();
  await page.keyboard.type("123456");
  await page.getByRole("button", { name: "Bestätigen" }).press("Enter");
  await page.getByRole("heading", { name: "Übersicht" }).waitFor({ state: "visible", timeout: 5000 });
  report("Anmeldung vollständig per Tastatur (Tab/Enter)", true);

  await page.getByRole("link", { name: "Betrieb" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Betrieb" }).waitFor({ state: "visible", timeout: 5000 });
  report("Navigation per Tastatur (Enter auf fokussiertem Link)", true);

  // Grundzustand herstellen (Auftrag: gegen versehentliches Tippen geschützt) - erst danach
  // ist die Schaltfläche überhaupt aktivierbar/fokussierbar (disabled-Elemente sind nie im Fokuspfad).
  const opsEmergencySection = page.locator("section", { has: page.getByRole("heading", { name: "Notstopp" }) });
  await opsEmergencySection.getByLabel("Begründung").fill("Nur Tastaturprüfung, kein echter Notstopp");
  await opsEmergencySection.getByRole("checkbox", { name: "Ich verstehe die Folgen" }).check();
  await opsEmergencySection.getByLabel("Zur Bestätigung „STOPP“ eingeben").fill("STOPP");
  const activateButton = opsEmergencySection.getByRole("button", { name: "Notstopp jetzt auslösen" });
  await activateButton.focus();
  const focusedIsActivateButton = await page.evaluate(() => document.activeElement?.textContent?.includes("Notstopp jetzt auslösen"));
  report("Notstopp-Schaltfläche ist ein fokussierbares, natives Button-Element", Boolean(focusedIsActivateButton));
  // Auch hier bewusst NICHT klicken.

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
