import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "../../src/admin/AdminApp";
import { AdminApiError } from "../../src/admin/types";

const api = vi.hoisted(() => ({
  adminLogin: vi.fn(),
  adminLoginTotp: vi.fn(),
  adminLogout: vi.fn(),
  fetchAdminMe: vi.fn(),
  fetchAdminOverview: vi.fn(),
  postEmergencyStop: vi.fn(),
  postEmergencyStopRelease: vi.fn(),
  fetchAdminSettings: vi.fn(),
  patchAdminSetting: vi.fn(),
  fetchAdminAudit: vi.fn(),
  fetchAdminSessions: vi.fn(),
  fetchAdminSessionDetail: vi.fn(),
  fetchAdminTickets: vi.fn(),
  fetchAdminTicketDetail: vi.fn(),
  blockTicket: vi.fn(),
  unblockTicket: vi.fn(),
  resendTicket: vi.fn(),
  extendTicket: vi.fn(),
  createTicketException: vi.fn(),
  setDisposableOverride: vi.fn(),
}));

vi.mock("../../src/admin/api", () => api);

const sessionApi = vi.hoisted(() => ({ fetchSessionMode: vi.fn() }));
vi.mock("../../src/demo/session/api", () => sessionApi);

const SESSION_MODE = {
  mode: "test" as const,
  ticketing: true,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
};

const OVERVIEW = {
  demoState: "normal" as const,
  emergency: null,
  scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false },
  activeSessions: 0,
  ticketsToday: { requested: 0, issued: 0, redeemed: 0, mailFailed: 0, dayRange: { start: "2026-09-23T00:00:00.000Z", end: "2026-09-23T23:59:59.999Z" } },
  minutes: { today: 0, month: 0, limitPerDay: 1000, limitPerMonth: 20000 },
  errorsLast24h: { toolCallsFailed: 0, mailFailed: 0, total: 0, source: "x" },
  costEstimate: { note: "Schätzung", creditsToday: 0, creditsMonth: 0, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
  credits: {
    status: "ok" as const,
    usedCredits: 0,
    totalCredits: 100_000,
    remainingCredits: 100_000,
    percentRemaining: 100,
    tier: "creator",
    nextResetAt: null,
    fetchedAt: "2026-09-23T00:00:00.000Z",
    warnPercent: 20,
    blockRemaining: 6500,
  },
};

const SETTINGS = {
  settings: [
    { key: "MAINTENANCE_MODE" as const, value: false, default: false, source: "env" as const, bounds: "true/false" },
    { key: "MAINTENANCE_MESSAGE" as const, value: "", default: "", source: "env" as const, bounds: "max. 300 Zeichen" },
    { key: "SCENARIOS_ENABLED" as const, value: { shop: true, support: false, hotel: false, techsupport: false }, default: { shop: true, support: false, hotel: false, techsupport: false }, source: "env" as const, bounds: "Map" },
    { key: "TICKETS_PER_EMAIL_PER_DAY" as const, value: 1, default: 1, source: "env" as const, bounds: "1–2" },
    { key: "TICKETS_PER_DAY_GLOBAL" as const, value: 100, default: 100, source: "env" as const, bounds: "1–10000" },
    { key: "TICKET_BUDGET_SECONDS" as const, value: 900, default: 900, source: "env" as const, bounds: "60–900" },
    { key: "MAX_CONCURRENT_SESSIONS" as const, value: 1, default: 1, source: "env" as const, bounds: "1–20" },
    { key: "MAX_MINUTES_PER_DAY" as const, value: 100, default: 100, source: "env" as const, bounds: "1–100000" },
    { key: "MAX_MINUTES_PER_MONTH" as const, value: 1000, default: 1000, source: "env" as const, bounds: "1–1000000" },
  ],
};

function renderAdminApp(initialPath = "/admin") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loginAsOwner() {
  fireEvent.change(screen.getByLabelText("Benutzername"), { target: { value: "inhaber" } });
  fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "geheimes-passwort" } });
  fireEvent.click(screen.getByRole("button", { name: "Anmelden" }));
  await screen.findByLabelText("Bestätigungscode");
  fireEvent.change(screen.getByLabelText("Bestätigungscode"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Bestätigen" }));
  await waitFor(() => expect(screen.queryByLabelText("Bestätigungscode")).not.toBeInTheDocument());
}

describe("AdminApp (Auftrag E7-02): Zustandsdiagramm der Anmeldung, Sitzungsablauf", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminOverview.mockResolvedValue(OVERVIEW);
    api.fetchAdminSettings.mockResolvedValue(SETTINGS);
    sessionApi.fetchSessionMode.mockResolvedValue(SESSION_MODE);
    api.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    api.fetchAdminSessions.mockResolvedValue({ items: [], nextCursor: null });
    api.fetchAdminTickets.mockResolvedValue({ items: [], nextCursor: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the login form for an unauthenticated visitor", async () => {
    api.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    renderAdminApp();
    await screen.findByRole("heading", { name: "Admin-Anmeldung" });
  });

  it("shows the not-configured screen instead of a login form (503)", async () => {
    api.fetchAdminMe.mockRejectedValue(new AdminApiError("not_configured", 503));
    renderAdminApp();
    await screen.findByRole("heading", { name: "Admin-Backend ist noch nicht eingerichtet" });
  });

  it("does not reveal whether a username exists on a failed login", async () => {
    api.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    api.adminLogin.mockRejectedValue(new AdminApiError("invalid_credentials", 401));
    renderAdminApp();
    await screen.findByRole("heading", { name: "Admin-Anmeldung" });

    fireEvent.change(screen.getByLabelText("Benutzername"), { target: { value: "does-not-exist" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Anmelden" }));

    await screen.findByText("Benutzername, Passwort oder Code ungültig.");
    expect(screen.getByText("Nach mehreren Fehlversuchen wird der Zugang vorübergehend gesperrt.")).toBeInTheDocument();
  });

  it("runs the full login flow and lands on the dashboard with the shell nav", async () => {
    api.fetchAdminMe.mockRejectedValue(new AdminApiError("unauthorized", 401));
    api.adminLogin.mockResolvedValue({ ok: true, pendingToken: "p-1", expiresAt: "2026-09-23T10:05:00.000Z" });
    api.adminLoginTotp.mockResolvedValue({ ok: true, username: "inhaber" });
    renderAdminApp();
    await screen.findByRole("heading", { name: "Admin-Anmeldung" });

    await loginAsOwner();

    await screen.findByRole("heading", { name: "Übersicht" });
    expect(screen.getByRole("link", { name: "Übersicht" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Betrieb" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tickets" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sitzungen" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Protokoll" })).toBeInTheDocument();
    expect(screen.getByText("inhaber · Inhaber")).toBeInTheDocument();
  });

  it("navigates to Betrieb and back via the nav links", async () => {
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    renderAdminApp();
    await screen.findByRole("heading", { name: "Übersicht" });

    fireEvent.click(screen.getByRole("link", { name: "Betrieb" }));
    await screen.findByRole("heading", { name: "Betrieb" });
    expect(await screen.findByRole("heading", { name: "Notstopp" })).toBeInTheDocument();
  });

  it("logout clears the session and returns to the login form", async () => {
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.adminLogout.mockResolvedValue({ ok: true });
    renderAdminApp();
    await screen.findByRole("heading", { name: "Übersicht" });

    fireEvent.click(screen.getByRole("button", { name: "Abmelden" }));
    await screen.findByRole("heading", { name: "Admin-Anmeldung" });
    expect(api.adminLogout).toHaveBeenCalled();
  });

  it("shows a session-expired overlay on a 401 without losing unsaved input in the mounted form (Auftrag §3)", async () => {
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    renderAdminApp();
    await screen.findByRole("heading", { name: "Übersicht" });

    fireEvent.click(screen.getByRole("link", { name: "Betrieb" }));
    await screen.findByRole("heading", { name: "Betrieb" });

    const maintenanceSection = screen.getByRole("heading", { name: "Wartung" }).closest("section") as HTMLElement;
    const messageField = within(maintenanceSection).getByLabelText("Wartungstext") as HTMLTextAreaElement;
    fireEvent.change(messageField, { target: { value: "Wartung heute Nacht ab 22 Uhr" } });
    expect(messageField.value).toBe("Wartung heute Nacht ab 22 Uhr");

    // Eine beliebige Admin-Anfrage antwortet 401 -> Sitzung gilt als abgelaufen.
    api.patchAdminSetting.mockRejectedValueOnce(new AdminApiError("unauthorized", 401));
    fireEvent.change(within(maintenanceSection).getByLabelText("Begründung"), { target: { value: "Testbegründung genug lang" } });
    fireEvent.click(within(maintenanceSection).getByRole("button", { name: "Wartung speichern" }));

    await screen.findByRole("heading", { name: "Sitzung abgelaufen" });
    // Das Formular bleibt im Hintergrund gemountet, der Eingabewert ist nicht verloren.
    expect(messageField.value).toBe("Wartung heute Nacht ab 22 Uhr");

    // Erneute Anmeldung im Overlay führt zurück zu "authenticated", ohne die Seite neu zu laden -
    // die Betrieb-Seite dahinter war die ganze Zeit gemountet, kein erneutes Navigieren nötig.
    api.adminLogin.mockResolvedValue({ ok: true, pendingToken: "p-2", expiresAt: "2026-09-23T10:05:00.000Z" });
    api.adminLoginTotp.mockResolvedValue({ ok: true, username: "inhaber" });
    await loginAsOwner();

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Sitzung abgelaufen" })).not.toBeInTheDocument());
    expect(messageField.value).toBe("Wartung heute Nacht ab 22 Uhr");
  });
});
