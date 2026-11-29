import { render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { AuditPage } from "../../../src/admin/routes/AuditPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), fetchAdminAudit: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

function renderAudit() {
  return render(
    <AdminSessionProvider>
      <AuditPage />
    </AdminSessionProvider>,
  );
}

describe("AuditPage (Auftrag §8): handelnde Rolle erkennbar, Cursor-Blättern", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
  });

  it("shows owner and agent entries with a distinct, readable role label (Abnahmekriterium: Agentenaktionen erkennbar)", async () => {
    api.fetchAdminAudit.mockResolvedValue({
      entries: [
        { id: "a1", adminUserId: "u1", actorRole: "owner", action: "settings.update", target: "MAINTENANCE_MESSAGE", oldValue: "", newValue: "Wartung", reason: "geplant", createdAt: "2026-09-23T09:00:00.000Z" },
        { id: "a2", adminUserId: "u2", actorRole: "agent", action: "ticket.block", target: "ticket-1", oldValue: null, newValue: null, reason: "Missbrauch", createdAt: "2026-09-23T09:05:00.000Z" },
      ],
      nextCursor: null,
    });
    renderAudit();

    expect(await screen.findByText("Inhaber")).toBeInTheDocument();
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.getByText("settings.update")).toBeInTheDocument();
    expect(screen.getByText("ticket.block")).toBeInTheDocument();
    expect(screen.getByText("Missbrauch")).toBeInTheDocument();
  });

  it("shows the empty-state text when there are no entries", async () => {
    api.fetchAdminAudit.mockResolvedValue({ entries: [], nextCursor: null });
    renderAudit();
    await screen.findByText("Keine Einträge.");
  });

  it("loads the next page via the cursor and appends entries", async () => {
    api.fetchAdminAudit
      .mockResolvedValueOnce({ entries: [{ id: "a1", adminUserId: "u1", actorRole: "owner", action: "settings.update", target: null, oldValue: null, newValue: null, reason: null, createdAt: "2026-09-23T09:00:00.000Z" }], nextCursor: "2026-09-23T09:00:00.000Z" })
      .mockResolvedValueOnce({ entries: [{ id: "a2", adminUserId: "u1", actorRole: "owner", action: "admin.logout", target: null, oldValue: null, newValue: null, reason: null, createdAt: "2026-09-23T08:00:00.000Z" }], nextCursor: null });
    renderAudit();

    await screen.findByText("settings.update");
    fireEvent.click(screen.getByRole("button", { name: "Weitere laden" }));

    await screen.findByText("admin.logout");
    expect(api.fetchAdminAudit).toHaveBeenLastCalledWith({ limit: 50, cursor: "2026-09-23T09:00:00.000Z" });
    expect(screen.queryByRole("button", { name: "Weitere laden" })).not.toBeInTheDocument();
  });
});
