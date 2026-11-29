// Auftrag E15-09g (Befund B-18): Die Szenarioroute regelt kein Szenario fest nach Sprache. Ob
// `/<sprache>/demo/<szenario>` den Ablauf zeigt oder zur Szenarioauswahl führt, folgt allein aus
// dem Freischaltstand (`GET /api/session/mode` -> `isScenarioStartable`), für alle Szenarien gleich.
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ScenarioIdSchema, type ReleasedWebLanguage, type ScenarioId } from "@simeas/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Die echten Abläufe (SDK, Sitzung) sind hier nicht Gegenstand - nur welcher Weg genommen wird.
vi.mock("../../src/demo/real/RealShopFlow", () => ({ RealShopFlow: () => <p>Ablauf shop</p> }));
vi.mock("../../src/demo/real-scenario/RealScenarioFlow", () => ({
  RealScenarioFlow: ({ scenario }: { scenario: string }) => <p>Ablauf {scenario}</p>,
}));

const LOCALES: readonly ReleasedWebLanguage[] = ["de", "en", "hu"];
const SELECTION: Record<ReleasedWebLanguage, string> = { de: "/demo", en: "/en/demo", hu: "/hu/demo" };
const CASES = ScenarioIdSchema.options.flatMap((scenario) => LOCALES.map((locale) => [scenario, locale] as const));

type Languages = Record<ReleasedWebLanguage, boolean>;
const ALL: Languages = { de: true, en: true, hu: true };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Freischaltstand: `scenario` mit den angegebenen Sprachen, alle übrigen voll startbar. */
function modeBody(scenario: ScenarioId, languages: Languages) {
  const scenarios = Object.fromEntries(
    ScenarioIdSchema.options.map((id) => [id, { enabled: true, agentConfigured: true, languages: id === scenario ? languages : ALL }]),
  );
  return { mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, scenarios };
}

function stubFetch(response: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(response));
}

// `useModeInfo` merkt sich den letzten Stand modulweit - je Test frisch laden.
async function renderRoute(scenario: string, locale: ReleasedWebLanguage) {
  vi.resetModules();
  const { DemoScenario } = await import("../../src/routes/DemoScenario");
  const { LocaleProvider } = await import("../../src/i18n/LocaleContext");
  const selection = SELECTION[locale];
  render(
    <MemoryRouter initialEntries={[`${selection}/${scenario}`]}>
      <Routes>
        <Route
          path={`${selection}/:scenario`}
          element={
            <LocaleProvider locale={locale}>
              <DemoScenario />
            </LocaleProvider>
          }
        />
        <Route path={selection} element={<p>Szenarioauswahl</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Szenarioroute ohne Sprachsonderregel (Auftrag E15-09g, B-18)", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it.each(CASES)("%s/%s: startbar gemeldet -> Ablauf, keine Umleitung", async (scenario, locale) => {
    stubFetch(async () => jsonResponse(modeBody(scenario, ALL)));
    await renderRoute(scenario, locale);
    expect(await screen.findByText(`Ablauf ${scenario}`)).toBeInTheDocument();
    expect(screen.queryByText("Szenarioauswahl")).toBeNull();
  });

  it.each(CASES)("%s/%s: in dieser Sprache nicht startbar -> Szenarioauswahl", async (scenario, locale) => {
    stubFetch(async () => jsonResponse(modeBody(scenario, { ...ALL, [locale]: false })));
    await renderRoute(scenario, locale);
    expect(await screen.findByText("Szenarioauswahl")).toBeInTheDocument();
    expect(screen.queryByText(`Ablauf ${scenario}`)).toBeNull();
  });

  it.each(CASES)("%s/%s: Modusabfrage fehlgeschlagen -> Ablauf, keine Umleitung", async (scenario, locale) => {
    stubFetch(async () => jsonResponse({ error: "internal" }, 500));
    await renderRoute(scenario, locale);
    expect(await screen.findByText(`Ablauf ${scenario}`)).toBeInTheDocument();
    expect(screen.queryByText("Szenarioauswahl")).toBeNull();
  });

  it("leitet nicht um, solange die Modusabfrage lädt", async () => {
    stubFetch(() => new Promise<Response>(() => undefined));
    await renderRoute("emotive", "en");
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Szenarioauswahl")).toBeNull();
    expect(screen.queryByText("Ablauf emotive")).toBeNull();
  });

  it("heutiger Stand (emotive nur de konfiguriert): de -> Ablauf, en/hu -> Szenarioauswahl", async () => {
    for (const locale of LOCALES) {
      stubFetch(async () => jsonResponse(modeBody("emotive", { de: true, en: false, hu: false })));
      await renderRoute("emotive", locale);
      if (locale === "de") expect(await screen.findByText("Ablauf emotive")).toBeInTheDocument();
      else expect(await screen.findByText("Szenarioauswahl")).toBeInTheDocument();
      document.body.innerHTML = "";
    }
  });

  it("ungültige Kennung -> Szenarioauswahl, unabhängig von der Modusabfrage", async () => {
    stubFetch(() => new Promise<Response>(() => undefined));
    await renderRoute("gibtsnicht", "de");
    expect(screen.getByText("Szenarioauswahl")).toBeInTheDocument();
  });
});
