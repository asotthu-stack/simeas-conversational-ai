import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { FindingsPage } from "../../../src/admin/routes/FindingsPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), fetchFindings: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

const FINDING = {
  id: "f1",
  analysisJobId: "job-1",
  sessionId: "session-123456",
  dimension: "clarity" as const,
  severity: "minor" as const,
  summary: "Antwort war unklar formuliert.",
  suggestion: null,
  sources: [{ sessionId: "session-123456", turnIndex: 3 }],
  status: "open" as const,
  statusReason: null,
  createdAt: "2026-09-23T10:00:00.000Z",
};

function renderPage() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter>
        <FindingsPage />
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("FindingsPage (Auftrag E7-04 §4): Liste mit Filtern", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchFindings.mockResolvedValue({ items: [FINDING], nextCursor: null });
  });

  it("shows findings with dimension, severity and status labels", async () => {
    renderPage();
    const row = (await screen.findByText("Antwort war unklar formuliert.")).closest('[role="row"]') as HTMLElement;
    expect(within(row).getByText("Verständlichkeit")).toBeInTheDocument();
    expect(within(row).getByText("gering")).toBeInTheDocument();
    expect(within(row).getByText("offen")).toBeInTheDocument();
  });

  it("re-queries with the selected filters", async () => {
    renderPage();
    await screen.findByText("Antwort war unklar formuliert.");
    fireEvent.change(screen.getByLabelText("Dimension"), { target: { value: "error_handling" } });
    await vi.waitFor(() => expect(api.fetchFindings).toHaveBeenLastCalledWith(expect.objectContaining({ dimension: "error_handling" })));
  });

  it("shows the empty-state text when there are no findings", async () => {
    api.fetchFindings.mockResolvedValue({ items: [], nextCursor: null });
    renderPage();
    await screen.findByText("Keine Befunde.");
  });
});
