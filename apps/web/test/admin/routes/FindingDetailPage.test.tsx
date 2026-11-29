import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { FindingDetailPage } from "../../../src/admin/routes/FindingDetailPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), fetchFindingDetail: vi.fn(), updateFindingStatus: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

const FINDING = {
  id: "f1",
  analysisJobId: "job-1",
  sessionId: "session-123456",
  dimension: "clarity" as const,
  severity: "minor" as const,
  summary: "Antwort war unklar formuliert.",
  suggestion: "Kürzere Sätze verwenden.",
  sources: [{ sessionId: "session-123456", turnIndex: 3 }],
  status: "open" as const,
  statusReason: null,
  createdAt: "2026-09-23T10:00:00.000Z",
};

function renderDetail() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter initialEntries={["/admin/befunde/f1"]}>
        <Routes>
          <Route path="/admin/befunde/:id" element={<FindingDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("FindingDetailPage (Auftrag E7-04 §4): Quellenstelle, Statuspflege mit Begründung", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchFindingDetail.mockResolvedValue(FINDING);
  });

  it("shows the finding, suggestion and its source location", async () => {
    renderDetail();
    await screen.findByText("Antwort war unklar formuliert.");
    expect(screen.getByText(/Kürzere Sätze verwenden/)).toBeInTheDocument();
    expect(screen.getByText(/Turn 3/)).toBeInTheDocument();
  });

  it("requires a reason before saving a status change", async () => {
    renderDetail();
    await screen.findByText("Antwort war unklar formuliert.");
    fireEvent.change(screen.getByLabelText("Neuer Status"), { target: { value: "accepted" } });
    fireEvent.click(screen.getByRole("button", { name: "Status speichern" }));
    expect(await screen.findByText("Begründung muss mindestens 5 Zeichen haben.")).toBeInTheDocument();
    expect(api.updateFindingStatus).not.toHaveBeenCalled();
  });

  it("saves the new status with the reason", async () => {
    api.updateFindingStatus.mockResolvedValue({ ok: true });
    renderDetail();
    await screen.findByText("Antwort war unklar formuliert.");
    fireEvent.change(screen.getByLabelText("Neuer Status"), { target: { value: "accepted" } });
    fireEvent.change(screen.getByLabelText("Begründung"), { target: { value: "Befund nachvollziehbar." } });
    fireEvent.click(screen.getByRole("button", { name: "Status speichern" }));

    await screen.findByText("Status gespeichert.");
    expect(api.updateFindingStatus).toHaveBeenCalledWith("f1", "accepted", "Befund nachvollziehbar.");
  });
});
