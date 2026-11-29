import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RoleStep } from "../../../../src/demo/real-scenario/components/StartFlowSteps";
import { RealScenarioSessionProvider, useRealScenarioSession } from "../../../../src/demo/real-scenario/RealScenarioSessionContext";
import { scenarioDefinitions } from "../../../../src/demo/real-scenario/scenarioDefinitions";

vi.mock("@elevenlabs/react", () => ({
  useConversation: () => ({ startSession: vi.fn(), endSession: vi.fn() }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const MODE_INFO = {
  mode: "test",
  ticketing: false,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
};

function DriveToRoleStep() {
  const { state, actions } = useRealScenarioSession();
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
  return state.startStep === "role" ? <RoleStep /> : null;
}

function setupFetch(rolesResponse: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/session/roles")) return rolesResponse();
      if (url.includes("/api/session/mode")) return jsonResponse(MODE_INFO);
      return jsonResponse({}, 404);
    }),
  );
}

async function renderStep() {
  render(
    <RealScenarioSessionProvider scenario="support" definition={scenarioDefinitions.support}>
      <DriveToRoleStep />
    </RealScenarioSessionProvider>,
  );
}

describe("RoleStep: Rollenwahl per Tastatur, Fehlerfall, leere Liste (Auftrag E8-02 §2/§8)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
  });

  const ROLES = [
    { id: "SV-C101", displayName: "Lea Sommer", summary: "Termin verschieben", visibleIds: ["SV-O101"] },
    { id: "SV-C102", displayName: "Jonas Feld", summary: "Reklamation", visibleIds: [] },
  ];

  it("ist per Pfeiltasten bedienbar und Klick wählt eine Rolle aus", async () => {
    setupFetch(() => jsonResponse({ roles: ROLES }));
    await renderStep();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("radio", { name: /Lea Sommer/ }));
    expect(screen.getByRole("radio", { name: /Lea Sommer/ })).toHaveAttribute("aria-checked", "true");

    fireEvent.keyDown(screen.getByRole("radiogroup"), { key: "ArrowDown" });
    expect(screen.getByRole("radio", { name: /Jonas Feld/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /Jonas Feld/ })).toHaveFocus();
  });

  it("'Weiter' ist ohne Auswahl deaktiviert und wird nach Auswahl nutzbar", async () => {
    setupFetch(() => jsonResponse({ roles: ROLES }));
    await renderStep();
    await waitFor(() => expect(screen.getByRole("radiogroup")).toBeInTheDocument());

    const continueButton = screen.getByRole("button", { name: "Weiter" });
    expect(continueButton).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: /Lea Sommer/ }));
    expect(continueButton).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(continueButton);
    });
    await waitFor(() => expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument());
  });

  it("zeigt einen Hinweis statt einer leeren Auswahl, wenn keine Rollen geseedet sind (Befund E8-01)", async () => {
    setupFetch(() => jsonResponse({ roles: [] }));
    await renderStep();
    await waitFor(() => expect(screen.getByText("Für dieses Szenario sind noch keine Rollen hinterlegt. Bitte später erneut versuchen.")).toBeInTheDocument());
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("zeigt einen Fehlerhinweis, wenn die Rollenliste nicht geladen werden kann", async () => {
    setupFetch(() => jsonResponse({}, 500));
    await renderStep();
    await waitFor(() => expect(screen.getByText("Die Rollen konnten nicht geladen werden. Bitte laden Sie die Seite neu.")).toBeInTheDocument());
  });
});
