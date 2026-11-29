import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Legal } from "../../src/routes/Legal";
import { LocaleProvider } from "../../src/i18n/LocaleContext";

const sessionApi = vi.hoisted(() => ({ fetchSessionMode: vi.fn() }));
vi.mock("../../src/demo/session/api", () => sessionApi);

function modeResponse(qualityAnalysis: "off" | "claude_api") {
  return {
    mode: "test" as const,
    ticketing: true,
    maintenance: false,
    maintenanceMessage: "",
    capacityAvailable: true,
    scenarios: { shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } }, support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } }, hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } }, techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } } },
    qualityAnalysis,
  };
}

describe("Legal (Auftrag E9-01 Teil A)", () => {
  beforeEach(() => {
    sessionApi.fetchSessionMode.mockReset();
    sessionApi.fetchSessionMode.mockResolvedValue(modeResponse("off"));
  });

  it("rendert die drei Abschnitte B1-B3 mit Sprungankern, ohne die Kennungen B1/B2/B3", () => {
    render(
      <MemoryRouter>
        <Legal />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Anbieterkennzeichnung" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Datenschutzerklärung" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Hinweise zur Demo-Nutzung" })).toBeInTheDocument();

    expect(document.getElementById("anbieter")).not.toBeNull();
    expect(document.getElementById("datenschutz")).not.toBeNull();
    expect(document.getElementById("nutzung")).not.toBeNull();

    expect(screen.queryByText(/^B1 /)).not.toBeInTheDocument();
    expect(screen.queryByText(/^B2 /)).not.toBeInTheDocument();
    expect(screen.queryByText(/^B3 /)).not.toBeInTheDocument();
  });

  it("scrollt bei /impressum, /datenschutz, /nutzungshinweise zum jeweiligen Anker", () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    render(
      <MemoryRouter>
        <Legal anchor="datenschutz" />
      </MemoryRouter>,
    );

    expect(scrollSpy).toHaveBeenCalled();
  });

  it("zeigt die 'off'-Fassung von §6/§9 (Auftrag E9-02 §B5), solange der Modus nicht geladen ist", () => {
    render(
      <MemoryRouter>
        <Legal anchor="datenschutz" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 3, name: "6. Qualitätsanalyse" })).toBeInTheDocument();
    expect(screen.getByText(/Derzeit werden Gespräche nicht zur Qualitätsverbesserung ausgewertet/)).toBeInTheDocument();
    expect(screen.getByText(/sowie die WIIT AG\)\./)).toBeInTheDocument();
  });

  it("zeigt die 'claude_api'-Fassung von §6/§9, sobald GET /api/session/mode das meldet (Auftrag E9-02 §B5)", async () => {
    sessionApi.fetchSessionMode.mockResolvedValue(modeResponse("claude_api"));

    render(
      <MemoryRouter>
        <Legal anchor="datenschutz" />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { level: 3, name: "6. Freiwillige Qualitätsanalyse (nur mit Ihrer Einwilligung)" })).toBeInTheDocument();
    expect(screen.getByText(/nur mit Ihrer Einwilligung – Anthropic\)\./)).toBeInTheDocument();
  });

  // Auftrag E10-01c Teil C1: englische Fassung - eigene Überschriften, Hinweis mit Link auf die
  // deutsche Fassung, dieselbe "off"/"claude_api"-Modusunterscheidung wie auf Deutsch.
  it("rendert die englische Fassung mit eigenen Überschriften und dem Übersetzungshinweis mit Link auf die deutsche Seite", () => {
    render(
      <MemoryRouter initialEntries={["/en/privacy"]}>
        <LocaleProvider locale="en">
          <Routes>
            <Route path="/en/privacy" element={<Legal anchor="datenschutz" />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Provider Identification" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Notes on Using the Demo" })).toBeInTheDocument();

    expect(screen.getByText(/This is a translation for your convenience\./)).toBeInTheDocument();
    const germanLink = screen.getByRole("link", { name: "German version" });
    expect(germanLink).toHaveAttribute("href", "/datenschutz");
  });

  it("zeigt den Übersetzungshinweis nicht auf der deutschen Seite", () => {
    render(
      <MemoryRouter>
        <Legal />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/This is a translation for your convenience\./)).not.toBeInTheDocument();
    expect(screen.queryByText(/Kizárólag a/)).not.toBeInTheDocument();
  });

  // Auftrag E11-01b §1: ungarische Fassung - eigene Überschriften/Rechtstext, Hinweis mit Link
  // auf die deutsche Fassung, dieselbe "off"/"claude_api"-Modusunterscheidung wie auf Deutsch.
  it("rendert die ungarische Fassung mit eigenen Überschriften und dem Übersetzungshinweis mit Link auf die deutsche Seite", () => {
    render(
      <MemoryRouter initialEntries={["/hu/adatvedelem"]}>
        <LocaleProvider locale="hu">
          <Routes>
            <Route path="/hu/adatvedelem" element={<Legal anchor="datenschutz" />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Impresszum" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Adatvédelmi tájékoztató" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Tudnivalók a demó használatáról" })).toBeInTheDocument();

    expect(screen.getByText(/Ez a fordítás az Ön kényelmét szolgálja\./)).toBeInTheDocument();
    const germanLink = screen.getByRole("link", { name: "német nyelvű változat" });
    expect(germanLink).toHaveAttribute("href", "/datenschutz");
  });

  it("zeigt die ungarische 'off'-Fassung von §6/§9, solange der Modus nicht geladen ist", () => {
    render(
      <MemoryRouter initialEntries={["/hu/adatvedelem"]}>
        <LocaleProvider locale="hu">
          <Routes>
            <Route path="/hu/adatvedelem" element={<Legal anchor="datenschutz" />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 3, name: "6. Minőségi elemzés" })).toBeInTheDocument();
    expect(screen.queryByText(/sowie die WIIT AG\)\./)).not.toBeInTheDocument();
    expect(screen.getByText(/valamint a WIIT AG\)\./)).toBeInTheDocument();
  });

  it("zeigt die ungarische 'claude_api'-Fassung von §6/§9, sobald GET /api/session/mode das meldet", async () => {
    sessionApi.fetchSessionMode.mockResolvedValue(modeResponse("claude_api"));

    render(
      <MemoryRouter initialEntries={["/hu/adatvedelem"]}>
        <LocaleProvider locale="hu">
          <Routes>
            <Route path="/hu/adatvedelem" element={<Legal anchor="datenschutz" />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { level: 3, name: "6. Önkéntes minőségi elemzés – csak az Ön hozzájárulásával" })).toBeInTheDocument();
    expect(screen.getByText(/csak az Ön hozzájárulásával – az Anthropic\)\./)).toBeInTheDocument();
  });
});
