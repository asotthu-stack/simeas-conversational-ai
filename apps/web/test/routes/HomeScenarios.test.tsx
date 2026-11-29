import { render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Status = { enabled: boolean; agentConfigured: boolean; languages: { de: boolean; en: boolean; hu: boolean } };

const ON: Status = { enabled: true, agentConfigured: true, languages: { de: true, en: false, hu: false } };
const FOUR = { shop: ON, support: ON, techsupport: ON, hotel: ON };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubMode(scenarios: Record<string, Status>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, scenarios })),
  );
}

// `Home` merkt sich den letzten Freischaltstand modulweit - je Test frisch laden.
async function renderHome(locale: "de" | "en" | "hu") {
  vi.resetModules();
  const { Home } = await import("../../src/routes/Home");
  const { LocaleProvider } = await import("../../src/i18n/LocaleContext");
  render(
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <Home />
      </LocaleProvider>
    </MemoryRouter>,
  );
}

function scenarioSection(): HTMLElement {
  return document.querySelector('section[aria-labelledby="scenarios-heading"]') as HTMLElement;
}

describe("Startseite: Patientenservice-Karte (Auftrag E15-07d §1)", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("zeigt fünf Karten auf Deutsch, wenn der Patientenservice startbar ist - mit Untertitel und Etikett", async () => {
    stubMode({ ...FOUR, emotive: ON });
    await renderHome("de");
    const section = scenarioSection();
    await waitFor(() => expect(within(section).getAllByRole("article")).toHaveLength(5));
    const card = within(section).getByRole("heading", { level: 3, name: "Patientenservice" }).closest("article") as HTMLElement;
    expect(within(card).getByText("SIMEAS DemoCare – einfühlsame Terminhotline")).toBeInTheDocument();
    expect(within(card).getByText("Gefühlsechtes Gespräch")).toBeInTheDocument();
    expect(card.querySelector("img")).not.toBeNull();
  });

  it.each(["en", "hu"] as const)("zeigt vier Karten auf %s, wenn der Patientenservice dort nicht startbar ist", async (locale) => {
    stubMode({ ...FOUR, emotive: ON });
    await renderHome(locale);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(scenarioSection()).getAllByRole("article")).toHaveLength(4);
  });

  it("zeigt vier Karten, wenn die Freigabe fehlt", async () => {
    stubMode({ ...FOUR, emotive: { ...ON, enabled: false } });
    await renderHome("de");
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(scenarioSection()).getAllByRole("article")).toHaveLength(4);
  });

  it("zeigt bei fehlgeschlagener Abfrage die vier bekannten Karten ohne Fehlermeldung", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await renderHome("de");
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const section = scenarioSection();
    expect(within(section).getAllByRole("article")).toHaveLength(4);
    expect(within(section).queryByRole("alert")).toBeNull();
    expect(within(section).queryByText("Patientenservice")).toBeNull();
  });

  it("zeigt während die Abfrage läuft bereits die vier Karten", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    await renderHome("de");
    expect(within(scenarioSection()).getAllByRole("article")).toHaveLength(4);
  });
});
