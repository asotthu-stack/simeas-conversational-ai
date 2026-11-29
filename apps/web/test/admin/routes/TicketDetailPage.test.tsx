import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { TicketDetailPage } from "../../../src/admin/routes/TicketDetailPage";
import { AdminApiError } from "../../../src/admin/types";

const api = vi.hoisted(() => ({
  fetchAdminMe: vi.fn(),
  fetchAdminTicketDetail: vi.fn(),
  blockTicket: vi.fn(),
  unblockTicket: vi.fn(),
  resendTicket: vi.fn(),
  extendTicket: vi.fn(),
  createTicketException: vi.fn(),
  setDisposableOverride: vi.fn(),
}));
vi.mock("../../../src/admin/api", () => api);

const TICKET = {
  id: "ticket-1",
  email: "visitor@example.org",
  issuedAt: "2026-09-23T08:00:00.000Z",
  expiresAt: "2026-09-24T08:00:00.000Z",
  budgetSeconds: 900,
  consumedSeconds: 0,
  state: "issued" as const,
  mailState: "sent",
  mailError: null,
  resendCount: 0,
  attemptsFailed: 0,
  blockedReason: null,
  adminExtended: false,
};

function renderDetail() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter initialEntries={["/admin/tickets/ticket-1"]}>
        <Routes>
          <Route path="/admin/tickets/:id" element={<TicketDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("TicketDetailPage (Auftrag §6): Aktionen mit Begründung, Rückmeldung", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminTicketDetail.mockResolvedValue(TICKET);
  });

  it("shows a not-found notice for a missing ticket", async () => {
    api.fetchAdminTicketDetail.mockRejectedValue(new AdminApiError("not_found", 404));
    renderDetail();
    await screen.findByText("Ticket nicht gefunden.");
  });

  it("disables Sperren for an already-blocked ticket and Entsperren for a non-blocked one", async () => {
    renderDetail();
    await screen.findByText(/visitor@example.org/);
    expect(screen.getByRole("button", { name: "Sperren" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Entsperren" })).toBeDisabled();
  });

  it("requires a reason before blocking, then sends it and shows the confirmation", async () => {
    api.blockTicket.mockResolvedValue({ ok: true });
    api.fetchAdminTicketDetail.mockResolvedValueOnce(TICKET).mockResolvedValueOnce({ ...TICKET, state: "blocked", blockedReason: "Missbrauch gemeldet" });
    renderDetail();
    await screen.findByText(/visitor@example.org/);

    fireEvent.click(screen.getByRole("button", { name: "Sperren" }));
    expect(api.blockTicket).not.toHaveBeenCalled();
    expect(screen.getByText("Begründung muss mindestens 5 Zeichen haben.")).toBeInTheDocument();

    const detailSection = screen.getByText(/visitor@example.org/).closest("section") as HTMLElement;
    fireEvent.change(within(detailSection).getByLabelText("Begründung"), { target: { value: "Missbrauch gemeldet" } });
    fireEvent.click(screen.getByRole("button", { name: "Sperren" }));

    await screen.findByText("Ticket gesperrt.");
    expect(api.blockTicket).toHaveBeenCalledWith("ticket-1", "Missbrauch gemeldet");
  });

  it("maps the already_blocked conflict to a readable message", async () => {
    api.blockTicket.mockRejectedValue(new AdminApiError("already_blocked", 409));
    renderDetail();
    await screen.findByText(/visitor@example.org/);

    const detailSection = screen.getByText(/visitor@example.org/).closest("section") as HTMLElement;
    fireEvent.change(within(detailSection).getByLabelText("Begründung"), { target: { value: "erneuter Versuch" } });
    fireEvent.click(screen.getByRole("button", { name: "Sperren" }));

    await screen.findByText("Ticket ist bereits gesperrt.");
  });
});
