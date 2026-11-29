import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Practice } from "../../src/routes/Practice";
import { LocaleProvider } from "../../src/i18n/LocaleContext";

describe("Practice (Auftrag E9-05)", () => {
  it("rendert die deutsche Fassung mit Überschrift, Kennzahlentabelle und drei Beispielen", () => {
    render(
      <MemoryRouter>
        <Practice />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Aus der Praxis" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    expect(screen.getByRole("heading", { level: 2, name: "Kennzahlen aus dem Testbetrieb" })).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(table).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Kennzahl" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Wert" })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "Erfolgreiche Werkzeugaufrufe" })).toBeInTheDocument();
    expect(screen.getByText("97 %")).toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 2, name: "Beispiel 1: Vom Gesprächsprotokoll zur besseren Antwort" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Beispiel 2: Das stille Gespräch – Fehler erkennen, belegen, beheben" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Beispiel 3: Kosten und Missbrauch im Griff" })).toBeInTheDocument();

    // Beispiel 3 hat im freigegebenen Text nur drei statt vier Teile (keine Befunde/Analyse).
    expect(screen.getAllByText("Ausgangslage")).toHaveLength(3);
    expect(screen.getByText("Befunde")).toBeInTheDocument();
    expect(screen.getByText("Analyse")).toBeInTheDocument();
    expect(screen.getAllByText("Maßnahmen")).toHaveLength(3);
    expect(screen.getAllByText("Ergebnis")).toHaveLength(3);
  });

  it("rendert die englische Fassung mit eigener Überschrift und Tabelle", () => {
    render(
      <MemoryRouter initialEntries={["/en/in-practice"]}>
        <LocaleProvider locale="en">
          <Routes>
            <Route path="/en/in-practice" element={<Practice />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "In practice" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Metrics from the test phase" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Example 3: Costs and misuse under control" })).toBeInTheDocument();
    expect(screen.getByText("97%")).toBeInTheDocument();
  });

  it("rendert die ungarische Fassung mit eigener Überschrift und Tabelle", () => {
    render(
      <MemoryRouter initialEntries={["/hu/a-gyakorlatban"]}>
        <LocaleProvider locale="hu">
          <Routes>
            <Route path="/hu/a-gyakorlatban" element={<Practice />} />
          </Routes>
        </LocaleProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "A gyakorlatban" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Mérőszámok a tesztüzemből" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "3. példa: Költségek és visszaélések kézben tartása" })).toBeInTheDocument();
    expect(screen.getByText("97%")).toBeInTheDocument();
  });
});
