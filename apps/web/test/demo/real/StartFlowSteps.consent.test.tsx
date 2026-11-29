import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { PrivacyStep } from "../../../src/demo/real/components/StartFlowSteps";

/**
 * Auftrag E9-02 §B4: das Einwilligungs-Kontrollkästchen (B4.5) ist nur im Modus "claude_api"
 * sichtbar, nicht im Modus "off" (der Hinweis zur Datenverarbeitung, B4.4, bleibt in beiden
 * Fällen). `state.modeInfo.qualityAnalysis` kommt aus `GET /api/session/mode` (RealSessionContext).
 */
const mock = vi.hoisted(() => ({ state: {} as { analysisConsent: boolean; modeInfo: { qualityAnalysis: string } | null }, actions: { setAnalysisConsent: vi.fn(), acceptPrivacy: vi.fn() } }));
vi.mock("../../../src/demo/real/RealSessionContext", () => ({ useRealSession: () => mock }));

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

describe("real/StartFlowSteps PrivacyStep - Einwilligungs-Kontrollkästchen je Qualitätsanalyse-Modus (Auftrag E9-02 §B4)", () => {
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

  it("hides the checkbox while the mode is not loaded yet (null, safe default)", () => {
    setMode(null);
    renderStep();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
