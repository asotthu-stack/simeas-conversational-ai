import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmotiveFeedback } from "../../../../src/demo/real-scenario/emotive/EmotiveFeedback";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import * as sessionApi from "../../../../src/demo/session/api";

let currentState = createInitialRealScenarioSessionState("emotive", "appointments");
vi.mock("../../../../src/demo/real-scenario/RealScenarioSessionContext", () => ({
  useRealScenarioSession: () => ({ state: currentState, actions: {} }),
}));

function endedState(overrides: Record<string, unknown> = {}) {
  return { ...createInitialRealScenarioSessionState("emotive", "appointments"), phase: "ended" as const, session: { sessionId: "s1", sessionToken: "t".repeat(40) }, endReason: "manual" as const, ...overrides };
}

describe("EmotiveFeedback (Auftrag E15-04b §3)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    currentState = endedState();
  });

  it("zeigt drei Fragen, Freitext (max. 300) und 'Überspringen'; Absenden erst nach allen drei Antworten", () => {
    render(<EmotiveFeedback />);
    expect(screen.getByText("Haben Sie sich ernst genommen gefühlt?")).toBeInTheDocument();
    expect(screen.getByText("War das Tempo passend?")).toBeInTheDocument();
    expect(screen.getByText("War der nächste Schritt verständlich?")).toBeInTheDocument();
    expect(screen.getByLabelText(/Möchten Sie etwas ergänzen/)).toHaveAttribute("maxlength", "300");
    expect(screen.getByRole("button", { name: "Überspringen" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Absenden" })).toBeDisabled();
  });

  it("sendet die Antworten und bedankt sich ohne weitere Frage", async () => {
    const post = vi.spyOn(sessionApi, "postEmotiveFeedback").mockResolvedValue({ ok: true });
    render(<EmotiveFeedback />);
    fireEvent.click(screen.getByLabelText("Teilweise"));
    fireEvent.click(screen.getByLabelText("Zu schnell"));
    fireEvent.click(screen.getAllByLabelText("Nein")[1]);
    fireEvent.click(screen.getByRole("button", { name: "Absenden" }));
    await waitFor(() => expect(screen.getByTestId("emotive-feedback-thanks")).toBeInTheDocument());
    expect(post).toHaveBeenCalledWith("s1", "t".repeat(40), { takenSeriously: "partly", pace: "too_fast", nextStepClear: "no" });
    expect(screen.queryByRole("button", { name: "Absenden" })).toBeNull();
  });

  it("Überspringen blendet aus und merkt sich das für die Sitzung", () => {
    const view = render(<EmotiveFeedback />);
    fireEvent.click(screen.getByRole("button", { name: "Überspringen" }));
    expect(screen.queryByTestId("emotive-feedback")).toBeNull();
    view.unmount();
    render(<EmotiveFeedback />);
    expect(screen.queryByTestId("emotive-feedback")).toBeNull();
  });

  it("Scheitern bleibt eine Hinweiszeile; Überspringen bleibt möglich", async () => {
    vi.spyOn(sessionApi, "postEmotiveFeedback").mockRejectedValue(new Error("offline"));
    render(<EmotiveFeedback />);
    fireEvent.click(screen.getAllByLabelText("Ja")[0]);
    fireEvent.click(screen.getByLabelText("Passend"));
    fireEvent.click(screen.getAllByLabelText("Ja")[1]);
    fireEvent.click(screen.getByRole("button", { name: "Absenden" }));
    await waitFor(() => expect(screen.getByTestId("emotive-feedback-failed")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Überspringen" })).toBeEnabled();
  });

  it("erscheint nicht bei Fehlstart oder bereits abgegebener Rückmeldung", () => {
    currentState = endedState({ endReason: "startFailed" });
    const first = render(<EmotiveFeedback />);
    expect(screen.queryByTestId("emotive-feedback")).toBeNull();
    first.unmount();
    currentState = endedState({ scenarioData: { emotive: { feedback: { takenSeriously: "yes", pace: "ok", nextStepClear: "yes", comment: null } } } });
    render(<EmotiveFeedback />);
    expect(screen.queryByTestId("emotive-feedback")).toBeNull();
  });
});
