import type { WorkflowEvent } from "@simeas/shared";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ScenarioResultSummary } from "../../../../src/demo/real-scenario/components/ScenarioResultSummary";
import { RealScenarioSessionContextForTest } from "./testHarness";
import type { ScenarioDefinition } from "../../../../src/demo/real-scenario/types";

const EVENT_BASE = { sessionId: "s", toolCallId: "tc", executionId: "ex", workflowVersion: "v1", attempt: 0, timestamp: "2026-01-01T00:00:00Z", display: {} };

const EVENTS: WorkflowEvent[] = [
  { ...EVENT_BASE, eventId: "e1", stepId: "context_read", sequence: 1, status: "succeeded" },
  { ...EVENT_BASE, eventId: "e2", stepId: "action_requested", sequence: 2, status: "requested" },
  { ...EVENT_BASE, eventId: "e3", stepId: "action_confirm", sequence: 3, status: "failed" },
];

const DEFINITION: ScenarioDefinition = {
  scenario: "support",
  tabs: [
    { id: "cases", labelKey: "realScenario.tabs.support.cases", View: () => null },
    { id: "appointments", labelKey: "realScenario.tabs.support.appointments", View: () => null },
  ],
};

function renderSummary(definition: ScenarioDefinition, overrides: Parameters<typeof RealScenarioSessionContextForTest>[0]["overrides"] = {}, compact = false) {
  render(
    <MemoryRouter>
      <RealScenarioSessionContextForTest overrides={overrides}>
        <ScenarioResultSummary definition={definition} compact={compact} />
      </RealScenarioSessionContextForTest>
    </MemoryRouter>,
  );
}

describe("ScenarioResultSummary (Auftrag E8-02 §4)", () => {
  it("weist gesicherte Ergebnisse, offene Anfragen und fehlgeschlagene Schritte getrennt aus (default mapper)", () => {
    renderSummary(DEFINITION, { events: EVENTS });

    expect(screen.getByRole("heading", { name: "Gesichert" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Offen" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Fehlgeschlagen" })).toBeInTheDocument();
    // Je ein Ereignis in jedem Korb (succeeded/requested/failed) - keine Vermischung, keine Leertexte.
    expect(screen.queryByText("Noch nichts bestätigt.")).not.toBeInTheDocument();
    expect(screen.queryByText("Keine offenen Anfragen.")).not.toBeInTheDocument();
    expect(screen.queryByText("Keine fehlgeschlagenen Schritte.")).not.toBeInTheDocument();
  });

  it("zeigt den Leerzustand je Korb, wenn keine Ereignisse vorliegen", () => {
    renderSummary(DEFINITION, { events: [] });
    expect(screen.getByText("Noch nichts bestätigt.")).toBeInTheDocument();
    expect(screen.getByText("Keine offenen Anfragen.")).toBeInTheDocument();
    expect(screen.getByText("Keine fehlgeschlagenen Schritte.")).toBeInTheDocument();
  });

  it("zeigt eine Postausgangskarte, sobald outboxMapper etwas liefert - sonst keine", () => {
    const withOutbox: ScenarioDefinition = {
      ...DEFINITION,
      outboxMapper: () => ({ subject: "Terminbestätigung SV-O101", recipient: "lea.sommer@example.com", body: "Ihr Termin wurde bestätigt." }),
    };
    renderSummary(withOutbox, { events: [] });
    expect(screen.getByText("Demo-Bestätigung - nicht versendet")).toBeInTheDocument();
  });

  it("zeigt keine Postausgangskarte ohne outboxMapper", () => {
    renderSummary(DEFINITION, { events: [] });
    expect(screen.queryByText("Demo-Bestätigung - nicht versendet")).not.toBeInTheDocument();
  });

  it("kompakte Ansicht blendet Endgrund, Disclaimer, Ablauf-Zeitleiste und Aktionen aus", () => {
    renderSummary(DEFINITION, { events: EVENTS, endReason: "manual" }, true);
    expect(screen.queryByText("Sie haben das Gespräch beendet.")).not.toBeInTheDocument();
    expect(screen.queryByText("Anderes Szenario")).not.toBeInTheDocument();
  });

  it("volle Ansicht zeigt Endgrund, Disclaimer, Ablauf-Zeitleiste und Aktionen", () => {
    renderSummary(DEFINITION, { events: EVENTS, endReason: "manual" }, false);
    expect(screen.getByText("Sie haben das Gespräch beendet.")).toBeInTheDocument();
    expect(screen.getByText("Anderes Szenario")).toBeInTheDocument();
    expect(screen.getByText("Zur Startseite")).toBeInTheDocument();
  });
});
