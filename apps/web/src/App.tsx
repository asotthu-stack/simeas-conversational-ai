import { Suspense, lazy } from "react";
import { Outlet, Route, Routes } from "react-router-dom";
import type { ReleasedWebLanguage } from "@simeas/shared";
import { EnglishAvailableBanner } from "./components/EnglishAvailableBanner";
import { SiteFooter } from "./components/SiteFooter";
import { SiteHeader } from "./components/SiteHeader";
import { t } from "./i18n";
import { LocaleProvider, useHreflangLinks, useLocale } from "./i18n/LocaleContext";
import { About } from "./routes/About";
import { Demo } from "./routes/Demo";
import { HowItWorks } from "./routes/HowItWorks";
import { Home } from "./routes/Home";
import { Legal } from "./routes/Legal";
import { Practice } from "./routes/Practice";
import { Responsibility } from "./routes/Responsibility";

// Demo-Code (Shop, Warenkorb, Ablauf, Gespräch) wird erst bei Aufruf von
// /demo/:scenario geladen (Konzept §9: "Der Demo-Code wird erst bei Bedarf
// geladen"), damit Startseite und Szenariowahl von seiner Bundle-Größe
// unberührt bleiben.
const DemoScenario = lazy(() => import("./routes/DemoScenario").then((module) => ({ default: module.DemoScenario })));

// Admin-Oberfläche (Auftrag E7-02 §1): eigenes Bündel, eigener Einstiegspunkt ohne
// SiteHeader/SiteFooter - lazy geladen, damit die Bundle-Größe von Startseite/Demo
// unberührt bleibt (Auftrag §10, Bundle-Zahlen im Bericht).
const AdminApp = lazy(() => import("./admin/AdminApp").then((module) => ({ default: module.AdminApp })));

/**
 * Auftrag E10-01 §A5: der Hinweis „English version available“ erscheint nur auf deutschen
 * Seiten (nie umgekehrt - Englisch hat kein deutsches Gegenstück-Banner nötig, da Deutsch die
 * Standardsprache bleibt).
 */
function SiteLayout() {
  const locale = useLocale();
  useHreflangLinks();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {t("app.skipToContent")}
      </a>
      {locale === "de" ? <EnglishAvailableBanner /> : null}
      <SiteHeader />
      <main id="main-content">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}

/**
 * Jede Sprachgruppe trägt ihren eigenen `LocaleProvider` als ELTERN von `SiteLayout` (nicht als
 * Kind) - `LocaleProvider` setzt die aktive Sprache synchron vor dem Rendern seiner Kinder,
 * `SiteLayout` und alle Routen darunter rufen `t()` daher nie mit einer veralteten Sprache auf.
 */
function LocalizedSite({ locale }: { locale: ReleasedWebLanguage }) {
  return (
    <LocaleProvider locale={locale}>
      <SiteLayout />
    </LocaleProvider>
  );
}

export function App() {
  return (
    <Routes>
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={null}>
            <AdminApp />
          </Suspense>
        }
      />
      <Route element={<LocalizedSite locale="de" />}>
        <Route path="/" element={<Home />} />
        <Route path="/demo" element={<Demo />} />
        <Route
          path="/demo/:scenario"
          element={
            <Suspense fallback={null}>
              <DemoScenario />
            </Suspense>
          }
        />
        <Route path="/so-funktioniert-es" element={<HowItWorks />} />
        <Route path="/praxis" element={<Practice />} />
        <Route path="/verantwortung" element={<Responsibility />} />
        <Route path="/ueber" element={<About />} />
        <Route path="/rechtliches" element={<Legal />} />
        <Route path="/impressum" element={<Legal anchor="anbieter" />} />
        <Route path="/datenschutz" element={<Legal anchor="datenschutz" />} />
        <Route path="/nutzungshinweise" element={<Legal anchor="nutzung" />} />
      </Route>
      <Route path="/en" element={<LocalizedSite locale="en" />}>
        <Route index element={<Home />} />
        <Route path="demo" element={<Demo />} />
        <Route
          path="demo/:scenario"
          element={
            <Suspense fallback={null}>
              <DemoScenario />
            </Suspense>
          }
        />
        <Route path="how-it-works" element={<HowItWorks />} />
        <Route path="in-practice" element={<Practice />} />
        <Route path="responsibility" element={<Responsibility />} />
        <Route path="about" element={<About />} />
        <Route path="legal" element={<Legal />} />
        <Route path="imprint" element={<Legal anchor="anbieter" />} />
        <Route path="privacy" element={<Legal anchor="datenschutz" />} />
        <Route path="terms" element={<Legal anchor="nutzung" />} />
      </Route>
      <Route path="/hu" element={<LocalizedSite locale="hu" />}>
        <Route index element={<Home />} />
        <Route path="demo" element={<Demo />} />
        <Route
          path="demo/:scenario"
          element={
            <Suspense fallback={null}>
              <DemoScenario />
            </Suspense>
          }
        />
        <Route path="igy-mukodik" element={<HowItWorks />} />
        <Route path="a-gyakorlatban" element={<Practice />} />
        <Route path="felelosseg" element={<Responsibility />} />
        <Route path="rolunk" element={<About />} />
        <Route path="jogi-informaciok" element={<Legal />} />
        <Route path="impresszum" element={<Legal anchor="anbieter" />} />
        <Route path="adatvedelem" element={<Legal anchor="datenschutz" />} />
        <Route path="felhasznalasi-feltetelek" element={<Legal anchor="nutzung" />} />
      </Route>
    </Routes>
  );
}
