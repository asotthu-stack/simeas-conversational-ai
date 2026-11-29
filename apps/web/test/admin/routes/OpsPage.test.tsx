import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApiError } from "../../../src/admin/types";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { ScenarioIdSchema } from "@simeas/shared";
import { OpsPage, SCENARIO_ORDER } from "../../../src/admin/routes/OpsPage";

const api = vi.hoisted(() => ({
  fetchAdminMe: vi.fn(),
  fetchAdminOverview: vi.fn(),
  fetchAdminSettings: vi.fn(),
  patchAdminSetting: vi.fn(),
  postEmergencyStop: vi.fn(),
  postEmergencyStopRelease: vi.fn(),
}));
vi.mock("../../../src/admin/api", () => api);

const sessionApi = vi.hoisted(() => ({ fetchSessionMode: vi.fn() }));
vi.mock("../../../src/demo/session/api", () => sessionApi);

function sessionMode(
  scenarios: Partial<Record<"shop" | "support" | "hotel" | "techsupport" | "emotive", { enabled: boolean; agentConfigured: boolean; languages: { de: boolean; en: boolean } }>> = {},
) {
  return {
    mode: "test" as const,
    ticketing: true,
    maintenance: false,
    maintenanceMessage: "",
    capacityAvailable: true,
    scenarios: {
      shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
      support: { enabled: false, agentConfigured: true, languages: { de: false, en: false } },
      hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      ...scenarios,
    },
  };
}

function overview(overrides: Partial<{ demoState: "normal" | "emergency_stop"; emergency: { reason: string; since: string } | null }> = {}) {
  return {
    demoState: "normal" as const,
    emergency: null,
    scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false },
    activeSessions: 0,
    ticketsToday: { requested: 0, issued: 0, redeemed: 0, mailFailed: 0, dayRange: { start: "a", end: "b" } },
    minutes: { today: 0, month: 0, limitPerDay: 1000, limitPerMonth: 20000 },
    errorsLast24h: { toolCallsFailed: 0, mailFailed: 0, total: 0, source: "x" },
    costEstimate: { note: "n", creditsToday: 0, creditsMonth: 0, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
    credits: { status: "ok" as const, usedCredits: 0, totalCredits: 0, remainingCredits: 0, percentRemaining: null, tier: null, nextResetAt: null, fetchedAt: "a", warnPercent: 20, blockRemaining: 6500 },
    ...overrides,
  };
}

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

function settingsWithScenarios(scenarios: Partial<Record<"shop" | "support" | "hotel" | "techsupport" | "emotive", boolean>>) {
  return {
    settings: SETTINGS.settings.map((entry) => (entry.key === "SCENARIOS_ENABLED" ? { ...entry, value: scenarios } : entry)),
  };
}

function renderOps() {
  return render(
    <AdminSessionProvider>
      <OpsPage />
    </AdminSessionProvider>,
  );
}

describe("OpsPage (Auftrag §5): Laufzeiteinstellungen mit Grenzen, Notstopp-Bestätigung", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminSettings.mockResolvedValue(SETTINGS);
    api.fetchAdminOverview.mockResolvedValue(overview());
    sessionApi.fetchSessionMode.mockResolvedValue(sessionMode());
  });

  it("renders numeric settings with the documented bounds as min/max attributes", async () => {
    renderOps();
    const input = await screen.findByLabelText("Ticket-Budget (Sekunden)");
    expect(input).toHaveAttribute("min", "60");
    expect(input).toHaveAttribute("max", "900");
  });

  it("requires a reason before saving a changed setting, and sends key/value/reason on submit", async () => {
    api.patchAdminSetting.mockResolvedValue({ ok: true, key: "TICKET_BUDGET_SECONDS", oldValue: 900, newValue: 600 });
    renderOps();
    const input = await screen.findByLabelText("Ticket-Budget (Sekunden)");
    const settingsSection = screen.getByRole("heading", { name: "Laufzeiteinstellungen" }).closest("section") as HTMLElement;

    fireEvent.change(input, { target: { value: "600" } });
    // Auftrag E12-04e Punkt 6a: `waitFor` statt einer synchronen Annahme, dass der Klick direkt
    // nach `fireEvent.change` schon auf den (jetzt per `dirty` aktivierten) Button trifft - die
    // eigentliche Ursache des gelegentlichen Fehlschlags war ein Befund in OpsPage.tsx selbst
    // (siehe `useResyncOnReload`, behoben), diese Wartezeile bleibt als zusätzliche Absicherung.
    await waitFor(() => expect(input).toHaveValue(600));
    fireEvent.click(within(settingsSection).getByRole("button", { name: "Einstellungen speichern" }));
    await screen.findByText("Begründung muss mindestens 5 Zeichen haben.");
    expect(api.patchAdminSetting).not.toHaveBeenCalled();

    fireEvent.change(within(settingsSection).getByLabelText("Begründung"), { target: { value: "Budget angepasst nach Rücksprache" } });
    fireEvent.click(within(settingsSection).getByRole("button", { name: "Einstellungen speichern" }));

    await screen.findByText("Einstellungen gespeichert.");
    expect(api.patchAdminSetting).toHaveBeenCalledWith("TICKET_BUDGET_SECONDS", 600, "Budget angepasst nach Rücksprache");
  });

  it("gates the emergency stop behind the switch + typed STOPP confirmation and shows the release button once active", async () => {
    api.postEmergencyStop.mockResolvedValue({ ok: true, terminatedSessions: 2, alreadyActive: false });
    renderOps();
    const emergencySection = (await screen.findByRole("heading", { name: "Notstopp" })).closest("section") as HTMLElement;
    const scoped = within(emergencySection);

    expect(scoped.getByRole("button", { name: "Notstopp jetzt auslösen" })).toBeDisabled();

    fireEvent.change(scoped.getByLabelText("Begründung"), { target: { value: "Sicherheitsvorfall gemeldet" } });
    fireEvent.click(scoped.getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    expect(scoped.getByRole("button", { name: "Notstopp jetzt auslösen" })).toBeDisabled();

    fireEvent.change(scoped.getByLabelText("Zur Bestätigung „STOPP“ eingeben"), { target: { value: "STOPP" } });
    expect(scoped.getByRole("button", { name: "Notstopp jetzt auslösen" })).toBeEnabled();

    api.fetchAdminOverview.mockResolvedValue(overview({ demoState: "emergency_stop", emergency: { reason: "Sicherheitsvorfall gemeldet", since: "2026-09-23T09:00:00.000Z" } }));
    fireEvent.click(scoped.getByRole("button", { name: "Notstopp jetzt auslösen" }));

    await screen.findByText("Notstopp ausgelöst. 2 Sitzungen beendet.");
    expect(api.postEmergencyStop).toHaveBeenCalledWith("Sicherheitsvorfall gemeldet");
    await screen.findByRole("button", { name: "Notstopp aufheben" });
  });

  describe("Szenariofreigaben (Auftrag E8-04c §1)", () => {
    it("shows the stored SCENARIOS_ENABLED value for a scenario with a configured agent", async () => {
      api.fetchAdminSettings.mockResolvedValue(settingsWithScenarios({ shop: true, support: true, hotel: false, techsupport: false }));
      renderOps();
      const checkbox = await screen.findByLabelText("Support-Hotline", { exact: true });
      expect(checkbox).toBeChecked();
    });

    it("disables a scenario checkbox without a configured agent and shows a hint instead of 'folgt'", async () => {
      renderOps();
      const checkbox = await screen.findByLabelText(/Hotel-Rezeption/);
      expect(checkbox).toBeDisabled();
      expect(screen.getByText("Hotel-Rezeption (Agent nicht konfiguriert)")).toBeInTheDocument();
      expect(screen.queryByText("folgt")).not.toBeInTheDocument();
    });

    it("sends all four scenario values in the PATCH body when one scenario changes", async () => {
      api.patchAdminSetting.mockResolvedValue({ ok: true, key: "SCENARIOS_ENABLED", oldValue: {}, newValue: {} });
      renderOps();
      const section = (await screen.findByRole("heading", { name: "Szenariofreigaben" })).closest("section") as HTMLElement;
      const scoped = within(section);

      fireEvent.click(scoped.getByLabelText("Support-Hotline", { exact: true }));
      fireEvent.change(scoped.getByLabelText("Begründung"), { target: { value: "Support-Hotline nach Live-Test freigeben" } });
      fireEvent.click(scoped.getByRole("button", { name: "Szenariofreigaben speichern" }));

      await screen.findByText("Szenariofreigaben gespeichert.");
      expect(api.patchAdminSetting).toHaveBeenCalledWith(
        "SCENARIOS_ENABLED",
        { shop: true, support: true, hotel: false, techsupport: false },
        "Support-Hotline nach Live-Test freigeben",
      );
    });

    it("shows a readable message instead of a raw error when the backend rejects with 400 agent_not_configured", async () => {
      api.patchAdminSetting.mockRejectedValue(new AdminApiError("agent_not_configured", 400));
      renderOps();
      const section = (await screen.findByRole("heading", { name: "Szenariofreigaben" })).closest("section") as HTMLElement;
      const scoped = within(section);

      fireEvent.click(scoped.getByLabelText("Support-Hotline", { exact: true }));
      fireEvent.change(scoped.getByLabelText("Begründung"), { target: { value: "Support-Hotline nach Live-Test freigeben" } });
      fireEvent.click(scoped.getByRole("button", { name: "Szenariofreigaben speichern" }));

      await screen.findByText("Szenario kann nicht freigeschaltet werden: kein Agent konfiguriert.");
    });
  });

  describe("Patientenservice-Schalter (Auftrag E15-07d §2)", () => {
    it("SCENARIO_ORDER enthält jede Kennung aus ScenarioIdSchema genau einmal", () => {
      expect([...SCENARIO_ORDER].sort()).toEqual([...ScenarioIdSchema.options].sort());
      expect(new Set(SCENARIO_ORDER).size).toBe(SCENARIO_ORDER.length);
    });

    it("zeigt fünf Schalter, Patientenservice zuletzt, mit dem gespeicherten Wert", async () => {
      api.fetchAdminSettings.mockResolvedValue(settingsWithScenarios({ shop: true, support: false, hotel: false, techsupport: false, emotive: true }));
      sessionApi.fetchSessionMode.mockResolvedValue(sessionMode({ emotive: { enabled: true, agentConfigured: true, languages: { de: true, en: false } } }));
      renderOps();
      const section = (await screen.findByRole("heading", { name: "Szenariofreigaben" })).closest("section") as HTMLElement;
      const checkbox = await within(section).findByLabelText("Patientenservice", { exact: true });
      expect(checkbox).toBeChecked();
      expect(checkbox).toBeEnabled();
      const labels = within(section).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
      expect(labels).toEqual(["Bestell-Hotline", "Support-Hotline", "Hotel-Rezeption (Agent nicht konfiguriert)", "Technischer Support (Agent nicht konfiguriert)", "Patientenservice"]);
    });

    it("schaltet den Patientenservice ab und sendet die übrigen Werte unverändert mit", async () => {
      api.fetchAdminSettings.mockResolvedValue(settingsWithScenarios({ shop: true, support: true, hotel: false, techsupport: false, emotive: true }));
      sessionApi.fetchSessionMode.mockResolvedValue(sessionMode({ emotive: { enabled: true, agentConfigured: true, languages: { de: true, en: false } } }));
      api.patchAdminSetting.mockResolvedValue({ ok: true, key: "SCENARIOS_ENABLED", oldValue: {}, newValue: {} });
      renderOps();
      const section = (await screen.findByRole("heading", { name: "Szenariofreigaben" })).closest("section") as HTMLElement;
      const scoped = within(section);

      fireEvent.click(await scoped.findByLabelText("Patientenservice", { exact: true }));
      fireEvent.change(scoped.getByLabelText("Begründung"), { target: { value: "Patientenservice vorübergehend abschalten" } });
      fireEvent.click(scoped.getByRole("button", { name: "Szenariofreigaben speichern" }));

      await screen.findByText("Szenariofreigaben gespeichert.");
      expect(api.patchAdminSetting).toHaveBeenCalledWith(
        "SCENARIOS_ENABLED",
        { shop: true, support: true, hotel: false, techsupport: false, emotive: false },
        "Patientenservice vorübergehend abschalten",
      );
    });

    it("ohne konfigurierten Agenten ist der Patientenservice-Schalter gesperrt", async () => {
      renderOps();
      const checkbox = await screen.findByLabelText(/Patientenservice/);
      expect(checkbox).toBeDisabled();
      expect(checkbox).not.toBeChecked();
    });
  });
});
