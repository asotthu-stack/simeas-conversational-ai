import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealScenarioSessionProvider, useRealScenarioSession } from "../../../src/demo/real-scenario/RealScenarioSessionContext";
import { scenarioDefinitions } from "../../../src/demo/real-scenario/scenarioDefinitions";
import type { RealScenarioSessionState } from "../../../src/demo/real-scenario/types";

const endSessionMock = vi.fn();
const startSessionMock = vi.fn();
let capturedOnConnect: (() => void) | null = null;

vi.mock("@elevenlabs/react", () => ({
  useConversation: (config: { onConnect: () => void }) => {
    capturedOnConnect = config.onConnect;
    return { startSession: startSessionMock, endSession: endSessionMock };
  },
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

const STARTED_SESSION = {
  sessionId: "sess-1",
  sessionToken: "a".repeat(64),
  conversationToken: "conv-1",
  agentId: "agent_support_test",
  budgetSeconds: 900,
  expiresAt: "2026-09-20T12:00:00.000Z",
};

const ONE_ROLE = { id: "SV-C101", displayName: "Lea Sommer", summary: "Termin verschieben", visibleIds: ["SV-O101"] };
const CONFIRMED_ROLE = { id: "SV-C101", scenario: "support", displayName: "Lea Sommer", summary: "Termin verschieben", contact: "lea.sommer@example.com" };

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
}

function setupFetch(overrides: Record<string, () => Response> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    for (const [pattern, respond] of Object.entries(overrides)) {
      if (url.includes(pattern)) return respond();
    }
    if (url.includes("/api/session/mode")) return jsonResponse(MODE_INFO);
    if (url.includes("/api/session/roles")) return jsonResponse({ roles: [ONE_ROLE] });
    if (url === "/api/session/start") return jsonResponse(STARTED_SESSION, 201);
    if (url.match(/\/api\/session\/[^/]+\/role$/) && init?.method === "POST") return jsonResponse({ ok: true, role: CONFIRMED_ROLE });
    if (url.match(/\/api\/session\/[^/]+\/role/)) return jsonResponse({ role: CONFIRMED_ROLE, locked: false });
    if (url.match(/\/api\/session\/[^/]+$/)) return jsonResponse({ id: "sess-1", scenario: "support", state: "active", remainingSeconds: 500 });
    if (url.endsWith("/end")) return jsonResponse({ id: "sess-1", state: "ended" });
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let probe: ReturnType<typeof useRealScenarioSession> | null = null;

function Probe() {
  probe = useRealScenarioSession();
  return null;
}

function renderProvider() {
  probe = null;
  render(
    <RealScenarioSessionProvider scenario="support" definition={scenarioDefinitions.support}>
      <Probe />
    </RealScenarioSessionProvider>,
  );
}

async function waitForState(predicate: (state: RealScenarioSessionState) => boolean) {
  await waitFor(() => {
    if (!probe || !predicate(probe.state)) throw new Error("state predicate not met yet");
  });
}

async function driveToRoleReady(roleId: string) {
  await waitForState((state) => state.startStep === "testCode");
  await act(async () => {
    probe!.actions.setTestCode("test-code");
    probe!.actions.submitTestCode();
  });
  await act(async () => {
    probe!.actions.runMicCheck();
  });
  await waitForState((state) => state.startStep === "privacy");
  await act(async () => {
    probe!.actions.acceptPrivacy();
  });
  await waitForState((state) => (state.roles?.length ?? 0) > 0);
  await act(async () => {
    probe!.actions.selectRoleOption(roleId);
    probe!.actions.confirmRoleSelection();
  });
  await waitForState((state) => state.startStep === "ready");
}

describe("RealScenarioSessionProvider: Rollenwahl vor Gesprächsstart (Auftrag E8-02 §2)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
    startSessionMock.mockReset().mockResolvedValue(undefined);
    endSessionMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeEventSource.instances = [];
  });

  it("wählt die Rolle nach dem Sitzungsstart und startet erst danach die WebRTC-Verbindung", async () => {
    const fetchMock = setupFetch();
    renderProvider();
    await driveToRoleReady(ONE_ROLE.id);

    await act(async () => {
      probe!.actions.startCall();
    });

    await waitForState((state) => state.phase === "active");
    expect(probe?.state.role).toEqual(CONFIRMED_ROLE);
    expect(probe?.state.roleLocked).toBe(false);

    const roleCallIndex = fetchMock.mock.calls.findIndex((call) => {
      const [url, init] = call as unknown as [string, RequestInit | undefined];
      return typeof url === "string" && url.endsWith("/role") && init?.method === "POST";
    });
    const startCallIndex = fetchMock.mock.calls.findIndex((call) => (call as unknown as [string])[0] === "/api/session/start");
    expect(roleCallIndex).toBeGreaterThan(startCallIndex);
    expect(startSessionMock).toHaveBeenCalledOnce();
  });

  it("bricht sauber ab, wenn die Rollenwahl beim Start fehlschlägt: Sitzung wird beendet, keine WebRTC-Verbindung, verständlicher Fehler", async () => {
    const fetchMock = setupFetch({
      "/sess-1/role": () => jsonResponse({ error: { code: "role_locked", message: "Rolle ist gesperrt." } }, 409),
    });
    renderProvider();
    await driveToRoleReady(ONE_ROLE.id);

    await act(async () => {
      probe!.actions.startCall();
    });

    await waitForState((state) => state.startStep === "ready" && state.startErrorCode !== null);
    expect(probe?.state.phase).toBe("start");
    expect(probe?.state.startErrorCode).toBe("role_locked");
    expect(startSessionMock).not.toHaveBeenCalled();

    // Die gerade erst erzeugte Sitzung wird sauber beendet, kein hängender Zustand.
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
  });

  it("'Weiter' bleibt ohne gewählte Rolle gesperrt (CONFIRM_ROLE_SELECTION-Guard)", async () => {
    setupFetch();
    renderProvider();
    await waitForState((state) => state.startStep === "testCode");
    await act(async () => {
      probe!.actions.setTestCode("test-code");
      probe!.actions.submitTestCode();
    });
    await act(async () => {
      probe!.actions.runMicCheck();
    });
    await waitForState((state) => state.startStep === "privacy");
    await act(async () => {
      probe!.actions.acceptPrivacy();
    });
    await waitForState((state) => state.startStep === "role");

    await act(async () => {
      probe!.actions.confirmRoleSelection();
    });

    expect(probe?.state.startStep).toBe("role");
  });

  it("zeigt einen Hinweis statt einer leeren Auswahl, wenn für das Szenario keine Rollen geseedet sind", async () => {
    setupFetch({ "/api/session/roles": () => jsonResponse({ roles: [] }) });
    renderProvider();
    await waitForState((state) => state.roles !== null);

    expect(probe?.state.roles).toEqual([]);
  });

  it("übernimmt Rolle und Sperrstatus bei der Wiederherstellung einer noch aktiven Sitzung", async () => {
    sessionStorage.setItem("simeas.demo.scenario.session.support", JSON.stringify({ sessionId: "sess-1", sessionToken: STARTED_SESSION.sessionToken }));
    setupFetch({ "/sess-1/role": () => jsonResponse({ role: CONFIRMED_ROLE, locked: true }) });
    renderProvider();

    await waitForState((state) => state.phase === "interrupted");
    expect(probe?.state.role).toEqual(CONFIRMED_ROLE);
    expect(probe?.state.roleLocked).toBe(true);
  });

  it("zeigt 'nicht verfügbar', wenn das Szenario laut /api/session/mode nicht freigeschaltet oder ohne Agent ist", async () => {
    setupFetch({
      "/api/session/mode": () =>
        jsonResponse({ ...MODE_INFO, scenarios: { ...MODE_INFO.scenarios, support: { enabled: true, agentConfigured: false, languages: { de: false, en: false } } } }),
    });
    renderProvider();

    await waitForState((state) => state.startStep === "unavailable");
  });
});

describe("RealScenarioSessionProvider: Verbindungs-Watchdog und Neuaufbau (Auftrag E8-14 §2)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
    startSessionMock.mockReset();
    endSessionMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeEventSource.instances = [];
  });

  function setupReconnectFetch() {
    return setupFetch({ "/reconnect": () => jsonResponse({ conversationToken: "conv-2", agentId: "agent_support_test", reconnectsUsed: 1 }) });
  }

  it("Watchdog (a): löst startSession() nicht binnen 10s auf, baut die Verbindung genau einmal automatisch neu auf", async () => {
    startSessionMock.mockImplementationOnce(() => new Promise<void>(() => {})).mockResolvedValueOnce(undefined);
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToRoleReady(ONE_ROLE.id);

    vi.useFakeTimers();
    await act(async () => {
      probe!.actions.startCall();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(probe?.state.phase).toBe("active");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(2);
    expect(endSessionMock).toHaveBeenCalledTimes(1);
    expect(probe?.state.reconnectState).toBe("none");
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/reconnect"))).toBe(true);
  });

  it("Watchdog (b) + einmalig automatisch: ein zweiter Hänger nach dem Neuaufbau zeigt den manuellen Knopf statt eines zweiten Versuchs", async () => {
    startSessionMock.mockResolvedValue(undefined);
    setupReconnectFetch();
    renderProvider();
    await driveToRoleReady(ONE_ROLE.id);
    await act(async () => {
      probe!.actions.startCall();
    });
    await waitForState((state) => state.phase === "active");

    vi.useFakeTimers();
    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(probe?.state.reconnectState).toBe("none");
    expect(startSessionMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(probe?.state.reconnectState).toBe("failed");
    expect(startSessionMock).toHaveBeenCalledTimes(2);
    expect(endSessionMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      probe!.actions.retryConnection();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(probe?.state.reconnectState).toBe("none");
    expect(startSessionMock).toHaveBeenCalledTimes(3);
  });

  it("Auftrag E8-14 §2d: kein Neuaufbau, wenn der Anruf vor Ablauf des Watchdogs regulär beendet wird", async () => {
    startSessionMock.mockImplementation(() => new Promise<void>(() => {}));
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToRoleReady(ONE_ROLE.id);

    vi.useFakeTimers();
    await act(async () => {
      probe!.actions.startCall();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(probe?.state.phase).toBe("active");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
      probe!.actions.confirmEndCall();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(probe?.state.phase).not.toBe("active");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/reconnect"))).toBe(false);
  });
});
