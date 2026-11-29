import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import type { ReleasedWebLanguage } from "@simeas/shared";
import { setActiveLocale } from "./index";
import { matchRoute, routePath, type RouteKey } from "./routes";

const LocaleContext = createContext<ReleasedWebLanguage>("de");

interface LocaleProviderProps {
  locale: ReleasedWebLanguage;
  children: ReactNode;
}

/**
 * Setzt die aktive Sprache für den React-Kontext UND für das Modul-Flag aus `i18n/index.ts`
 * (`setActiveLocale`) - bewusst direkt im Funktionskörper, nicht in einem `useEffect`: Kinder
 * dieser Komponente rufen beim ERSTEN Rendern bereits `t()`/`tf()` auf (z. B. `SiteHeader`), ein
 * Effekt liefe dafür zu spät und würde kurz die falsche Sprache zeigen. Jede sprachspezifische
 * Routengruppe in `App.tsx` hat ein eigenes `<Route>`-Element - ein Sprachwechsel navigiert also
 * immer zu einem neuen Element (nie derselben Komponenteninstanz mit nur geänderten Props), die
 * aktive Sprache ist daher beim nächsten Rendern garantiert aktuell.
 */
export function LocaleProvider({ locale, children }: LocaleProviderProps) {
  setActiveLocale(locale);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useLocale(): ReleasedWebLanguage {
  return useContext(LocaleContext);
}

/** Löst einen Routenschlüssel (Auftrag E10-01 §A2, `i18n/routes.ts`) in der aktuellen Sprache auf - für sprachrichtige interne Links/`navigate()`-Aufrufe. */
export function useLocalizedPath(): (key: RouteKey, params?: Record<string, string>) => string {
  const locale = useLocale();
  return (key, params) => routePath(key, locale, params);
}

function setHreflangLink(hreflang: string, href: string): void {
  let tag = document.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${hreflang}"]`);
  if (!tag) {
    tag = document.createElement("link");
    tag.rel = "alternate";
    tag.hreflang = hreflang;
    document.head.appendChild(tag);
  }
  tag.href = href;
}

/**
 * Auftrag E10-01 §A3, erweitert um Auftrag E11-01a: `<link rel="alternate"
 * hreflang="de|en|hu|x-default">` je Seite - läuft zentral in `SiteLayout` (einmal pro
 * Routenwechsel), unabhängig von der jeweiligen Routenkomponente. Deutsch bleibt ohne Präfix die
 * Standardsprache (PM-Entscheidung), deshalb zeigt `x-default` auf die deutsche Fassung. Absolute
 * URLs über `window.location.origin` - funktioniert unverändert auf test- und prod-Domain, ohne
 * eine zur Build-Zeit fest einkompilierte Basis-URL zu brauchen.
 */
export function useHreflangLinks(): void {
  const location = useLocation();
  useEffect(() => {
    const match = matchRoute(location.pathname);
    const origin = window.location.origin;
    const hrefFor = (locale: ReleasedWebLanguage) => `${origin}${match ? routePath(match.key, locale, match.params) : routePath("home", locale)}`;
    setHreflangLink("de", hrefFor("de"));
    setHreflangLink("en", hrefFor("en"));
    setHreflangLink("hu", hrefFor("hu"));
    setHreflangLink("x-default", hrefFor("de"));
  }, [location.pathname]);
}
