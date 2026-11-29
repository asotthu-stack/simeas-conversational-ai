import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { AnalysisPage } from "../../../src/admin/routes/AnalysisPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), fetchAnalysisJobs: vi.fn(), createAnalysisJob: vi.fn(), cancelAnalysisJob: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

const JOB = {
  id: "job-1",
  sessionIds: ["s1", "s2"],
  kind: "session_quality",
  dimensions: ["clarity", "tool_usage"] as const,
  promptHint: null,
  requestedByRole: "owner" as const,
  state: "queued" as const,
  claimedAt: null,
  finishedAt: null,
  error: null,
  createdAt: "2026-09-23T10:00:00.000Z",
};

function renderPage() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter>
        <AnalysisPage />
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("AnalysisPage (Auftrag E7-04 §3): Analyseauftrag anlegen, Zustand sichtbar, abbrechen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAnalysisJobs.mockResolvedValue({ items: [JOB], nextCursor: null });
  });

  it("requires at least one session id and one dimension before creating a job", async () => {
    renderPage();
    await screen.findByText("Qualitätsbereich");
    fireEvent.click(screen.getByRole("button", { name: "Auftrag anlegen" }));
    expect(await screen.findByText("Mindestens eine Sitzungs-ID und eine Dimension erforderlich.")).toBeInTheDocument();
    expect(api.createAnalysisJob).not.toHaveBeenCalled();
  });

  it("creates a job with the checked dimensions and the entered session ids", async () => {
    api.createAnalysisJob.mockResolvedValue({ ok: true, id: "job-2" });
    renderPage();
    await screen.findByText("Qualitätsbereich");

    fireEvent.change(screen.getByLabelText("Sitzungs-IDs (eine pro Zeile oder durch Komma getrennt)"), { target: { value: "s1, s2" } });
    fireEvent.click(screen.getByLabelText("Verständlichkeit"));
    fireEvent.click(screen.getByLabelText("Korrekte Werkzeugnutzung"));
    fireEvent.click(screen.getByRole("button", { name: "Auftrag anlegen" }));

    await screen.findByText("Analyseauftrag angelegt.");
    expect(api.createAnalysisJob).toHaveBeenCalledWith({ sessionIds: ["s1", "s2"], dimensions: ["clarity", "tool_usage"], kind: "session_quality", promptHint: undefined });
  });

  it("lists jobs with a state badge and links to the detail page", async () => {
    renderPage();
    await screen.findByText("wartend");
    expect(screen.getByRole("link", { name: "Details ansehen" })).toHaveAttribute("href", "/admin/qualitaet/job-1");
  });

  it("cancelling a queued job requires a reason and calls the API", async () => {
    api.cancelAnalysisJob.mockResolvedValue({ ok: true });
    renderPage();
    await screen.findByText("wartend");

    const listSection = screen.getByText("Aufträge").closest("section") as HTMLElement;
    fireEvent.click(within(listSection).getByRole("button", { name: "Abbrechen" }));
    expect(api.cancelAnalysisJob).not.toHaveBeenCalled();

    fireEvent.change(within(listSection).getByLabelText("Begründung"), { target: { value: "Sitzung war ein Testlauf" } });
    fireEvent.click(within(listSection).getByRole("button", { name: "Abbrechen" }));

    await vi.waitFor(() => expect(api.cancelAnalysisJob).toHaveBeenCalledWith("job-1", "Sitzung war ein Testlauf"));
  });

  it("does not offer a cancel button for a finished job", async () => {
    api.fetchAnalysisJobs.mockResolvedValue({ items: [{ ...JOB, state: "done" }], nextCursor: null });
    renderPage();
    await screen.findByText("erledigt");
    const listSection = screen.getByText("Aufträge").closest("section") as HTMLElement;
    expect(within(listSection).queryByRole("button", { name: "Abbrechen" })).not.toBeInTheDocument();
  });
});
