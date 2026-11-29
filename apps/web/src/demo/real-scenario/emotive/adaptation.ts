import type { TranslationKey } from "../../../i18n";
import type { ConversationObservations } from "../types";

/**
 * Abschnitt "Was passt der Agent an?" (Auftrag E15-04b §2) - ausschließlich Belegbares, drei Quellen:
 * 1. feste Gesprächsgrundsätze des Agenten (unveränderliche Liste, keine Messung),
 * 2. die gewählte Rollenspielkarte als *Spielanweisung der Testperson* (nie als Erkennung),
 * 3. tatsächlich eingetretene Ereignisse: "Unterbrechung respektiert" (das SDK meldete eine
 *    Unterbrechung) und "Pause abgewartet" (mehr als vier Sekunden zwischen Ende der Nutzeräußerung
 *    und nächster Agentenausgabe). Nichts weiter wird abgeleitet.
 * Es gibt hier bewusst kein Gefühlsetikett, keinen Prozentwert, keine Skala.
 */
export const AGENT_PRINCIPLE_KEYS: readonly TranslationKey[] = [
  "realScenario.emotive.adapt.principle.oneStep",
  "realScenario.emotive.adapt.principle.letFinish",
  "realScenario.emotive.adapt.principle.oneQuestion",
  "realScenario.emotive.adapt.principle.noMedical",
];

export type ObservedEventKey = "realScenario.emotive.adapt.observed.interruption" | "realScenario.emotive.adapt.observed.pause";

export interface AdaptationRoleCard {
  displayName: string;
  summary: string;
  /** `true`: der Hinweis wurde dem Agenten nicht übergeben ("vor dem Agenten verborgen"). */
  hiddenFromAgent: boolean;
}

export interface AdaptationSectionModel {
  principleKeys: readonly TranslationKey[];
  roleCard: AdaptationRoleCard | null;
  /** Leer = "noch keine Beobachtungen". */
  observed: { key: ObservedEventKey; count: number }[];
}

export function buildAdaptationSection(input: {
  role: { displayName: string; summary: string } | null;
  roleChosen: boolean;
  hideHintFromAgent: boolean;
  observations: ConversationObservations;
}): AdaptationSectionModel {
  const observed: AdaptationSectionModel["observed"] = [];
  if (input.observations.interruptions > 0) observed.push({ key: "realScenario.emotive.adapt.observed.interruption", count: input.observations.interruptions });
  if (input.observations.pausesWaited > 0) observed.push({ key: "realScenario.emotive.adapt.observed.pause", count: input.observations.pausesWaited });

  return {
    principleKeys: AGENT_PRINCIPLE_KEYS,
    roleCard: input.roleChosen && input.role ? { displayName: input.role.displayName, summary: input.role.summary, hiddenFromAgent: input.hideHintFromAgent } : null,
    observed,
  };
}
