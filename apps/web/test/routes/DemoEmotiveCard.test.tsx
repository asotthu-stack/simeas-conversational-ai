import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeStoredTicket } from "../../src/demo/session/ticketStorage";
import { setActiveLocale } from "../../src/i18n";
import { LocaleProvider } from "../../src/i18n/LocaleContext";
import { Demo } from "../../src/routes/Demo";

type Status = { enabled: boolean; agentConfigured: boolean; languages: { de: boolean; en: boolean; hu: boolean } };

const OFF: Status = { enabled: false, agentConfigured: false, languages: { de: false, en: false, hu: false } };
const FOUR = { shop: OFF, support: OFF, techsupport: OFF, hotel: OFF };
const TICKET = { ticketToken: "tok-1", expiresAt: "2099-01-01T00:00:00.000Z", budgetRemainingSeconds: 500 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function setupFetch(scenarios: Record<string, Status>) {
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

async function renderDemo(locale: "de" | "en" | "hu") {
  render(
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <Demo />
      </LocaleProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByRole("group")).toBeInTheDocument());
  // Nach dem Laden von `/api/session/mode` stabil abwarten.
  await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 }).length).toBeGreaterThan(0));
}

describe("Demo: fünfte Karte Patientenservice (Auftrag E15-04a §1)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    writeStoredTicket(TICKET);
    setActiveLocale("de");
  });
  afterEach(() => setActiveLocale("de"));

  it("erscheint auf Deutsch, wenn enabled, agentConfigured und languages.de wahr sind - mit Untertitel und Etikett", async () => {
    setupFetch({ ...FOUR, emotive: { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } } });
    await renderDemo("de");

    const card = await screen.findByRole("radio", { name: /Patientenservice/ });
    expect(card).toHaveTextContent("SIMEAS DemoCare – einfühlsame Terminhotline");
    // E15-09i (B-22): zwei Absätze wie bei den vier anderen Karten, ohne den früheren Fiktiv-Zusatz.
    expect(card).toHaveTextContent("Der Agent hört einer aufgebrachten Anruferin ruhig zu, passt das Tempo an und findet zügig einen Ersatztermin.");
    expect(card).toHaveTextContent("Sichtbares Ergebnis: Der abgesagte Termin wird gelesen, freie Zeiten werden gesucht, ein Demo-Ersatztermin gebucht oder ein Vorgang für die Praxis angelegt.");
    expect(card).not.toHaveTextContent("Fiktive Beratungssituation mit KI");
    expect(card).toHaveTextContent("Gefühlsechtes Gespräch");
    expect(card).not.toHaveTextContent("Neu");
  });

  it("fehlt im heutigen Zustand (abgeschaltet, ohne Agent) - weder Karte noch 'folgt'-Platzhalter", async () => {
    setupFetch({ ...FOUR, emotive: OFF });
    await renderDemo("de");

    expect(screen.queryByText("Patientenservice")).not.toBeInTheDocument();
    expect(screen.getAllByText("folgt")).toHaveLength(4);
  });

  it("fehlt, wenn agentConfigured falsch ist, auch bei enabled und languages.de", async () => {
    setupFetch({ ...FOUR, emotive: { enabled: true, agentConfigured: false, languages: { de: true, en: false, hu: false } } });
    await renderDemo("de");

    expect(screen.queryByText("Patientenservice")).not.toBeInTheDocument();
  });

  it.each(["en", "hu"] as const)("fehlt auf %s und die Auswahl zeigt weiter genau vier Karten, auch wenn Deutsch freigeschaltet ist", async (locale) => {
    setupFetch({ ...FOUR, emotive: { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } } });
    await renderDemo(locale);

    expect(screen.queryByText("Patientenservice")).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });
});
