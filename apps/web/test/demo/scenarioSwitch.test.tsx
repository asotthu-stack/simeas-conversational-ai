// Auftrag E8-14b Punkt A (Rest von E8-14 §4): Belegt, dass ein Szenariowechsel (hier Hotel -> Shop,
// über den echten Bedienweg "Szenario wechseln" -> `/demo` -> neue Szenariokarte) die vorherige
// Sitzung vollständig abschließt, BEVOR die neue Sitzung startet: Backend-`/end` aufgerufen, SDK-
// Sitzung beendet und keine offene Mikrofonspur übrig (Zähler im gemockten `@elevenlabs/react`,
// siehe `trackState.openTracks` - im echten SDK übernimmt das `ConversationProvider`s eigener
// Aufräum-Effekt beim Aushängen, siehe `node_modules/@elevenlabs/react/dist/conversation/
// ConversationProvider.js`; dieses Verhalten unverändert vorausgesetzt, hier wird nur geprüft,
// dass UNSER Baum (RealSessionProvider/RealScenarioSessionProvider) beim Wechsel tatsächlich
// aushängt statt an derselben Stelle weiterzuleben).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoScenario } from "../../src/routes/DemoScenario";

const trackState = vi.hoisted(() => ({ openTracks: 0 }));

vi.mock("@elevenlabs/react", async () => {
  const react = await import("react");
  return {
    // Passthrough - das reale Aufräumen beim Aushängen wird hier bewusst in `useConversation`
    // nachgebildet (siehe unten), nicht in `ConversationProvider`, um ohne zusätzlichen Kontext
    // auszukommen; in der App hängen beide immer gemeinsam (siehe RealShopFlowImpl/
    // RealScenarioFlowImpl: `ConversationProvider` umschließt direkt den jeweiligen SessionProvider).
    ConversationProvider: ({ children }: { children: React.ReactNode }) => children,
    useConversation: (config: { onConnect?: () => void }) => {
      const activeRef = react.useRef(false);
      const configRef = react.useRef(config);
      configRef.current = config;
      react.useEffect(
        () => () => {
          if (activeRef.current) {
            trackState.openTracks -= 1;
            activeRef.current = false;
          }
        },
        [],
      );
      return {
        startSession: async () => {
          trackState.openTracks += 1;
          activeRef.current = true;
          configRef.current.onConnect?.();
        },
        endSession: async () => {
          if (activeRef.current) {
            trackState.openTracks -= 1;
            activeRef.current = false;
          }
        },
      };
    },
  };
});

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

const FUTURE = new Date(Date.now() + 900_000).toISOString();
const HOTEL_SESSION = { sessionId: "sess-hotel-1", sessionToken: "h".repeat(64), conversationToken: "conv-hotel-1", agentId: "agent_hotel_test", budgetSeconds: 900, expiresAt: FUTURE };
const SHOP_SESSION = { sessionId: "sess-shop-1", sessionToken: "s".repeat(64), conversationToken: "conv-shop-1", agentId: "agent_shop_test", budgetSeconds: 900, expiresAt: FUTURE };
const HOTEL_ROLE_OPTION = { id: "HT-G301", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer", visibleIds: ["HT-G301"] };
const HOTEL_ROLE = { id: "HT-G301", scenario: "hotel", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer", contact: "anna.seidel@example.com" };
const EMPTY_HOTEL_STATE = { role: { id: "HT-G301", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer" }, bookings: [], activeQuote: null, guestRequests: [], occupancy: [], outbox: [], t0Date: "2026-09-26" };
const EMPTY_SHOP_STATE = { catalog: [], customer: null, cart: { items: [], total_eur: 0, status: "open", version: 1 }, order: null };
const MODE_INFO = {
  mode: "test",
  ticketing: false,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    techsupport: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    hotel: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  },
};

function setupFetch() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    if (url.includes("/api/session/mode")) return jsonResponse(MODE_INFO);
    if (url.includes("/api/session/roles")) return jsonResponse({ roles: [HOTEL_ROLE_OPTION] });
    if (url === "/api/session/start" && method === "POST") {
      const body = JSON.parse((init?.body as string) ?? "{}") as { scenario: string };
      return jsonResponse(body.scenario === "hotel" ? HOTEL_SESSION : SHOP_SESSION, 201);
    }
    if (url.match(/\/role$/) && method === "POST") return jsonResponse({ ok: true, role: HOTEL_ROLE });
    if (url.match(/\/role/)) return jsonResponse({ role: HOTEL_ROLE, locked: false });
    if (url.includes("/hotel/state")) return jsonResponse(EMPTY_HOTEL_STATE);
    if (url.includes("/shop/state")) return jsonResponse(EMPTY_SHOP_STATE);
    if (url.endsWith("/end") && method === "POST") return jsonResponse({ id: "x", state: "ended" });
    if (url.match(/\/api\/session\/[^/]+$/)) return jsonResponse({ id: "x", scenario: "hotel", state: "active", remainingSeconds: 500 });
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function driveHotelToActive() {
  await screen.findByRole("textbox", { name: "Testcode" }, { timeout: 5000 });
  fireEvent.change(screen.getByRole("textbox", { name: "Testcode" }), { target: { value: "test-code-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByRole("button", { name: "Mikrofon prüfen" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Mikrofon prüfen" }));
  await screen.findByRole("button", { name: "Verstanden, weiter" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Verstanden, weiter" }));
  const roleGroup = await screen.findByRole("radiogroup", { name: "Rolle auswählen" }, { timeout: 5000 });
  fireEvent.click(within(roleGroup).getAllByRole("radio")[0]);
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByRole("button", { name: "Gespräch starten" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Gespräch starten" }));
  await screen.findByRole("tablist", {}, { timeout: 5000 });
}

async function driveShopToActive() {
  await screen.findByRole("textbox", { name: "Testcode" }, { timeout: 5000 });
  fireEvent.change(screen.getByRole("textbox", { name: "Testcode" }), { target: { value: "test-code-456" } });
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByRole("button", { name: "Mikrofon prüfen" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Mikrofon prüfen" }));
  await screen.findByRole("button", { name: "Verstanden, weiter" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Verstanden, weiter" }));
  await screen.findByRole("radiogroup", { name: "Kundenrolle" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("radio", { name: /Ohne Kundenkonto/ }));
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByRole("button", { name: "Gespräch starten" }, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Gespräch starten" }));
  await screen.findByRole("tablist", {}, { timeout: 5000 });
}

describe("Szenariowechsel Hotel -> Shop (Auftrag E8-14b Punkt A)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    trackState.openTracks = 0;
    vi.stubGlobal("EventSource", FakeEventSource);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("beendet die Hotel-Sitzung (Backend-/end, SDK-Sitzung, 0 offene Spuren) vollständig, bevor die neue Shop-Sitzung startet", async () => {
    const fetchMock = setupFetch();

    render(
      <MemoryRouter initialEntries={["/demo/hotel"]}>
        <Routes>
          <Route path="/demo/:scenario" element={<DemoScenario />} />
          <Route path="/demo" element={<Link to="/demo/shop">Weiter zur Szenariowahl</Link>} />
        </Routes>
      </MemoryRouter>,
    );

    await driveHotelToActive();
    await waitFor(() => expect(trackState.openTracks).toBe(1));

    // "Szenario wechseln" -> Bestätigung "Ja": beendet die Hotel-Sitzung (Backend + SDK) und
    // navigiert nach `/demo` (Auftrag E8-02, ScenarioControlBar.handleSwitchScenario).
    // Der Knopf erscheint doppelt (Desktop- und Mobil-Steuerleiste, beide gleichzeitig im DOM,
    // nur per CSS ausgeblendet - jsdom kennt keine Media Queries) - beide Male derselbe Zustand.
    fireEvent.click(screen.getAllByRole("button", { name: "Szenario wechseln" })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: "Ja" })[0]);

    await screen.findByText("Weiter zur Szenariowahl", {}, { timeout: 5000 });
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/session/${HOTEL_SESSION.sessionId}/end`, expect.objectContaining({ method: "POST" })),
    );
    await waitFor(() => expect(trackState.openTracks).toBe(0));

    // Von der Szenariowahl zur neuen Karte (hier direkt zu Shop) - derselbe Weg wie ein Klick auf eine Szenariokarte.
    fireEvent.click(screen.getByText("Weiter zur Szenariowahl"));

    await driveShopToActive();
    expect(fetchMock).toHaveBeenCalledWith("/api/session/start", expect.objectContaining({ method: "POST" }));
    await waitFor(() => expect(trackState.openTracks).toBe(1));
  });
});
