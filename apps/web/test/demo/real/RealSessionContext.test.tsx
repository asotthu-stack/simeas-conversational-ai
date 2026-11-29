import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealSessionProvider, useRealSession } from "../../../src/demo/real/RealSessionContext";
import type { RealSessionState } from "../../../src/demo/real/types";

const endSessionMock = vi.fn();
const startSessionMock = vi.fn();
let capturedOnDisconnect: ((details: { reason: string; message?: string }) => void) | null = null;
let capturedOnAgentToolResponse: ((props: Record<string, unknown>) => void) | null = null;
let capturedOnConnect: (() => void) | null = null;
let capturedOnMessage: ((props: { message: string; role: string }) => void) | null = null;

vi.mock("@elevenlabs/react", () => ({
  useConversation: (config: {
    onConnect: () => void;
    onDisconnect: (details: { reason: string; message?: string }) => void;
    onAgentToolResponse: (props: Record<string, unknown>) => void;
    onMessage: (props: { message: string; role: string }) => void;
  }) => {
    capturedOnConnect = config.onConnect;
    capturedOnDisconnect = config.onDisconnect;
    capturedOnAgentToolResponse = config.onAgentToolResponse;
    capturedOnMessage = config.onMessage;
    return { startSession: startSessionMock, endSession: endSessionMock };
  },
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const STARTED_SESSION = {
  sessionId: "sess-1",
  sessionToken: "a".repeat(64),
  conversationToken: "conv-1",
  agentId: "agent_shop_test",
  budgetSeconds: 900,
  expiresAt: "2026-09-20T12:00:00.000Z",
};

const EMPTY_SHOP_STATE = {
  catalog: [],
  customer: null,
  cart: { items: [], total_eur: 0, status: "open", version: 1 },
  order: null,
};

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly listeners = new Map<string, Array<(event: { data: string }) => void>>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, callback: (event: { data: string }) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(callback);
    this.listeners.set(type, list);
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
}

function setupFetch(overrides: Record<string, () => Response> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    for (const [pattern, respond] of Object.entries(overrides)) {
      if (url.includes(pattern)) return respond();
    }
    if (url.includes("/api/session/mode")) return jsonResponse({ mode: "test", ticketing: false });
    if (url === "/api/session/start") return jsonResponse(STARTED_SESSION, 201);
    if (url.includes("/shop/state")) return jsonResponse(EMPTY_SHOP_STATE);
    if (url.includes("/shop/customer")) return jsonResponse({ ok: true, customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" } });
    if (url.match(/\/api\/session\/[^/]+$/)) return jsonResponse({ id: "sess-1", scenario: "shop", state: "active", remainingSeconds: 500 });
    if (url.endsWith("/end")) return jsonResponse({ id: "sess-1", state: "ended" });
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let probe: ReturnType<typeof useRealSession> | null = null;

function Probe() {
  probe = useRealSession();
  return null;
}

function renderProvider() {
  probe = null;
  render(
    <RealSessionProvider>
      <Probe />
    </RealSessionProvider>,
  );
}

async function waitForState(predicate: (state: RealSessionState) => boolean) {
  await waitFor(() => {
    if (!probe || !predicate(probe.state)) throw new Error("state predicate not met yet");
  });
}

/** Treibt den Start-Flow bis "ready" (unmittelbar vor `startCall()`), mit echten Timern (Auftrag E8-14 §2: Watchdog-Tests aktivieren Fake-Timer erst danach). */
async function driveToReady() {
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
    probe!.actions.confirmCustomerSelection();
  });
  await waitForState((state) => state.startStep === "ready");
}

/** Treibt den Start-Flow bis zur aktiven Sitzung, ohne Kundenwahl (Auftrag E5-02 §2 deckt die Wahl gesondert ab). */
async function driveToActiveCall() {
  await driveToReady();
  await act(async () => {
    probe!.actions.startCall();
  });
  await waitForState((state) => state.phase === "active");
}

describe("RealSessionProvider: Sitzung beenden ruft immer das Backend (Auftrag E5-02 §1, Pflicht-Fix)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
    startSessionMock.mockReset().mockResolvedValue(undefined);
    endSessionMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeEventSource.instances = [];
  });

  it("ruft POST /end auf, obwohl das SDK-endSession() wirft (vormals: zweiter Effekt lief dadurch nie)", async () => {
    endSessionMock.mockRejectedValue(new Error("SDK: keine aktive Sitzung"));
    const fetchMock = setupFetch();
    renderProvider();

    await driveToActiveCall();

    await act(async () => {
      probe!.actions.confirmEndCall();
    });

    expect(probe?.state.phase).toBe("ended");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/session/sess-1/end",
        expect.objectContaining({ method: "POST", headers: { authorization: `Bearer ${STARTED_SESSION.sessionToken}` } }),
      );
    });
    expect(endSessionMock).toHaveBeenCalledOnce();
  });

  it("beendet auch dann, wenn der Agent auflegt (SDK onDisconnect reason='agent'), mit eigener Endursache", async () => {
    endSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupFetch();
    renderProvider();
    await driveToActiveCall();

    expect(capturedOnDisconnect).not.toBeNull();
    // Auftrag E12-01 §3: eine bereits erhaltene Agentenausgabe ist Voraussetzung für das normale
    // "Agent legt auf" - ohne sie wäre dies ein Fehlstart (siehe eigener Testblock weiter unten).
    await act(async () => {
      capturedOnMessage!({ message: "Guten Tag, wie kann ich helfen?", role: "agent" });
    });
    await act(async () => {
      capturedOnDisconnect!({ reason: "agent" });
    });

    expect(probe?.state.phase).toBe("ended");
    expect(probe?.state.endReason).toBe("agent");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
  });

  it("beendet eine wiederhergestellte, unterbrochene Sitzung ebenfalls über das Backend", async () => {
    sessionStorage.setItem("simeas.demo.shop.session", JSON.stringify({ sessionId: "sess-1", sessionToken: STARTED_SESSION.sessionToken }));
    const fetchMock = setupFetch();
    renderProvider();

    await waitForState((state) => state.phase === "interrupted");

    await act(async () => {
      probe!.actions.endInterruptedSession();
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
    expect(probe?.state.phase).toBe("ended");
  });

  it("'Szenario wechseln' beendet Verbindung und Backend-Sitzung, ohne auf die Navigation zu warten", async () => {
    endSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupFetch();
    renderProvider();
    await driveToActiveCall();

    act(() => {
      probe!.actions.switchScenario();
      // Simuliert den sofort folgenden `navigate("/demo")`-Aufruf aus RealControlBar: der
      // fetch()-Aufruf wurde bereits synchron losgeschickt und läuft unabhängig weiter.
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
  });
});

const CART_WITH_ITEMS = {
  catalog: [],
  customer: null,
  cart: { items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 3, unit_price_eur: 229, line_total_eur: 687 }], total_eur: 687, status: "reserved", version: 2 },
  order: null,
};

describe("RealSessionProvider: Zustand afterCall bei offenem Warenkorb/Auftrag (Auftrag E5-02b §1/§2)", () => {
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

  it("beendet die Sprachverbindung, lässt die Backend-Sitzung aber aktiv, wenn der Warenkorb nicht leer ist", async () => {
    const fetchMock = setupFetch({ "/shop/state": () => jsonResponse(CART_WITH_ITEMS) });
    renderProvider();
    await driveToActiveCall();
    await waitForState((state) => (state.shopState?.cart.items.length ?? 0) > 0);

    await act(async () => {
      probe!.actions.confirmEndCall();
    });

    expect(probe?.state.phase).toBe("afterCall");
    expect(endSessionMock).toHaveBeenCalledOnce();
    // Kein POST .../end, solange der Warenkorb offen ist - die Sitzung bleibt für die Demo-Zahlung nutzbar.
    const endCalls = fetchMock.mock.calls.some((call) => {
      const [url, init] = call as unknown as [string, RequestInit | undefined];
      return typeof url === "string" && url.endsWith("/end") && init?.method === "POST";
    });
    expect(endCalls).toBe(false);
  });

  it("'Sitzung beenden' aus afterCall ruft POST .../end (Pflicht) und wechselt endgültig nach ended", async () => {
    const fetchMock = setupFetch({ "/shop/state": () => jsonResponse(CART_WITH_ITEMS) });
    renderProvider();
    await driveToActiveCall();
    await act(async () => {
      probe!.actions.confirmEndCall();
    });
    await waitForState((state) => state.phase === "afterCall");

    await act(async () => {
      probe!.actions.endAfterCallSession();
    });

    expect(probe?.state.phase).toBe("ended");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
  });

  it("Agent legt mit offenem Auftrag auf: afterCall statt sofortiger Ergebnisübersicht", async () => {
    setupFetch({ "/shop/state": () => jsonResponse(CART_WITH_ITEMS) });
    renderProvider();
    await driveToActiveCall();
    await waitForState((state) => (state.shopState?.cart.items.length ?? 0) > 0);

    expect(capturedOnDisconnect).not.toBeNull();
    // Auftrag E12-01 §3: wie oben - der gefüllte Warenkorb setzt bereits eine echte Agentenausgabe voraus.
    await act(async () => {
      capturedOnMessage!({ message: "Guten Tag, wie kann ich helfen?", role: "agent" });
    });
    await act(async () => {
      capturedOnDisconnect!({ reason: "agent" });
    });

    expect(probe?.state.phase).toBe("afterCall");
    expect(probe?.state.endReason).toBe("agent");
  });
});

describe("RealSessionProvider: Ereignis-Mapping neuer Werkzeuge (Auftrag E5-02b §4)", () => {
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

  it("shop_cart-Toolantwort setzt eine Statuszeile mit Produkt/Menge aus dem mitgelieferten Warenkorb", async () => {
    setupFetch();
    renderProvider();
    await driveToActiveCall();

    expect(capturedOnAgentToolResponse).not.toBeNull();
    await act(async () => {
      capturedOnAgentToolResponse!({
        tool_name: "shop_cart",
        tool_call_id: "tc-1",
        is_error: false,
        full_tool_result: JSON.stringify({
          ok: true,
          cart: { items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 3, unit_price_eur: 229, line_total_eur: 687 }], total_eur: 687, status: "reserved", version: 2 },
          message: "Position hinzugefügt",
        }),
      });
    });

    expect(probe?.state.toolStatusMessage).toBe("Position hinzugefügt: 3× Luna Stuhl");
  });

  it("shop_order-Toolantwort mit error setzt den Werkzeugfehler statt der Statuszeile", async () => {
    setupFetch();
    renderProvider();
    await driveToActiveCall();

    await act(async () => {
      capturedOnAgentToolResponse!({
        tool_name: "shop_order",
        tool_call_id: "tc-2",
        is_error: false,
        full_tool_result: JSON.stringify({ error: "empty_cart", message: "Warenkorb ist leer, kein Auftrag möglich" }),
      });
    });

    expect(probe?.state.lastToolErrorMessage).toBe("Warenkorb ist leer, kein Auftrag möglich");
    expect(probe?.state.toolStatusMessage).toBeNull();
  });

  it("shop_customer_context-Toolantwort mit gefundenem Kunden setzt die Statuszeile", async () => {
    setupFetch();
    renderProvider();
    await driveToActiveCall();

    await act(async () => {
      capturedOnAgentToolResponse!({
        tool_name: "shop_customer_context",
        tool_call_id: "tc-3",
        is_error: false,
        full_tool_result: JSON.stringify({
          customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" },
          recent_orders: [],
          note: "Demodaten",
        }),
      });
    });

    expect(probe?.state.toolStatusMessage).toBe("Kundenkontext geladen: Max Mustermann (Privatkunde)");
  });

  it("shop_open_complaint-Toolantwort füllt lastComplaint (Auftrag E8-12 §2/§4, B-01)", async () => {
    setupFetch();
    renderProvider();
    await driveToActiveCall();

    await act(async () => {
      capturedOnAgentToolResponse!({
        tool_name: "shop_open_complaint",
        tool_call_id: "tc-4",
        is_error: false,
        full_tool_result: JSON.stringify({
          ok: true,
          complaintRef: "RK-A1B2C",
          category: "defekt",
          customerWish: "ersatz",
          priority: "high",
          status: "escalated",
          callbackPromise: "Rückruf durch die Teamleitung bis Montag, 12:00 Uhr",
          nextStepText: "Der Vorgang wurde an die Teamleitung eskaliert.",
          alreadyCommitted: false,
          message: "Reklamation RK-A1B2C aufgenommen (Priorität high).",
        }),
      });
    });

    expect(probe?.state.lastComplaint).toEqual({
      complaintRef: "RK-A1B2C",
      category: "defekt",
      customerWish: "ersatz",
      priority: "high",
      status: "escalated",
      callbackPromise: "Rückruf durch die Teamleitung bis Montag, 12:00 Uhr",
    });
  });

  it("shop_notify_restock-Toolantwort füllt lastRestockNotification (Auftrag E8-12 §3/§4, B-02)", async () => {
    setupFetch();
    renderProvider();
    await driveToActiveCall();

    await act(async () => {
      capturedOnAgentToolResponse!({
        tool_name: "shop_notify_restock",
        tool_call_id: "tc-5",
        is_error: false,
        full_tool_result: JSON.stringify({
          ok: true,
          notificationRef: "NB-Z9Y8X",
          sku: "vio-tischleuchte",
          quantity: 40,
          expectedAt: "2026-10-18",
          channel: "email",
          confirmationText: "Benachrichtigung vorgemerkt: 40 × Vio Tischleuchte, voraussichtlich ab 2026-10-18, per E-Mail an Gast.",
          alreadyCommitted: false,
          message: "Benachrichtigung vorgemerkt: 40 × Vio Tischleuchte, voraussichtlich ab 2026-10-18, per E-Mail an Gast.",
        }),
      });
    });

    expect(probe?.state.lastRestockNotification).toEqual({
      notificationRef: "NB-Z9Y8X",
      sku: "vio-tischleuchte",
      quantity: 40,
      expectedAt: "2026-10-18",
      channel: "email",
    });
  });
});

describe("RealSessionProvider: Verbindungs-Watchdog und Neuaufbau (Auftrag E8-14 §2)", () => {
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
    return setupFetch({
      "/reconnect": () => jsonResponse({ conversationToken: "conv-2", agentId: "agent_shop_test", reconnectsUsed: 1 }),
    });
  }

  it("Watchdog (a): löst startSession() nicht binnen 10s auf, baut die Verbindung genau einmal automatisch neu auf", async () => {
    let hangingResolve: (() => void) | null = null;
    startSessionMock.mockImplementationOnce(() => new Promise<void>((resolve) => (hangingResolve = resolve))).mockResolvedValueOnce(undefined);
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToReady();

    vi.useFakeTimers();
    await act(async () => {
      probe!.actions.startCall();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(probe?.state.phase).toBe("active");
    expect(probe?.state.reconnectState).toBe("none");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(2);
    expect(endSessionMock).toHaveBeenCalledTimes(1);
    expect(probe?.state.reconnectState).toBe("none");
    const reconnectCalled = fetchMock.mock.calls.some((call) => String(call[0]).includes("/reconnect"));
    expect(reconnectCalled).toBe(true);
    void hangingResolve; // die hängende erste Verbindung wird nie mehr aufgelöst - Absicht des Tests.
  });

  it("Watchdog (b): keine erste Agentenausgabe binnen 8s nach onConnect baut die Verbindung automatisch neu auf", async () => {
    startSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToActiveCall();

    vi.useFakeTimers();
    await act(async () => {
      capturedOnConnect!();
    });
    expect(probe?.state.connectionStatus).toBe("connected");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(2);
    expect(endSessionMock).toHaveBeenCalledTimes(1);
    expect(probe?.state.reconnectState).toBe("none");
    const reconnectCalled = fetchMock.mock.calls.some((call) => String(call[0]).includes("/reconnect"));
    expect(reconnectCalled).toBe(true);
  });

  it("ein zweiter Hänger nach dem automatischen Neuaufbau löst KEINEN zweiten automatischen Versuch aus, sondern zeigt den manuellen Knopf", async () => {
    startSessionMock.mockResolvedValue(undefined);
    setupReconnectFetch();
    renderProvider();
    await driveToActiveCall();

    vi.useFakeTimers();
    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(probe?.state.reconnectState).toBe("none");
    expect(startSessionMock).toHaveBeenCalledTimes(2);

    // Zweiter Verbindungsaufbau (nach dem Neuaufbau) hängt erneut - kein zweiter automatischer Versuch.
    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(probe?.state.reconnectState).toBe("failed");
    expect(startSessionMock).toHaveBeenCalledTimes(2);
    expect(endSessionMock).toHaveBeenCalledTimes(1);
  });

  it("der manuelle 'Erneut verbinden'-Knopf nach einem gescheiterten Neuaufbau ruft erneut /reconnect auf", async () => {
    startSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToActiveCall();

    vi.useFakeTimers();
    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    await act(async () => {
      capturedOnConnect!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(probe?.state.reconnectState).toBe("failed");

    await act(async () => {
      probe!.actions.retryConnection();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(3);
    expect(probe?.state.reconnectState).toBe("none");
    const reconnectCalls = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/reconnect"));
    expect(reconnectCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("Auftrag E8-14 §2d: kein Neuaufbau, wenn der Anruf vor Ablauf des Watchdogs regulär beendet wird", async () => {
    startSessionMock.mockImplementation(() => new Promise<void>(() => {}));
    const fetchMock = setupReconnectFetch();
    renderProvider();
    await driveToReady();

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
    expect(probe?.state.phase).toBe("ended");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(startSessionMock).toHaveBeenCalledTimes(1);
    const reconnectCalled = fetchMock.mock.calls.some((call) => String(call[0]).includes("/reconnect"));
    expect(reconnectCalled).toBe(false);
  });
});

describe("RealSessionProvider: Fehlstart ohne Agentenausgabe (Auftrag E12-01 §3)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
    startSessionMock.mockReset();
    endSessionMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeEventSource.instances = [];
  });

  it("onDisconnect(reason:'agent') ohne jede vorherige Agentenausgabe zeigt die Besuchermeldung statt des normalen Gesprächsendes und meldet 0 Ticketminuten an /end", async () => {
    startSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupFetch();
    renderProvider();
    await driveToActiveCall();

    expect(capturedOnDisconnect).not.toBeNull();
    await act(async () => {
      // Wie im echten Vorfall vom 03.10.2026: onConnect feuert, aber nie eine Agentenausgabe,
      // dann onDisconnect(reason:"agent") binnen Sekundenbruchteilen.
      capturedOnDisconnect!({ reason: "agent" });
    });

    expect(probe?.state.phase).toBe("ended");
    expect(probe?.state.endReason).toBe("startFailed");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ body: JSON.stringify({ startFailed: true }) }));
    });
  });

  it("eine bereits erhaltene Agentenantwort verhindert die Fehlstart-Behandlung bei einem späteren Abbruch (normales Gesprächsende, volle Minuten)", async () => {
    startSessionMock.mockResolvedValue(undefined);
    const fetchMock = setupFetch();
    renderProvider();
    await driveToActiveCall();

    expect(capturedOnMessage).not.toBeNull();
    await act(async () => {
      capturedOnMessage!({ message: "Guten Tag, wie kann ich helfen?", role: "agent" });
    });
    await act(async () => {
      capturedOnDisconnect!({ reason: "agent" });
    });

    // Der Agent hat tatsächlich gesprochen - das ist das normale Gesprächsende (volle
    // Verbindungszeit wird verbucht), kein Fehlstart mit 0 Ticketminuten.
    expect(probe?.state.phase).toBe("ended");
    expect(probe?.state.endReason).toBe("agent");
    await waitFor(() => {
      // Normales Ende: keine `startFailed`-Markierung, also kein JSON-Body wie beim Fehlstart oben.
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ method: "POST" }));
    });
  });

  it("ein abgelehntes startSession() (z. B. call_initialization_error) beendet die Sitzung sauber statt dauerhaft bei 'connecting' zu bleiben", async () => {
    startSessionMock.mockRejectedValue(new Error("[quota_exceeded] You've run out of credits."));
    const fetchMock = setupFetch();
    renderProvider();
    await driveToReady();

    await act(async () => {
      probe!.actions.startCall();
    });

    await waitForState((state) => state.phase === "ended");
    expect(probe?.state.endReason).toBe("startFailed");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/session/sess-1/end", expect.objectContaining({ body: JSON.stringify({ startFailed: true }) }));
    });
  });
});
