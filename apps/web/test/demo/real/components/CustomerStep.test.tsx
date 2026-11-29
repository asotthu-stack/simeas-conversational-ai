import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerStep } from "../../../../src/demo/real/components/StartFlowSteps";
import { RealSessionProvider, useRealSession } from "../../../../src/demo/real/RealSessionContext";

vi.mock("@elevenlabs/react", () => ({
  useConversation: () => ({ startSession: vi.fn(), endSession: vi.fn() }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function DriveToCustomerStep() {
  const { state, actions } = useRealSession();
  useEffect(() => {
    if (state.startStep === "testCode") {
      actions.setTestCode("test-code");
      actions.submitTestCode();
    } else if (state.startStep === "micCheck") {
      actions.runMicCheck();
    } else if (state.startStep === "privacy") {
      actions.acceptPrivacy();
    }
  }, [state.startStep, actions]);
  return state.startStep === "customer" ? <CustomerStep /> : null;
}

/** Auftrag E5-02 §9: Kundenwahl per Tastatur (Pfeiltasten im `radiogroup`, wie `DemoTabs`). */
describe("CustomerStep: Kundenwahl per Tastatur (Auftrag E5-02 §2/§9)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ mode: "test", ticketing: false })),
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
  });

  async function renderStep() {
    render(
      <RealSessionProvider>
        <DriveToCustomerStep />
      </RealSessionProvider>,
    );
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeInTheDocument());
  }

  it("startet mit 'Ohne Kundenkonto' markiert und wechselt per Pfeiltaste zur vorherigen Kundenkarte", async () => {
    await renderStep();
    const none = screen.getByRole("radio", { name: /Ohne Kundenkonto/ });
    expect(none).toHaveAttribute("aria-checked", "true");
    none.focus();

    // Reihenfolge im radiogroup: Max Mustermann, Erika Beispiel, Ohne Kundenkonto - ArrowUp von der
    // letzten Option wechselt zur vorherigen ("Erika Beispiel"), wie bei DemoTabs.
    fireEvent.keyDown(screen.getByRole("radiogroup"), { key: "ArrowUp" });

    const erikaOption = screen.getByRole("radio", { name: /Erika Beispiel/ });
    expect(erikaOption).toHaveAttribute("aria-checked", "true");
    expect(erikaOption).toHaveFocus();
    expect(none).toHaveAttribute("aria-checked", "false");
  });

  it("Home/End springen zur ersten/letzten Option", async () => {
    await renderStep();
    const group = screen.getByRole("radiogroup");

    fireEvent.keyDown(group, { key: "End" });
    expect(screen.getByRole("radio", { name: /Ohne Kundenkonto/ })).toHaveAttribute("aria-checked", "true");

    fireEvent.keyDown(group, { key: "Home" });
    expect(screen.getByRole("radio", { name: /Max Mustermann/ })).toHaveAttribute("aria-checked", "true");
  });

  it("Klick auf eine Kundenkarte wählt sie aus; 'Weiter' bestätigt die Auswahl", async () => {
    await renderStep();
    fireEvent.click(screen.getByRole("radio", { name: /Erika Beispiel/ }));
    expect(screen.getByRole("radio", { name: /Erika Beispiel/ })).toHaveAttribute("aria-checked", "true");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    });

    // Nach Bestätigung verschwindet der Kundenwahl-Schritt (Auftrag: Wechsel nach Start nicht möglich).
    await waitFor(() => expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument());
  });
});
