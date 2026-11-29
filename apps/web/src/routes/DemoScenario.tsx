import { ScenarioIdSchema } from "@simeas/shared";
import { Navigate, useParams } from "react-router-dom";
import { isScenarioStartable } from "../content/scenarioAvailability";
import { RealScenarioFlow } from "../demo/real-scenario/RealScenarioFlow";
import { RealShopFlow } from "../demo/real/RealShopFlow";
import { useModeInfo } from "../demo/session/useModeInfo";
import { t } from "../i18n";
import { useLocale, useLocalizedPath } from "../i18n/LocaleContext";
import { useDocumentMeta } from "../useDocumentMeta";

/**
 * `/demo/:scenario`: Die Bestell-Hotline („shop“) verbindet sich seit Auftrag E4-02 mit der echten
 * Sitzung/ElevenLabs-WebRTC/n8n-Ereignissen (`demo/real/RealShopFlow`); seit Auftrag E8-02 gilt
 * dasselbe für die drei übrigen Szenarien über den generischen Rahmen `demo/real-scenario/
 * RealScenarioFlow` (Rollenwahl statt Kundenwahl, szenario-registrierte Ansichten). Der alte
 * Mock-Rahmen (`demo/DemoShell`, „Szenario folgt“) ist dadurch für alle fünf Szenarien nicht mehr
 * über das Routing erreichbar - Code/Tests bleiben unverändert bestehen (siehe Bericht, offene
 * Frage an den PM, analog der gleichen Entscheidung beim Shop in Auftrag E4-02).
 * Ungültige Szenario-Kennungen führen zurück zur Szenariowahl.
 *
 * Auftrag E15-09g (Befund B-18): Keine szenariospezifische Sprachsperre mehr. Ob ein Szenario in
 * der Seitensprache startbar ist, entscheidet für alle Szenarien gleich `isScenarioStartable`
 * (dieselbe Regel wie die Karten auf Startseite und `/demo`) über den gemeinsamen Freischaltstand
 * `useModeInfo` (wie `routes/Home.tsx`). Nicht startbar -> Szenariowahl der Sprache. Solange die
 * Abfrage läuft und kein startbarer Stand im Cache liegt, wird nichts gerendert (keine vorzeitige
 * Umleitung); schlägt sie fehl, wird der Ablauf gerendert - eine Backend-Störung macht keine Demo
 * unerreichbar, die Sitzung lehnt dann selbst verständlich ab.
 */
export function DemoScenario() {
  useDocumentMeta(t("meta.demo.title"), t("meta.demo.description"));
  const path = useLocalizedPath();
  const locale = useLocale();
  const { scenario } = useParams<{ scenario: string }>();
  const parsed = ScenarioIdSchema.safeParse(scenario);
  const { modeInfo, status } = useModeInfo();

  if (!parsed.success) {
    return <Navigate to={path("demo")} replace />;
  }

  // Startbar laut (ggf. zwischengespeichertem) Stand -> sofort rendern. Sonst erst nach frisch
  // geladenem Stand umleiten; bei Fehler offen lassen (s. o.).
  if (!isScenarioStartable(modeInfo?.scenarios[parsed.data], locale) && status !== "error") {
    if (status === "loading") return null;
    return <Navigate to={path("demo")} replace />;
  }

  if (parsed.data === "shop") {
    return <RealShopFlow key="shop" />;
  }

  // Auftrag E8-14 §4 (Befund): ohne `key` bliebe `RealScenarioSessionProvider` bei einer direkten
  // Navigation zwischen zwei Nicht-Shop-Szenarien (support/techsupport/hotel, z. B. eingetippte
  // URL oder Vor/Zurück ohne Umweg über /demo) an derselben Baumposition gemountet - React
  // aktualisiert dann nur die `scenario`-Prop, der `useReducer`-Lazy-Initialisierer läuft nicht
  // erneut, und Sitzungs-/SDK-Zustand des vorigen Szenarios liefe in das neue hinein. Über den
  // eigentlichen Bedienweg (Steuerleiste -> "/demo" -> neue Szenariokarte) tritt das nicht auf, da
  // "/demo" dazwischenliegt - der `key` schützt trotzdem defensiv gegen den selteneren direkten Fall.
  return <RealScenarioFlow scenario={parsed.data} key={parsed.data} />;
}
