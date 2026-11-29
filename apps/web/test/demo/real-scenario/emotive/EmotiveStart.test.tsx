import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmotivePreface, EmotiveRoleStep } from "../../../../src/demo/real-scenario/emotive/EmotiveStartSteps";
import { RealScenarioSessionProvider, useRealScenarioSession } from "../../../../src/demo/real-scenario/RealScenarioSessionContext";
import { scenarioDefinitions } from "../../../../src/demo/real-scenario/scenarioDefinitions";

const startSessionMock = vi.fn(async () => undefined);
const endSessionMock = vi.fn(async () => undefined);

vi.mock("@elevenlabs/react", () => ({
  useConversation: () => ({ startSession: startSessionMock, endSession: endSessionMock }),
}));

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener(): void {}
  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const MODE_INFO = {
  mode: "test",
  ticketing: false,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  capacityUnavailableReason: null,
  qualityAnalysis: "off",
  scenarios: {
    emotive: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  },
};

const ROLES = [
  { id: "EM-R01", displayName: "Aufgelöst und selbstkritisch", summary: "Text für Testperson 1.", visibleIds: ["EMO-TEST-9"] },
  { id: "EM-R02", displayName: "Verärgert und ungeduldig", summary: "Text für Testperson 2.", visibleIds: ["EMO-TEST-9"] },
  { id: "EM-R03", displayName: "Unsicher und mit vielen Rückfragen", summary: "Text für Testperson 3.", visibleIds: ["EMO-TEST-9"] },
  { id: "EM-R04", displayName: "Neutral – ohne Rollenspiel", summary: "Text für Testperson 4.", visibleIds: ["EMO-TEST-9"] },
];

// Bewusst andere Werte als im echten Seed: der Test beweist, dass die Oberfläche nichts festschreibt.
const DEMO_IDENTITY = { patientName: "Max Beispielmann", patientId: "EMO-TEST-9", cancelledAppointmentLabel: "Routinetermin" };

let probe: ReturnType<typeof useRealScenarioSession> | null = null;

function Driver() {
  const session = useRealScenarioSession();
  probe = session;
  const { state, actions } = session;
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
  if (state.startStep !== "role") return null;
  return (
    <>
      <EmotivePreface />
      <EmotiveRoleStep />
    </>
  );
}

function setupFetch() {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      if (url.includes("/api/session/mode")) return jsonResponse(MODE_INFO);
      if (url.includes("/api/session/roles")) return jsonResponse({ roles: ROLES, demoIdentity: DEMO_IDENTITY });
      if (url === "/api/session/start") {
        return jsonResponse(
          { sessionId: "sess-1", sessionToken: "tok-1", conversationToken: "conv-1", budgetSeconds: 480, expiresAt: "2099-01-01T00:00:00.000Z", scenario: "emotive" },
          201,
        );
      }
      if (url.endsWith("/role") && init?.method === "POST") {
        return jsonResponse({ ok: true, role: { id: "EM-R04", scenario: "emotive", displayName: "Neutral", summary: "x", contact: "x@example.com" } });
      }
      if (url.endsWith("/end")) return jsonResponse({ ok: true });
      return jsonResponse({}, 404);
    }),
  );
  return calls;
}

async function renderStep() {
  render(
    <MemoryRouter>
      <RealScenarioSessionProvider scenario="emotive" definition={scenarioDefinitions.emotive}>
        <Driver />
      </RealScenarioSessionProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getAllByRole("radio").length).toBeGreaterThan(0));
}

describe("Patientenservice: Vorgespräch und Startkarten (Auftrag E15-04a §3)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    startSessionMock.mockClear();
    probe = null;
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
  });

  it("zeigt Kopfhinweis, Testzweck, Datenhinweis und die Demo-Identität aus dem Backend - ohne gemessene Gefühlslage", async () => {
    setupFetch();
    await renderStep();

    expect(screen.getByText("Fiktive Beratungssituation mit KI – kein echter Patientenservice.")).toBeInTheDocument();
    expect(screen.getByText(/Es findet keine Audioanalyse statt: Die Gefühlslage wird nicht gemessen\./)).toBeInTheDocument();
    expect(screen.getByText("Bitte nennen Sie keine echten Gesundheits-, Versicherungs- oder Zugangsdaten. Der Agent fragt auch nicht danach.")).toBeInTheDocument();
    // Aus dem Backend (Testwerte), nicht im Frontend festgeschrieben.
    expect(screen.getByText("Max Beispielmann, Demo-Kennung EMO-TEST-9. Fall: kurzfristig abgesagter Routinetermin.")).toBeInTheDocument();
    expect(screen.queryByText(/Erika Beispiel/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d\s?%/);
  });

  it("lädt die vier Startkarten; keine ist vorausgewählt und 'Weiter' ist ohne Auswahl möglich", async () => {
    setupFetch();
    await renderStep();

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(radios.every((radio) => radio.getAttribute("aria-checked") === "false")).toBe(true);
    expect(screen.getByRole("switch", { name: "Hinweis vor dem Agenten verbergen" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    await waitFor(() => expect(probe?.state.startStep).toBe("ready"));
    expect(probe?.state.selectedRoleId).toBeNull();
  });

  it("Start ohne Karte: Rollenwahl geht mit der neutralen Karte und hideHintFromAgent=false", async () => {
    const calls = setupFetch();
    await renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    await waitFor(() => expect(probe?.state.startStep).toBe("ready"));

    await act(async () => {
      probe!.actions.startCall();
    });
    await waitFor(() => expect(probe?.state.phase).toBe("active"));

    const roleCall = calls.find((call) => call.url.endsWith("/role"));
    expect(roleCall?.body).toEqual({ roleId: "EM-R04", hideHintFromAgent: false });
  });

  it("übergibt die gewählte Karte und den eingeschalteten Schalter als hideHintFromAgent=true", async () => {
    const calls = setupFetch();
    await renderStep();
    fireEvent.click(screen.getByRole("radio", { name: /Verärgert und ungeduldig/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Hinweis vor dem Agenten verbergen" }));
    expect(screen.getByText("Für einen Erkennungstest: Die Karte bleibt dann nur eine Spielanweisung für Sie, der Agent erfährt sie nicht.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    await waitFor(() => expect(probe?.state.startStep).toBe("ready"));

    await act(async () => {
      probe!.actions.startCall();
    });
    await waitFor(() => expect(probe?.state.phase).toBe("active"));

    const roleCall = calls.find((call) => call.url.endsWith("/role"));
    expect(roleCall?.body).toEqual({ roleId: "EM-R02", hideHintFromAgent: true });
  });

  it("'Auswahl aufheben' nimmt die Karte zurück", async () => {
    setupFetch();
    await renderStep();
    fireEvent.click(screen.getByRole("radio", { name: /Aufgelöst und selbstkritisch/ }));
    expect(probe?.state.selectedRoleId).toBe("EM-R01");
    fireEvent.click(screen.getByRole("button", { name: "Auswahl aufheben" }));
    expect(probe?.state.selectedRoleId).toBeNull();
  });
});
