import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeStoredTicket } from "../../src/demo/session/ticketStorage";
import { Demo } from "../../src/routes/Demo";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const TICKET = { ticketToken: "tok-1", expiresAt: "2099-01-01T00:00:00.000Z", budgetRemainingSeconds: 500 };

function setupFetch(scenarios: Record<string, { enabled: boolean; agentConfigured: boolean; languages: { de: boolean; en: boolean } }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/session/mode")) {
        return jsonResponse({ mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, scenarios });
      }
      if (url.includes("/api/ticket/status")) {
        return jsonResponse({ state: "issued", budgetRemainingSeconds: TICKET.budgetRemainingSeconds, expiresAt: TICKET.expiresAt });
      }
      return jsonResponse({}, 404);
    }),
  );
}

describe("Demo: Startkarten-Zustände startbar/folgt (Auftrag E8-02 §1)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    writeStoredTicket(TICKET);
  });

  it("zeigt ein Szenario nur dann als startbar, wenn es freigeschaltet UND ein Agent konfiguriert ist - sonst 'folgt'", async () => {
    setupFetch({
      shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
      support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
      techsupport: { enabled: true, agentConfigured: false, languages: { de: false, en: false } },
      hotel: { enabled: false, agentConfigured: true, languages: { de: false, en: false } },
    });

    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("group", { name: "Szenario auswählen" })).toBeInTheDocument());

    // Startbar: shop und support -> anwählbare Karten (role="radio").
    expect(screen.getByRole("radio", { name: /Bestell-Hotline/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Support-Hotline/ })).toBeInTheDocument();

    // Nicht startbar (kein Agent bzw. deaktiviert): "folgt"-Badge, keine radio-Rolle.
    expect(screen.queryByRole("radio", { name: /Technischer Support/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Hotel-Rezeption/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("folgt")).toHaveLength(2);
  });

  it("zeigt alle Szenarien als 'folgt', solange keines freigeschaltet/konfiguriert ist", async () => {
    setupFetch({
      shop: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    });

    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("group", { name: "Szenario auswählen" })).toBeInTheDocument());
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getAllByText("folgt")).toHaveLength(4);
  });
});

const ALL_STARTABLE = {
  shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  techsupport: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
  hotel: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
};

describe("Demo: Code-only-Einstieg für Testtickets (Auftrag E8-10d §2)", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  function setupCodeOnlyFetch() {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/session/mode")) {
          return jsonResponse({ mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, scenarios: ALL_STARTABLE });
        }
        if (url.includes("/api/ticket/request") || url.includes("/api/ticket/redeem")) {
          calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : undefined });
          if (url.includes("/api/ticket/request")) {
            return jsonResponse({ ok: true, message: "..." }, 202);
          }
          return jsonResponse({ ticketToken: "tok-test", expiresAt: "2099-01-01T00:00:00.000Z", budgetRemainingSeconds: 1800 });
        }
        return jsonResponse({}, 404);
      }),
    );
    return calls;
  }

  it('"Ich habe bereits einen Zugangscode" führt zu Schritt 2, ohne eine E-Mail-Anforderung zu senden', async () => {
    const calls = setupCodeOnlyFetch();
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Ich habe bereits einen Zugangscode" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugangscode eingeben" })).toBeInTheDocument());
    expect(calls.some((c) => c.url.includes("/api/ticket/request"))).toBe(false);
    expect(screen.queryByRole("button", { name: /Erneut senden/ })).not.toBeInTheDocument();
  });

  it("löst ohne E-Mail ein (kein email-Feld im Redeem-Payload) und landet danach auf Schritt 3 mit vier Szenariokarten", async () => {
    const calls = setupCodeOnlyFetch();
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Ich habe bereits einen Zugangscode" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugangscode eingeben" })).toBeInTheDocument());

    fireEvent.change(screen.getByRole("textbox", { name: "Zugangscode" }), { target: { value: "ABCD2345" } });
    fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));

    await waitFor(() => expect(screen.getByRole("group", { name: "Szenario auswählen" })).toBeInTheDocument());
    expect(screen.getAllByRole("radio")).toHaveLength(4);

    const redeemCall = calls.find((c) => c.url.includes("/api/ticket/redeem"));
    expect(redeemCall?.body).toEqual({ code: "ABCD2345" });
  });

  it('zeigt "Erneut senden" nur, wenn zuvor eine E-Mail-Anforderung gesendet wurde, und sendet acceptTerms:true mit (Auftrag E9-01 Teil B)', async () => {
    const calls = setupCodeOnlyFetch();
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: "besucher@example.org" } });
    fireEvent.click(screen.getByLabelText(/mindestens 16 Jahre alt/));
    fireEvent.click(screen.getByRole("button", { name: "Zugangscode anfordern" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugangscode eingeben" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Erneut senden/ })).toBeInTheDocument();
    const requestCall = calls.find((c) => c.url.includes("/api/ticket/request"));
    expect(requestCall?.body).toMatchObject({ acceptTerms: true });
  });

  it('"Zugangscode anfordern" bleibt deaktiviert, bis das Pflicht-Kästchen angehakt ist (Auftrag E9-01 Teil B, B4.3)', async () => {
    setupCodeOnlyFetch();
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: "besucher@example.org" } });
    expect(screen.getByRole("button", { name: "Zugangscode anfordern" })).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/mindestens 16 Jahre alt/));
    expect(screen.getByRole("button", { name: "Zugangscode anfordern" })).not.toBeDisabled();
  });

  it('"Zurück" auf Schritt 2 führt zur Startkarte zurück', async () => {
    setupCodeOnlyFetch();
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Ich habe bereits einen Zugangscode" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugangscode eingeben" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Zurück" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
  });
});

describe("Demo: /demo#code=... springt direkt in Schritt 2 (Auftrag E9-04 §A4)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/demo");
  });

  function setupFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/session/mode")) {
          return jsonResponse({ mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, scenarios: ALL_STARTABLE });
        }
        return jsonResponse({}, 404);
      }),
    );
  }

  it("füllt den Code aus dem Fragment vor, springt zu Schritt 2 und entfernt das Fragment aus der Adresszeile", async () => {
    setupFetch();
    window.location.hash = "#code=ABCD2345";

    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugangscode eingeben" })).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Zugangscode" })).toHaveValue("ABCD2345");
    expect(window.location.hash).toBe("");
  });

  it("ohne Fragment bleibt Schritt 1 (E-Mail) wie gewohnt", async () => {
    setupFetch();

    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Zugang zur Demo" })).toBeInTheDocument());
  });
});
