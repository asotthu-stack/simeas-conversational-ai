import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScenarioConversationView } from "../../../../src/demo/real-scenario/views/ScenarioConversationView";
import { RealScenarioSessionContextForTest } from "../components/testHarness";

describe("ScenarioConversationView (Auftrag E8-06 §4, E15-07c §1)", () => {
  it("strips audio tags anywhere in the line, only for display, only on agent lines - the raw transcript stays untouched in state", () => {
    const transcript = [
      { id: "t1", speaker: "agent" as const, text: "[warm] Gut, dass Sie anrufen. [calm] Das kann ich hier nicht beurteilen." },
      { id: "t2", speaker: "visitor" as const, text: "[nicht entfernen] [calm] Mein Termin ist ausgefallen." },
    ];
    render(
      <RealScenarioSessionContextForTest overrides={{ transcript }}>
        <ScenarioConversationView />
      </RealScenarioSessionContextForTest>,
    );
    expect(screen.getByText("Gut, dass Sie anrufen. Das kann ich hier nicht beurteilen.")).toBeInTheDocument();
    expect(screen.queryByText(/\[warm\]/)).not.toBeInTheDocument();
    // Besucherzeilen werden nie bereinigt - eckige Klammern dort sind Besucherinhalt, keine Audio-Tags.
    expect(screen.getByText("[nicht entfernen] [calm] Mein Termin ist ausgefallen.")).toBeInTheDocument();
    expect(transcript[0]?.text).toBe("[warm] Gut, dass Sie anrufen. [calm] Das kann ich hier nicht beurteilen.");
  });
});
