import { render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RealControlBar } from "../../../../src/demo/real/components/RealControlBar";
import { RealSessionProvider, useRealSession } from "../../../../src/demo/real/RealSessionContext";

vi.mock("@elevenlabs/react", () => ({
  // Das echte SDK ruft `onConnect` auf, sobald die WebRTC-Verbindung steht - die Sitzung wird erst
  // dadurch "active" (siehe RealSessionContext.tsx: `SDK_CONNECTED` kommt ausschließlich von dort).
  useConversation: (config: { onConnect: () => void }) => ({
    startSession: vi.fn().mockImplementation(async () => {
      config.onConnect();
    }),
    endSession: vi.fn(),
  }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener(): void {}
  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
}

const TICKET = { ticketToken: "tt-1", expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), budgetRemainingSeconds: 780 };
const STARTED_SESSION = {
  sessionId: "sess-1",
  sessionToken: "a".repeat(64),
  conversationToken: "conv-1",
  agentId: "agent_shop_test",
  budgetSeconds: 780,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
};
const EMPTY_SHOP_STATE = { catalog: [], customer: null, cart: { items: [], total_eur: 0, status: "open", version: 1 }, order: null };

/** Fährt den Start-Flow ausgehend von einem bereits in sessionStorage gespeicherten Ticket bis "active". */
function DriveToActive() {
  const { state, actions } = useRealSession();
  useEffect(() => {
    if (state.startStep === "micCheck") actions.runMicCheck();
    else if (state.startStep === "privacy") actions.acceptPrivacy();
    else if (state.startStep === "customer") actions.confirmCustomerSelection();
    else if (state.startStep === "ready") actions.startCall();
  }, [state.startStep, actions]);
  return state.phase === "active" ? <RealControlBar /> : null;
}

describe("RealControlBar: Ticket-Restbudget (Auftrag E6-02 §4)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem("simeas.demo.ticket", JSON.stringify(TICKET));
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/session/mode")) return jsonResponse({ mode: "test", ticketing: true, maintenance: false, capacityAvailable: true });
        if (url === "/api/session/start") return jsonResponse(STARTED_SESSION, 201);
        if (url.includes("/shop/state")) return jsonResponse(EMPTY_SHOP_STATE);
        return jsonResponse({}, 404);
      }),
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
  });

  it("skips testCode/unavailable via the stored ticket and shows its remaining budget under the session timer", async () => {
    render(
      <MemoryRouter>
        <RealSessionProvider>
          <DriveToActive />
        </RealSessionProvider>
      </MemoryRouter>,
    );

    // Restzeit der Sitzung (780s = 13:00) und das Ticket-Restbudget zeigen denselben Wert, weil das
    // reservierte Sitzungsbudget einer Ticket-Sitzung stets exakt dem Ticket-Restbudget zu Sitzungsstart
    // entspricht (Auftrag E6-02 §4, siehe Kommentar in RealControlBar.tsx).
    await waitFor(() => expect(screen.getByText("13:00")).toBeInTheDocument());
    expect(screen.getByText("Ticket: noch 13:00")).toBeInTheDocument();
  });
});
