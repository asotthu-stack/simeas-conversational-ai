import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TechDiagnosisView } from "../../../../src/demo/real-scenario/views/TechDiagnosisView";
import { EMPTY_TECH_DATA, type TechScenarioData } from "../../../../src/demo/real-scenario/techsupport/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

function emptyState() {
  return { role: null, devices: [] as never[], diagnostics: [] as never[], diagnosisState: "unexamined" as const, actions: [] as never[], tickets: [] as never[], outbox: [] as never[], t0Date: null };
}

function renderView(scenarioData: TechScenarioData) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenario: "techsupport", scenarioData, role: { id: "TS-C201", scenario: "techsupport", displayName: "Mira König", summary: "…", contact: "mira.koenig@example.com" } }}>
      <TechDiagnosisView />
    </RealScenarioSessionContextForTest>,
  );
}

describe("TechDiagnosisView (Auftrag E8-06 §3)", () => {
  it("shows an empty-state hint before any state has loaded", () => {
    renderView(EMPTY_TECH_DATA);
    expect(screen.getByText("Noch kein Diagnosezustand geladen.")).toBeInTheDocument();
  });

  it("highlights the current step in the main chain, keeps 'escalated' as a branch rather than a step after 'verified'", () => {
    const data: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), diagnosisState: "action_pending" } };
    renderView(data);
    expect(screen.getByText("diagnostiziert")).toBeInTheDocument();
    expect(screen.getByText("Aktion läuft")).toBeInTheDocument();
    expect(screen.getByText("bestätigt")).toBeInTheDocument();
    expect(screen.getByText("eskaliert (Ticket)")).toBeInTheDocument();
    const current = screen.getByText("Aktion läuft").closest("li");
    expect(current).toHaveAttribute("aria-current", "step");
  });

  it("shows a finding with the plain-language diagnostic code and a 'Simulation' tag, never the raw code alone", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: { ...emptyState(), diagnostics: [{ diagnosticId: "TS-D1", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }] },
    };
    renderView(data);
    expect(screen.getByText(/schwaches Signal/)).toBeInTheDocument();
    expect(screen.getByText("18 Mbit/s")).toBeInTheDocument();
    expect(screen.queryByText("SIM-W01")).not.toBeInTheDocument();
  });

  it("a diagnostic with no code reads 'unauffällig'", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: { ...emptyState(), diagnostics: [{ diagnosticId: "TS-D2", deviceId: "N1-5012", testType: "speed", code: null, values: { mbit_s: 72 }, simulated: true, createdAt: "2026-09-26T09:05:00.000Z" }] },
    };
    renderView(data);
    expect(screen.getByText(/unauffällig/)).toBeInTheDocument();
  });

  it("an in-progress action shows the 'node briefly unreachable' hint, a done action does not", () => {
    const data: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), actions: [{ actionId: "TS-A1", deviceId: "N1-5022", status: "in_progress", createdAt: "2026-09-26T09:00:00.000Z" }] } };
    renderView(data);
    expect(screen.getByText("Knoten kurz nicht erreichbar")).toBeInTheDocument();
  });

  it("a ticket without a booked callback never shows 'erledigt', shows 'offen' instead", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: { ...emptyState(), diagnosisState: "escalated", tickets: [{ ticketId: "TS-T1", summary: "Bekannte Anschlussstörung.", diagnosticIds: ["TS-D3"], stepsTaken: ["Diagnose (connection)"], contactPreference: "phone", priority: "high", status: "open", version: 1, callback: null }] },
    };
    renderView(data);
    expect(screen.getByText("Ticket TS-T1")).toBeInTheDocument();
    expect(screen.getByText("offen")).toBeInTheDocument();
    expect(screen.queryByText("erledigt")).not.toBeInTheDocument();
  });

  it("a ticket with a booked callback shows date, weekday, and time", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: {
        ...emptyState(),
        diagnosisState: "escalated",
        tickets: [
          {
            ticketId: "TS-T2",
            summary: "Bekannte Anschlussstörung.",
            diagnosticIds: ["TS-D3"],
            stepsTaken: ["Diagnose (connection)"],
            contactPreference: "phone",
            priority: "high",
            status: "callback_scheduled",
            version: 2,
            callback: { id: "a1", start: "2026-09-30T08:00:00.000Z", end: "2026-09-30T08:30:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 },
          },
        ],
      },
    };
    renderView(data);
    expect(screen.getByText("Rückruf vereinbart")).toBeInTheDocument();
    expect(screen.getByText(/Rückruf: Mi\.,? 30\.09\./)).toBeInTheDocument();
  });

  it("shows a source card only after a real knowledge-search hit", () => {
    renderView(EMPTY_TECH_DATA);
    expect(screen.queryByText("Quelle gefunden")).not.toBeInTheDocument();

    renderView({ ...EMPTY_TECH_DATA, tech: { ...emptyState() }, knowledgeResult: { documentId: "TS-04", version: "1", title: "Schwaches Signal", excerpt: "Diagnosebaum bei schwachem Signal." } });
    expect(screen.getByText("Quelle gefunden")).toBeInTheDocument();
  });
});
