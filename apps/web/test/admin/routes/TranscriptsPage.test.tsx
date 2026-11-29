import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { TranscriptsPage } from "../../../src/admin/routes/TranscriptsPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), searchAdminTranscripts: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

function renderPage() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter>
        <TranscriptsPage />
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("TranscriptsPage (Auftrag E7-04 §2): Volltextsuche über Gespräche", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
  });

  it("shows a validation error for a search term shorter than 2 characters without calling the API", async () => {
    renderPage();
    await screen.findByText("Gespräche");
    fireEvent.change(screen.getByLabelText("Suchbegriff"), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));
    expect(await screen.findByText("Suchbegriff braucht mindestens 2 Zeichen.")).toBeInTheDocument();
    expect(api.searchAdminTranscripts).not.toHaveBeenCalled();
  });

  it("renders results with snippet and findings count, and passes onlyWithFindings through", async () => {
    api.searchAdminTranscripts.mockResolvedValue({
      items: [{ sessionId: "s1", scenario: "shop", createdAt: "2026-09-23T10:00:00.000Z", snippet: "…zwei Stühle bestellen…", findingsCount: 2 }],
    });
    renderPage();
    await screen.findByText("Gespräche");

    fireEvent.change(screen.getByLabelText("Suchbegriff"), { target: { value: "stühle" } });
    fireEvent.click(screen.getByLabelText("Nur Gespräche mit Befunden"));
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));

    await screen.findByText(/zwei Stühle bestellen/);
    expect(screen.getByText(/2 Befund/)).toBeInTheDocument();
    expect(api.searchAdminTranscripts).toHaveBeenCalledWith(expect.objectContaining({ q: "stühle", onlyWithFindings: true }));
  });

  it("shows the empty-state text when there are no matches", async () => {
    api.searchAdminTranscripts.mockResolvedValue({ items: [] });
    renderPage();
    await screen.findByText("Gespräche");
    fireEvent.change(screen.getByLabelText("Suchbegriff"), { target: { value: "unbekannt" } });
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));
    await screen.findByText("Keine Treffer.");
  });
});
