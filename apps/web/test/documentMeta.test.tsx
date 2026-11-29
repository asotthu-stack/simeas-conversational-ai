import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { About } from "../src/routes/About";
import { Demo } from "../src/routes/Demo";
import { Home } from "../src/routes/Home";
import { HowItWorks } from "../src/routes/HowItWorks";
import { Legal } from "../src/routes/Legal";

const sessionApi = vi.hoisted(() => ({ fetchSessionMode: vi.fn() }));
vi.mock("../src/demo/session/api", () => sessionApi);

function metaDescription(): string | null {
  return document.querySelector('meta[name="description"]')?.getAttribute("content") ?? null;
}

/** Auftrag E9-04 §B1: pro Route document.title und <meta name="description"> (Vitest). */
describe("Dokumenttitel/-beschreibung je Route (Auftrag E9-04 §B1)", () => {
  beforeEach(() => {
    // jsdom kennt scrollIntoView nicht (wie test/routes/Legal.test.tsx) - Legal.tsx ruft es beim
    // Mount mit einem Anker auf.
    Element.prototype.scrollIntoView = vi.fn();
    sessionApi.fetchSessionMode.mockReset();
    sessionApi.fetchSessionMode.mockResolvedValue({
      mode: "test",
      ticketing: true,
      maintenance: false,
      maintenanceMessage: "",
      capacityAvailable: true,
      scenarios: { shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } }, support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } }, hotel: { enabled: true, agentConfigured: true, languages: { de: true, en: false } }, techsupport: { enabled: true, agentConfigured: true, languages: { de: true, en: false } } },
      qualityAnalysis: "off",
    });
  });

  it("/ setzt Titel und Beschreibung der Startseite", async () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("SIMEAS – Sprachassistenten, die Anliegen erledigen"));
    expect(metaDescription()).toContain("Fünf KI-Sprachassistenten buchen, bestellen und lösen Anliegen");
  });

  it("/demo setzt den Live-Demo-Titel", async () => {
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("Live-Demo – SIMEAS"));
    expect(metaDescription()).toContain("Reinigungsservice, technischer Support, Hotelrezeption, Bestellhotline und Patientenservice");
  });

  it("/so-funktioniert-es setzt den entsprechenden Titel", async () => {
    render(
      <MemoryRouter>
        <HowItWorks />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("So funktioniert es – SIMEAS"));
    expect(metaDescription()).toContain("Dialog, Wissen, Werkzeuge und Automatisierung");
  });

  it("/ueber setzt den Titel mit Andreas Sott", async () => {
    render(
      <MemoryRouter>
        <About />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("Über SIMEAS – ein Projekt von Andreas Sott"));
    expect(metaDescription()).toContain("Andreas Sott");
  });

  it("/rechtliches, /impressum, /datenschutz, /nutzungshinweise teilen sich denselben Titel", async () => {
    render(
      <MemoryRouter>
        <Legal anchor="datenschutz" />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("Rechtliches – SIMEAS"));
    expect(metaDescription()).toContain("Anbieterkennzeichnung, Datenschutzerklärung");
  });
});
