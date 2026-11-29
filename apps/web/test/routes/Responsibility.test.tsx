import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Responsibility } from "../../src/routes/Responsibility";
import { LocaleProvider } from "../../src/i18n/LocaleContext";

describe("Responsibility (Auftrag E9-05)", () => {
  it("rendert die deutsche Fassung mit acht Grundsätzen, sechs Schritten und Link auf die Datenschutzseite", () => {
    render(
      <MemoryRouter>
        <Responsibility />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Verantwortungsvoller Einsatz" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    expect(screen.getByRole("heading", { level: 2, name: "Umgesetzt in SIMEAS" })).toBeInTheDocument();
    const principleHeadings = ["Transparenz", "Datensparsamkeit", "Freiwilligkeit", "Kontrollierte Werkzeuge", "Schutz vor Manipulation", "Ehrliche Grenzen", "Nachvollziehbarkeit", "Auftragsverarbeitung"];
    for (const label of principleHeadings) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    expect(screen.getByRole("heading", { level: 2, name: "So würde Andreas KI-Assistenten in bestehende Prozesse einführen" })).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText(/1\. Verstehen/)).toBeInTheDocument();
    expect(screen.getByText(/6\. Betreiben und verbessern/)).toBeInTheDocument();

    const privacyLink = screen.getByRole("link", { name: "Datenschutzerklärung" });
    expect(privacyLink).toHaveAttribute("href", "/datenschutz");
  });

  it("rendert die englische Fassung mit eigenen Überschriften und Link auf die englische Datenschutzseite", () => {
    render(
      <MemoryRouter initialEntries={["/en/responsibility"]}>
        <LocaleProvider locale="en">
          <Routes>
            <Route path="/en/responsibility" element={<Responsibility />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Responsible use" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Implemented in SIMEAS" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(6);

    const privacyLink = screen.getByRole("link", { name: "privacy policy" });
    expect(privacyLink).toHaveAttribute("href", "/en/privacy");
  });

  it("rendert die ungarische Fassung mit eigenen Überschriften und Link auf die ungarische Datenschutzseite", () => {
    render(
      <MemoryRouter initialEntries={["/hu/felelosseg"]}>
        <LocaleProvider locale="hu">
          <Routes>
            <Route path="/hu/felelosseg" element={<Responsibility />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Felelősségteljes alkalmazás" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Megvalósítva a SIMEAS-ban" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(6);

    const privacyLink = screen.getByRole("link", { name: "adatvédelmi tájékoztatóban" });
    expect(privacyLink).toHaveAttribute("href", "/hu/adatvedelem");
  });
});
