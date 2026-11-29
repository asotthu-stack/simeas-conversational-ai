import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { DashboardPage } from "../../../src/admin/routes/DashboardPage";

const api = vi.hoisted(() => ({ fetchAdminOverview: vi.fn(), fetchAdminMe: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

const OVERVIEW = {
  demoState: "normal" as const,
  emergency: null,
  scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false },
  activeSessions: 3,
  ticketsToday: { requested: 5, issued: 4, redeemed: 2, mailFailed: 1, dayRange: { start: "2026-09-23T00:00:00.000Z", end: "2026-09-23T23:59:59.999Z" } },
  minutes: { today: 42, month: 500, limitPerDay: 1000, limitPerMonth: 20000 },
  errorsLast24h: { toolCallsFailed: 2, mailFailed: 1, total: 3, source: "x" },
  costEstimate: { note: "Schätzung", creditsToday: 10, creditsMonth: 200, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
  credits: {
    status: "ok" as const,
    usedCredits: 1000,
    totalCredits: 100_000,
    remainingCredits: 99_000,
    percentRemaining: 99,
    tier: "creator",
    nextResetAt: "2026-10-23T00:00:00.000Z",
    fetchedAt: "2026-09-23T00:00:00.000Z",
    warnPercent: 20,
    blockRemaining: 6500,
  },
};

function renderDashboard() {
  return render(
    <AdminSessionProvider>
      <DashboardPage />
    </AdminSessionProvider>,
  );
}

describe("DashboardPage (Auftrag §4): Kennzahlen, Auto-Refresh mit Pause", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminOverview.mockResolvedValue(OVERVIEW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the operating state and key figures after loading", async () => {
    renderDashboard();
    await screen.findByText("Normal");
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("Angefordert: 5")).toBeInTheDocument();
    expect(screen.getByText("Werkzeugaufrufe fehlgeschlagen: 2")).toBeInTheDocument();
    expect(screen.getByText("Schätzung, keine Garantie.")).toBeInTheDocument();
  });

  it("refreshes automatically every 30 seconds, and stops when paused", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderDashboard();
    await vi.waitFor(() => expect(api.fetchAdminOverview).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.fetchAdminOverview).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Aktualisierung anhalten" }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.fetchAdminOverview).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Aktualisierung fortsetzen" }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.fetchAdminOverview).toHaveBeenCalledTimes(3);
  });

  it("manual refresh works even while paused, and shows a visible last-updated timestamp", async () => {
    renderDashboard();
    await waitFor(() => expect(api.fetchAdminOverview).toHaveBeenCalledTimes(1));
    await screen.findByText(/Zuletzt aktualisiert:/);

    fireEvent.click(screen.getByRole("button", { name: "Aktualisierung anhalten" }));
    fireEvent.click(screen.getByRole("button", { name: "Jetzt aktualisieren" }));
    await waitFor(() => expect(api.fetchAdminOverview).toHaveBeenCalledTimes(2));
  });
});
