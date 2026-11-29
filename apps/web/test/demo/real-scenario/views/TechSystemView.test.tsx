import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TechSystemView } from "../../../../src/demo/real-scenario/views/TechSystemView";
import { EMPTY_TECH_DATA, type TechScenarioData } from "../../../../src/demo/real-scenario/techsupport/types";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

const relocateTechNode = vi.fn();
vi.mock("../../../../src/demo/session/api", () => ({
  relocateTechNode: (...args: unknown[]) => relocateTechNode(...args),
}));

function emptyState() {
  return { role: null, devices: [] as never[], diagnostics: [] as never[], diagnosisState: "unexamined" as const, actions: [] as never[], tickets: [] as never[], outbox: [] as never[], t0Date: null };
}

const MIRA_DIAGNOSED: TechScenarioData = {
  ...EMPTY_TECH_DATA,
  tech: {
    ...emptyState(),
    devices: [
      { deviceId: "H1-5011", kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 },
      { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 18, location: "Arbeitszimmer", version: 1 },
    ],
    diagnostics: [{ diagnosticId: "TS-D1", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }],
    diagnosisState: "diagnosed",
  },
};

const EVA_HUB_ONLY: TechScenarioData = {
  ...EMPTY_TECH_DATA,
  tech: {
    ...emptyState(),
    devices: [{ deviceId: "H1-5031", kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 }],
    diagnostics: [{ diagnosticId: "TS-D3", deviceId: "H1-5031", testType: "connection", code: "SIM-U03", values: { lokal: "erreichbar", extern: "ausgefallen" }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }],
    diagnosisState: "escalated",
  },
};

function renderView(scenarioData: TechScenarioData, overrides: Record<string, unknown> = {}) {
  render(
    <RealScenarioSessionContextForTest overrides={{ scenario: "techsupport", scenarioData, phase: "active", session: { sessionId: "sess-1", sessionToken: "token-1" }, ...overrides }}>
      <TechSystemView />
    </RealScenarioSessionContextForTest>,
  );
}

describe("TechSystemView (Auftrag E8-06 §2)", () => {
  beforeEach(() => {
    relocateTechNode.mockReset();
  });

  it("shows an empty-context hint before any state has ever loaded", () => {
    renderView(EMPTY_TECH_DATA);
    expect(screen.getByText("Noch kein Gerätekontext geladen.")).toBeInTheDocument();
  });

  it("shows both device cards, the signal reading tagged 'Simulation', and an enabled relocate button once the latest finding is SIM-W01 in an active session", () => {
    renderView(MIRA_DIAGNOSED);
    expect(screen.getByText(/Hub H1 · H1-5011/)).toBeInTheDocument();
    expect(screen.getByText(/Knoten N1 · N1-5012/)).toBeInTheDocument();
    expect(screen.getByText("18 Mbit/s")).toBeInTheDocument();
    expect(screen.getAllByText("Simulation").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Standort im Simulator ändern" })).toBeEnabled();
  });

  it("disables the relocate button outside an active session even with SIM-W01", () => {
    renderView(MIRA_DIAGNOSED, { phase: "afterCall" });
    expect(screen.getByRole("button", { name: "Standort im Simulator ändern" })).toBeDisabled();
  });

  it("disables the relocate button with a hint before any diagnosis has run", () => {
    const undiagnosed: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), devices: MIRA_DIAGNOSED.tech!.devices, diagnostics: [], diagnosisState: "unexamined" } };
    renderView(undiagnosed);
    expect(screen.getByRole("button", { name: "Standort im Simulator ändern" })).toBeDisabled();
    expect(screen.getByText("Erst nach einer Diagnose mit schwachem Signal möglich.")).toBeInTheDocument();
  });

  it("shows no node card and no relocate button for a hub-only role, but still colors the connection", () => {
    renderView(EVA_HUB_ONLY);
    expect(screen.getByText("Internet-Anbindung")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Standort im Simulator ändern" })).not.toBeInTheDocument();
  });

  it("on click calls the relocate route with the session's bearer token and shows the success hint", async () => {
    relocateTechNode.mockResolvedValue({ ok: true, device: { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 72, location: "Wohnzimmer, näher am Hub", version: 2 } });
    renderView(MIRA_DIAGNOSED);
    fireEvent.click(screen.getByRole("button", { name: "Standort im Simulator ändern" }));
    await waitFor(() => expect(screen.getByText("Standort geändert – sagen Sie Alex Bescheid, damit er nachmisst.")).toBeInTheDocument());
    expect(relocateTechNode).toHaveBeenCalledWith("sess-1", "token-1");
    expect(relocateTechNode).toHaveBeenCalledTimes(1);
  });

  it("shows the backend's message inline on a 409 rejection", async () => {
    relocateTechNode.mockResolvedValue({ ok: false, message: "Für diese Rolle ist aktuell kein Standortwechsel möglich." });
    renderView(MIRA_DIAGNOSED);
    fireEvent.click(screen.getByRole("button", { name: "Standort im Simulator ändern" }));
    await waitFor(() => expect(screen.getByText("Für diese Rolle ist aktuell kein Standortwechsel möglich.")).toBeInTheDocument());
  });

  it("a double click while the call is in flight triggers only one request", async () => {
    let resolveCall: (value: { ok: true; device: never }) => void = () => {};
    relocateTechNode.mockReturnValue(new Promise((resolve) => (resolveCall = resolve)));
    renderView(MIRA_DIAGNOSED);
    const button = screen.getByRole("button", { name: "Standort im Simulator ändern" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(relocateTechNode).toHaveBeenCalledTimes(1);
    resolveCall({ ok: true, device: { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 72, location: "Wohnzimmer, näher am Hub", version: 2 } as never });
    await waitFor(() => expect(screen.getByText(/Standort geändert/)).toBeInTheDocument());
  });
});
