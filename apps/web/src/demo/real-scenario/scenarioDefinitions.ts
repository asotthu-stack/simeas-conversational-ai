import {
  loadSupportScenarioData,
  onSupportToolResponse,
  supportAfterCallMessage,
  supportHasOpenBusiness,
  SUPPORT_DATA_REFRESH_STEP_IDS,
  supportOutboxMapper,
  supportResultMapper,
  SUPPORT_STEP_LABEL_KEYS,
} from "./support/data";
import {
  loadTechScenarioData,
  onTechToolResponse,
  techAfterCallMessage,
  techHasOpenBusiness,
  TECH_DATA_REFRESH_STEP_IDS,
  techOutboxMapper,
  techResultMapper,
  TECH_STEP_LABEL_KEYS,
} from "./techsupport/data";
import {
  hotelAfterCallMessage,
  hotelHasOpenBusiness,
  hotelOutboxMapper,
  hotelResultMapper,
  HOTEL_DATA_REFRESH_STEP_IDS,
  HOTEL_STEP_LABEL_KEYS,
  loadHotelScenarioData,
  onHotelToolResponse,
} from "./hotel/data";
import {
  EMOTIVE_DATA_REFRESH_STEP_IDS,
  EMOTIVE_STEP_LABEL_KEYS,
  emotiveAfterCallMessage,
  emotiveHasOpenBusiness,
  emotiveOutboxMapper,
  emotiveResultMapper,
  loadEmotiveScenarioData,
} from "./emotive/data";
import { EmotiveAppointmentsView } from "./views/EmotiveAppointmentsView";
import { EmotiveCasesView } from "./views/EmotiveCasesView";
import { HotelRoomsView } from "./views/HotelRoomsView";
import { HotelStayView } from "./views/HotelStayView";
import { SupportAppointmentsView } from "./views/SupportAppointmentsView";
import { SupportCasesView } from "./views/SupportCasesView";
import { TechDiagnosisView } from "./views/TechDiagnosisView";
import { TechSystemView } from "./views/TechSystemView";
import type { GenericScenarioId, ScenarioDefinition } from "./types";

/**
 * Registrierung je Szenario (Auftrag E8-02 §3, Vertrag für E8-04/06/08): genau zwei fachliche
 * Hauptansichten (Briefing §4.4), Reiter-Bezeichnungen direkt aus dem Briefing (§1.8/§2.8/§3.8).
 * Heute nur Platzhalteransichten mit Rollen-/Ablaufkontext - E8-04/06/08 ersetzen `View` je Reiter
 * durch die echte Ansicht und ergänzen `resultMapper`/`hasOpenBusiness`/`outboxMapper` nach Bedarf.
 * Siehe Bericht §Vertrag für die vollständige Beschreibung der Erweiterungspunkte.
 */
export const scenarioDefinitions: Record<GenericScenarioId, ScenarioDefinition> = {
  support: {
    scenario: "support",
    tabs: [
      { id: "cases", labelKey: "realScenario.tabs.support.cases", View: SupportCasesView },
      { id: "appointments", labelKey: "realScenario.tabs.support.appointments", View: SupportAppointmentsView },
    ],
    resultMapper: supportResultMapper,
    stepLabelKeys: SUPPORT_STEP_LABEL_KEYS,
    hasOpenBusiness: supportHasOpenBusiness,
    afterCallMessage: supportAfterCallMessage,
    outboxMapper: supportOutboxMapper,
    loadScenarioData: loadSupportScenarioData,
    dataRefreshStepIds: SUPPORT_DATA_REFRESH_STEP_IDS,
    onToolResponse: onSupportToolResponse,
  },
  techsupport: {
    scenario: "techsupport",
    tabs: [
      { id: "system", labelKey: "realScenario.tabs.techsupport.system", View: TechSystemView },
      { id: "diagnostics", labelKey: "realScenario.tabs.techsupport.diagnostics", View: TechDiagnosisView },
    ],
    resultMapper: techResultMapper,
    stepLabelKeys: TECH_STEP_LABEL_KEYS,
    hasOpenBusiness: techHasOpenBusiness,
    afterCallMessage: techAfterCallMessage,
    outboxMapper: techOutboxMapper,
    loadScenarioData: loadTechScenarioData,
    dataRefreshStepIds: TECH_DATA_REFRESH_STEP_IDS,
    onToolResponse: onTechToolResponse,
  },
  hotel: {
    scenario: "hotel",
    tabs: [
      { id: "rooms", labelKey: "realScenario.tabs.hotel.rooms", View: HotelRoomsView },
      { id: "stay", labelKey: "realScenario.tabs.hotel.stay", View: HotelStayView },
    ],
    resultMapper: hotelResultMapper,
    stepLabelKeys: HOTEL_STEP_LABEL_KEYS,
    hasOpenBusiness: hotelHasOpenBusiness,
    afterCallMessage: hotelAfterCallMessage,
    outboxMapper: hotelOutboxMapper,
    loadScenarioData: loadHotelScenarioData,
    dataRefreshStepIds: HOTEL_DATA_REFRESH_STEP_IDS,
    onToolResponse: onHotelToolResponse,
  },
  // Auftrag E15-04b: Reiter "Termine" und "Anliegen" aus `GET .../emotive/state`. Es gibt keine
  // Werkzeugantwort-Karten (`onToolResponse` entfällt bewusst): die Ansicht zeigt allein den Backend-Stand.
  emotive: {
    scenario: "emotive",
    tabs: [
      { id: "appointments", labelKey: "realScenario.emotive.tabs.appointments", View: EmotiveAppointmentsView },
      { id: "cases", labelKey: "realScenario.emotive.tabs.cases", View: EmotiveCasesView },
    ],
    resultMapper: emotiveResultMapper,
    stepLabelKeys: EMOTIVE_STEP_LABEL_KEYS,
    hasOpenBusiness: emotiveHasOpenBusiness,
    afterCallMessage: emotiveAfterCallMessage,
    outboxMapper: emotiveOutboxMapper,
    loadScenarioData: loadEmotiveScenarioData,
    dataRefreshStepIds: EMOTIVE_DATA_REFRESH_STEP_IDS,
  },
};
