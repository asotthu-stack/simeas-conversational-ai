import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RELEASED_WEB_LANGUAGES } from "@simeas/shared";
import { EnglishAvailableBanner } from "../../src/components/EnglishAvailableBanner";
import { LanguageSelect } from "../../src/components/LanguageSelect";
import de from "../../src/i18n/de.json";
import { setActiveLocale, t, type TranslationKey } from "../../src/i18n";
import { formatCurrencyEur, formatDate, formatTime } from "../../src/i18n/format";
import { LocaleProvider } from "../../src/i18n/LocaleContext";
import { matchRoute, routePath, ROUTE_KEYS } from "../../src/i18n/routes";

// `LocaleProvider` setzt beim Rendern synchron das Modul-Flag aus `i18n/index.ts` (Auftrag E10-01
// §A1) - das überlebt sonst über das Testende hinaus und würde nachfolgende, von keinem eigenen
// `LocaleProvider` umschlossene Tests (z. B. `EnglishAvailableBanner` unten) mit der falschen
// aktiven Sprache starten lassen. Vor jedem Test zurück auf den Standard "de".
beforeEach(() => {
  setActiveLocale("de");
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{`${location.pathname}${location.hash}`}</span>;
}

// Auftrag E10-01 §A1/§A2/§A7: zentrale Pfadtabelle - Deutsch ohne Präfix, Englisch unter /en,
// beide Richtungen (routePath -> matchRoute) müssen für jeden RouteKey/jede Sprache zueinander invers sein.
describe("Zentrale Pfadtabelle (Auftrag E10-01 §A2)", () => {
  it("routePath/matchRoute sind für alle RouteKeys in beiden Sprachen zueinander invers", () => {
    for (const locale of RELEASED_WEB_LANGUAGES) {
      for (const key of ROUTE_KEYS) {
        if (key === "demoScenario") continue;
        const path = routePath(key, locale);
        const match = matchRoute(path);
        expect(match).toEqual({ locale, key, params: {} });
      }
    }
  });

  it("demoScenario ersetzt den :scenario-Platzhalter und matchRoute liefert ihn als Parameter zurück", () => {
    const path = routePath("demoScenario", "en", { scenario: "hotel" });
    expect(path).toBe("/en/demo/hotel");
    expect(matchRoute(path)).toEqual({ locale: "en", key: "demoScenario", params: { scenario: "hotel" } });
  });

  it("matchRoute liefert null für nicht lokalisierte Pfade (z. B. /admin)", () => {
    expect(matchRoute("/admin/overview")).toBeNull();
  });
});

describe("LanguageSelect führt auf das Gegenstück der anderen Sprache (Auftrag E10-01 §A2/§A7)", () => {
  it("wechselt von einer deutschen Unterseite mit #code= auf die entsprechende englische Seite, Fragment bleibt erhalten", () => {
    render(
      <MemoryRouter initialEntries={["/so-funktioniert-es#code=ABCDEFGH"]}>
        <LocaleProvider locale="de">
          <LanguageSelect label="Sprache" />
          <LocationProbe />
        </LocaleProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Sprache" }), { target: { value: "en" } });

    expect(screen.getByTestId("location").textContent).toBe("/en/how-it-works#code=ABCDEFGH");
  });

  it("wechselt von einer englischen Unterseite zurück auf die entsprechende deutsche Seite", () => {
    render(
      <MemoryRouter initialEntries={["/en/about"]}>
        <LocaleProvider locale="en">
          <LanguageSelect label="Language" />
          <LocationProbe />
        </LocaleProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "de" } });

    expect(screen.getByTestId("location").textContent).toBe("/ueber");
  });

  // Auftrag E11-01a §2: dritte Sprache im Umschalter, Fragment bleibt erhalten wie bei DE<->EN.
  it("wechselt von einer deutschen Unterseite mit #code= auf die entsprechende ungarische Seite, Fragment bleibt erhalten", () => {
    render(
      <MemoryRouter initialEntries={["/so-funktioniert-es#code=ABCDEFGH"]}>
        <LocaleProvider locale="de">
          <LanguageSelect label="Sprache" />
          <LocationProbe />
        </LocaleProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Sprache" }), { target: { value: "hu" } });

    expect(screen.getByTestId("location").textContent).toBe("/hu/igy-mukodik#code=ABCDEFGH");
  });

  it("wechselt von einer ungarischen Unterseite zurück auf die entsprechende deutsche Seite", () => {
    render(
      <MemoryRouter initialEntries={["/hu/rolunk"]}>
        <LocaleProvider locale="hu">
          <LanguageSelect label="Nyelv" />
          <LocationProbe />
        </LocaleProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Nyelv" }), { target: { value: "de" } });

    expect(screen.getByTestId("location").textContent).toBe("/ueber");
  });
});

// Auftrag E10-01 §A1: en.json lässt admin.* bewusst aus - t()/tf() fallen für diese Schlüssel auf
// das deutsche Wörterbuch zurück (Admin-Bereich bleibt deutsch, PM-Entscheidung).
describe("t() Rückfall auf de für admin.*-Schlüssel (Auftrag E10-01 §A1/§A7)", () => {
  it("liefert für einen admin.*-Schlüssel mit locale=en denselben Text wie de.json", () => {
    const deDictionary: Record<string, string> = de;
    const adminKey = Object.keys(deDictionary).find((key) => key.startsWith("admin.")) as TranslationKey | undefined;
    expect(adminKey).toBeDefined();
    expect(t(adminKey as TranslationKey, "en")).toBe(deDictionary[adminKey as string]);
  });
});

// Auftrag E10-01 §A4: en-GB-Stil (Tag/Monat/Jahr, 24-Stunden-Uhr, Euro) statt en-US, über den
// zentralen Formatierungshelfer - timeZone explizit UTC gesetzt, damit der Test umgebungsunabhängig bleibt.
describe("Formatierungshelfer de-DE/en-GB (Auftrag E10-01 §A4)", () => {
  it("formatiert Datum als TT.MM.JJJJ (de) bzw. TT/MM/JJJJ (en)", () => {
    const iso = "2026-03-04T12:00:00.000Z";
    expect(formatDate("de", iso, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })).toBe("04.03.2026");
    expect(formatDate("en", iso, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })).toBe("04/03/2026");
  });

  it("formatiert die Uhrzeit in beiden Sprachen im 24-Stunden-Format (keine en-US-AM/PM-Anzeige)", () => {
    const iso = "2026-03-04T15:30:00.000Z";
    expect(formatTime("de", iso, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })).toBe("15:30");
    expect(formatTime("en", iso, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })).toBe("15:30");
  });

  it("formatiert Euro-Beträge mit Komma (de) bzw. Punkt als Dezimaltrennzeichen (en)", () => {
    expect(formatCurrencyEur("de", 1234.5)).toMatch(/1\.234,50\s?€/);
    expect(formatCurrencyEur("en", 1234.5)).toMatch(/€\s?1,234.50/);
  });

  // Auftrag E11-01a: hu-HU - Jahr zuerst (Y. M. D.), 24-Stunden-Uhr, Dezimalkomma, Euro mit "€"
  // (nicht CLDR-Standard "EUR" - siehe `currencyDisplay: "narrowSymbol"` in `format.ts`).
  it("formatiert Datum/Uhrzeit/Euro auf Ungarisch (hu-HU)", () => {
    const iso = "2026-03-04T15:30:00.000Z";
    expect(formatDate("hu", iso, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })).toBe("2026. 03. 04.");
    expect(formatTime("hu", iso, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })).toBe("15:30");
    expect(formatCurrencyEur("hu", 1234.5)).toMatch(/1234,50\s€/);
  });
});

// Auftrag E10-01 §A5: keine automatische Umleitung - nur ein schließbarer Hinweis auf deutschen
// Seiten, wenn die Browsersprache nicht Deutsch ist; die Wahl wird in localStorage gemerkt.
describe("EnglishAvailableBanner (Auftrag E10-01 §A5/§A7)", () => {
  const originalLanguage = window.navigator.language;

  function setBrowserLanguage(language: string) {
    Object.defineProperty(window.navigator, "language", { value: language, configurable: true });
  }

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    setBrowserLanguage(originalLanguage);
  });

  it("erscheint auf einer deutschen Seite, wenn die Browsersprache nicht Deutsch ist, mit Link auf die englische Entsprechung", () => {
    setBrowserLanguage("en-US");
    render(
      <MemoryRouter initialEntries={["/so-funktioniert-es"]}>
        <EnglishAvailableBanner />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/en/how-it-works");
  });

  // Auftrag E11-01a §2: ungarische Browsersprache führt auf die ungarische Entsprechung (nicht
  // auf Englisch als Rückfall).
  it("erscheint auf einer deutschen Seite, wenn die Browsersprache Ungarisch ist, mit Link auf die ungarische Entsprechung", () => {
    setBrowserLanguage("hu-HU");
    render(
      <MemoryRouter initialEntries={["/so-funktioniert-es"]}>
        <EnglishAvailableBanner />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/hu/igy-mukodik");
  });

  it("erscheint nicht, wenn die Browsersprache Deutsch ist", () => {
    setBrowserLanguage("de-DE");
    const { container } = render(
      <MemoryRouter initialEntries={["/"]}>
        <EnglishAvailableBanner />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("merkt sich das Schließen in localStorage und erscheint danach nicht erneut", () => {
    setBrowserLanguage("en-US");
    const { unmount } = render(
      <MemoryRouter initialEntries={["/"]}>
        <EnglishAvailableBanner />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /schließen/i }));
    unmount();

    const { container } = render(
      <MemoryRouter initialEntries={["/"]}>
        <EnglishAvailableBanner />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
