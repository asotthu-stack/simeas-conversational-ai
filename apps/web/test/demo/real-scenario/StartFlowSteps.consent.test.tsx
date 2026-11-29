import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { PrivacyStep } from "../../../src/demo/real-scenario/components/StartFlowSteps";

/** Auftrag E9-02 §B4: wie real/StartFlowSteps.consent.test.tsx, für den real-scenario-Pfad. */
const mock = vi.hoisted(() => ({ state: {} as { analysisConsent: boolean; modeInfo: { qualityAnalysis: string } | null }, actions: { setAnalysisConsent: vi.fn(), acceptPrivacy: vi.fn() } }));
vi.mock("../../../src/demo/real-scenario/RealScenarioSessionContext", () => ({ useRealScenarioSession: () => mock }));

function setMode(qualityAnalysis: "off" | "claude_api" | null) {
  mock.state = { analysisConsent: false, modeInfo: qualityAnalysis ? { qualityAnalysis } : null };
  mock.actions = { setAnalysisConsent: vi.fn(), acceptPrivacy: vi.fn() };
}

function renderStep() {
  return render(
    <MemoryRouter>
      <PrivacyStep />
    </MemoryRouter>,
  );
}

describe("real-scenario/StartFlowSteps PrivacyStep - Einwilligungs-Kontrollkästchen je Qualitätsanalyse-Modus (Auftrag E9-02 §B4)", () => {
  it("shows the checkbox when qualityAnalysis is claude_api", () => {
    setMode("claude_api");
    renderStep();
    expect(screen.getByRole("checkbox")).toBeInTheDocument();
  });

  it("hides the checkbox when qualityAnalysis is off", () => {
    setMode("off");
    renderStep();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
