import type { ScenarioId } from "@simeas/shared";
import { EmotiveIcon, HotelIcon, ShopIcon, SupportIcon, TechSupportIcon } from "../components/icons/ScenarioIcons";
import type { TranslationKey } from "../i18n";

export interface ScenarioContent {
  id: ScenarioId;
  icon: JSX.Element;
  titleKey: TranslationKey;
  taskKey: TranslationKey;
  /** Zweiter, kleinerer Absatz („Sichtbares Ergebnis: …“); seit E15-09i auch bei `emotive`. */
  resultKey?: TranslationKey;
  /** Dateiname (ohne Breite/Endung) unter `public/media/scenario-cards/`, Auftrag E8-13 §2/§3. */
  image: string | null;
  /**
   * Auftrag E15-04a: Karte erscheint nur dort, wo `GET /api/session/mode` sie für die Seitensprache
   * als startbar meldet (kein „folgt“-Platzhalter, nicht auf der Startseite).
   */
  onlyWhenStartable?: boolean;
  subtitleKey?: TranslationKey;
  labelKey?: TranslationKey;
}

export const scenarios: ScenarioContent[] = [
  { id: "support", icon: <SupportIcon />, titleKey: "scenario.support.title", taskKey: "scenario.support.task", resultKey: "scenario.support.result", image: "support-hotline" },
  { id: "hotel", icon: <HotelIcon />, titleKey: "scenario.hotel.title", taskKey: "scenario.hotel.task", resultKey: "scenario.hotel.result", image: "hotel-rezeption" },
  { id: "techsupport", icon: <TechSupportIcon />, titleKey: "scenario.techsupport.title", taskKey: "scenario.techsupport.task", resultKey: "scenario.techsupport.result", image: "technischer-support" },
  { id: "shop", icon: <ShopIcon />, titleKey: "scenario.shop.title", taskKey: "scenario.shop.task", resultKey: "scenario.shop.result", image: "bestell-hotline" },
  {
    id: "emotive",
    icon: <EmotiveIcon />,
    titleKey: "scenario.emotive.title",
    subtitleKey: "scenario.emotive.subtitle",
    taskKey: "scenario.emotive.task",
    resultKey: "scenario.emotive.result",
    labelKey: "scenario.emotive.label",
    image: "patientenservice",
    onlyWhenStartable: true,
  },
];

/** Karten, die immer sichtbar sind (Startseite, „folgt“-Platzhalter auf `/demo`) - ohne die nur bei Freischaltung erscheinende Karte. */
export const alwaysVisibleScenarios = scenarios.filter((scenario) => !scenario.onlyWhenStartable);
