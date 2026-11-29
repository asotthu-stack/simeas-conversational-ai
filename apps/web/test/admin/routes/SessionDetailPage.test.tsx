import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { SessionDetailPage } from "../../../src/admin/routes/SessionDetailPage";

const api = vi.hoisted(() => ({ fetchAdminMe: vi.fn(), fetchAdminSessionDetail: vi.fn(), fetchAdminTranscript: vi.fn(), fetchFindings: vi.fn() }));
vi.mock("../../../src/admin/api", () => api);

const SESSION = {
  id: "session-1",
  env: "test",
  scenario: "shop",
  mode: "live",
  state: "ended",
  budgetSeconds: 900,
  startedAt: "2026-09-23T09:00:00.000Z",
  endedAt: "2026-09-23T09:10:00.000Z",
  reservedUntil: null,
  elevenlabsDurationSecs: 600,
  elevenlabsCostCredits: 120,
  ticketEmailMasked: "a***@example.org",
  events: [],
  clientEvents: [],
  callReport: null,
};

function renderDetail() {
  return render(
    <AdminSessionProvider>
      <MemoryRouter initialEntries={["/admin/sitzungen/session-1"]}>
        <Routes>
          <Route path="/admin/sitzungen/:id" element={<SessionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AdminSessionProvider>,
  );
}

describe("SessionDetailPage Transkriptbereich (Auftrag E7-04 §1): nur mit Einwilligung/Frist, nicht vertrauenswürdig gerendert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminSessionDetail.mockResolvedValue(SESSION);
    api.fetchFindings.mockResolvedValue({ items: [], nextCursor: null });
  });

  it("shows a clear notice when there is no consent", async () => {
    api.fetchAdminTranscript.mockResolvedValue({ status: "no_consent", transcript: null, toolLogs: [], deletedAt: null });
    renderDetail();
    await screen.findByText("Keine Einwilligung zur Qualitätsanalyse für diese Sitzung.");
  });

  it("shows a clear notice with the deletion date once the retention window has expired", async () => {
    api.fetchAdminTranscript.mockResolvedValue({ status: "deleted", transcript: null, toolLogs: [], deletedAt: "2026-10-23T10:00:00.000Z" });
    renderDetail();
    expect(await screen.findByText(/Frist abgelaufen, gelöscht am/)).toBeInTheDocument();
  });

  it("renders turns with speaker/timestamp, embeds tool calls at the right turn, and renders HTML-looking content as plain text (never interpreted)", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: {
        content: [
          { role: "user", message: "<img src=x onerror=alert(1)> Ich brauche zwei Stühle.", timestamp: "0" },
          { role: "agent", message: "Ich prüfe den Bestand.", timestamp: "3", tool_calls: { tool_name: "shop_check_stock" }, tool_results: { available: 3 } },
        ],
        language: "de",
        deleteAfter: "2026-10-23T10:00:00.000Z",
      },
      toolLogs: [{ id: "log-1", toolName: "shop_check_stock", requestJson: { query: "Stuhl" }, responseJson: { available: 3 }, durationMs: 312, createdAt: "2026-09-23T09:00:03.000Z" }],
      deletedAt: null,
    });
    renderDetail();

    await screen.findByText("Agent");
    // Die eingebettete Anweisung/HTML-ähnlicher Text erscheint nur als Text (kein <img> im DOM) -
    // Transkriptinhalte sind nicht vertrauenswürdig (CLAUDE.md Regel 6) und werden nie interpretiert.
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();

    fireEvent.click(screen.getByText("Werkzeugaufruf anzeigen"));
    expect(screen.getAllByText(/shop_check_stock/).length).toBeGreaterThanOrEqual(1);

    // Separates, redigiertes Werkzeugprotokoll unterhalb des Transkripts.
    expect(screen.getByText("Werkzeugprotokoll")).toBeInTheDocument();
    // Dauer je Werkzeugaufruf (Auftrag E8-10 §5, Befund A-06).
    expect(screen.getByText("312 ms")).toBeInTheDocument();
  });

  it("shows '–' for a tool call without a matched duration (Auftrag E8-10 §5, Befund A-06)", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: { content: [], language: "de", deleteAfter: "2026-10-23T10:00:00.000Z" },
      toolLogs: [{ id: "log-1", toolName: "shop_check_stock", requestJson: {}, responseJson: {}, durationMs: null, createdAt: "2026-09-23T09:00:03.000Z" }],
      deletedAt: null,
    });
    renderDetail();
    await screen.findByText("Werkzeugprotokoll");
    const toolLogTable = screen.getByRole("table", { name: "Werkzeugprotokoll" });
    expect(within(toolLogTable).getByText("–")).toBeInTheDocument();
  });

  it("filters turns via the in-transcript search box", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: {
        content: [
          { role: "user", message: "Ich brauche zwei Stühle.", timestamp: "0" },
          { role: "agent", message: "Gerne, ich zeige Ihnen passende Modelle.", timestamp: "2" },
        ],
        language: "de",
        deleteAfter: "2026-10-23T10:00:00.000Z",
      },
      toolLogs: [],
      deletedAt: null,
    });
    renderDetail();
    await screen.findByText(/zwei Stühle/);
    expect(screen.getByText(/passende Modelle/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Im Transkript suchen"), { target: { value: "Modelle" } });
    expect(screen.queryByText(/zwei Stühle/)).not.toBeInTheDocument();
    expect(screen.getByText(/passende Modelle/)).toBeInTheDocument();
  });

  it("marks a turn whose tool result reports is_error/abandoned as system-terminated (Auftrag E8-12 §7, B-04)", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: {
        content: [
          { role: "user", message: "Wie lange dauert", timestamp: "38" },
          { role: "agent", message: "Auf Wiederhören!", timestamp: "39", tool_calls: { tool_name: "end_call" }, tool_results: { is_error: true, result: "Tool execution was abandoned due to user input" } },
        ],
        language: "de",
        deleteAfter: "2026-10-23T10:00:00.000Z",
      },
      toolLogs: [],
      deletedAt: null,
    });
    renderDetail();
    await screen.findByText("Gespräch vom System beendet, während der Anrufer sprach.");
  });

  it("does not show the abandoned notice for a turn without an is_error tool result", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: {
        content: [{ role: "agent", message: "Alles erledigt.", timestamp: "10", tool_calls: { tool_name: "end_call" }, tool_results: { is_error: false } }],
        language: "de",
        deleteAfter: "2026-10-23T10:00:00.000Z",
      },
      toolLogs: [],
      deletedAt: null,
    });
    renderDetail();
    await screen.findByText("Alles erledigt.");
    expect(screen.queryByText("Gespräch vom System beendet, während der Anrufer sprach.")).not.toBeInTheDocument();
  });

  it("hides audio tags like [slow]/[happy] anywhere in an agent turn, same cleanup as the demo view (Auftrag E8-12 §7, B-06; E15-07c §1)", async () => {
    api.fetchAdminTranscript.mockResolvedValue({
      status: "available",
      transcript: {
        content: [{ role: "agent", message: "[slow] [warm] Guten Tag, [happy] wie kann ich helfen?", timestamp: "0" }],
        language: "de",
        deleteAfter: "2026-10-23T10:00:00.000Z",
      },
      toolLogs: [],
      deletedAt: null,
    });
    renderDetail();
    await screen.findByText("Guten Tag, wie kann ich helfen?");
    expect(screen.queryByText(/\[slow\]|\[happy\]/)).not.toBeInTheDocument();
  });
});

describe("SessionDetailPage Rolle (Auftrag E8-10 §3, Befund A-03)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminTranscript.mockResolvedValue({ status: "no_consent", transcript: null, toolLogs: [], deletedAt: null });
    api.fetchFindings.mockResolvedValue({ items: [], nextCursor: null });
  });

  it("shows the resolved role label next to the scenario when the session has a selected role", async () => {
    api.fetchAdminSessionDetail.mockResolvedValue({ ...SESSION, scenario: "hotel", selectedRoleId: "HT-G301", roleLabel: "Anna Seidel (HT-G301)" });
    renderDetail();
    await screen.findByText("Rolle: Anna Seidel (HT-G301)");
  });

  it("shows no role line for a session without a selected role (e.g. shop)", async () => {
    api.fetchAdminSessionDetail.mockResolvedValue({ ...SESSION, selectedRoleId: null, roleLabel: null });
    renderDetail();
    await screen.findByText(SESSION.id);
    expect(screen.queryByText(/^Rolle:/)).not.toBeInTheDocument();
  });
});

describe("SessionDetailPage Bewertungsmatrix (Auftrag E8-10 §4, Befund A-04)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchAdminTranscript.mockResolvedValue({ status: "no_consent", transcript: null, toolLogs: [], deletedAt: null });
  });

  it("shows all six criteria as nicht beurteilbar without a matching analysis finding", async () => {
    api.fetchAdminSessionDetail.mockResolvedValue({ ...SESSION, scenario: "hotel" });
    api.fetchFindings.mockResolvedValue({ items: [], nextCursor: null });
    renderDetail();

    await screen.findByText("Bewertungsmatrix");
    expect(screen.getByText("Anliegen erfasst")).toBeInTheDocument();
    expect(screen.getAllByText("Nicht beurteilbar")).toHaveLength(6);
  });

  it("shows bestanden with the transcript/tool-call reference once a matching analysis finding exists", async () => {
    api.fetchAdminSessionDetail.mockResolvedValue({ ...SESSION, scenario: "hotel" });
    api.fetchFindings.mockResolvedValue({
      items: [
        {
          id: "f1",
          analysisJobId: "j1",
          sessionId: SESSION.id,
          dimension: "consent_respected",
          severity: "info",
          summary: "Buchung erst nach Ja ausgelöst.",
          suggestion: null,
          sources: [{ sessionId: SESSION.id, turnIndex: 7 }],
          status: "open",
          statusReason: null,
          criterionResult: "bestanden",
          createdAt: "2026-09-27T10:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
    renderDetail();

    await screen.findByText("Bewertungsmatrix");
    expect(screen.getByText("Bestanden")).toBeInTheDocument();
    expect(screen.getByText("Redebeitrag 7")).toBeInTheDocument();
    expect(screen.getAllByText("Nicht beurteilbar")).toHaveLength(5);
  });

  it("hides the section for a scenario without a quality matrix entry", async () => {
    api.fetchAdminSessionDetail.mockResolvedValue({ ...SESSION, scenario: "unbekannt" });
    api.fetchFindings.mockResolvedValue({ items: [], nextCursor: null });
    renderDetail();

    await screen.findByText(SESSION.id);
    expect(screen.queryByText("Bewertungsmatrix")).not.toBeInTheDocument();
  });
});
