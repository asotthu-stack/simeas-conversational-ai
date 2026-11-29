import type { ReleasedWebLanguage, ScenarioModeStatus, SessionModeResponse } from "@simeas/shared";
import type { ScenarioContent } from "./scenarios";

/**
 * Auftrag E15-04a/E15-07d: ein Szenario ist in einer Seitensprache wirklich startbar, wenn es
 * freigeschaltet (`enabled`), ein Agent konfiguriert (`agentConfigured`) und die Sprache
 * verfügbar ist (`languages[locale]`). Einzige Stelle dieser Regel - Startseite und `/demo`
 * rufen sie beide auf (zwei Kopien laufen auseinander, vgl. Befund B-11).
 */
export function isScenarioStartable(status: ScenarioModeStatus | undefined, locale: ReleasedWebLanguage): boolean {
  return Boolean(status?.enabled && status.agentConfigured && status.languages[locale]);
}

/**
 * Sichtbare Karten: alle ohne `onlyWhenStartable`, dazu die mit `onlyWhenStartable` nur, wenn
 * `isScenarioStartable` gilt. Ohne `modeInfo` (lädt noch, Fehler) nur die immer sichtbaren.
 */
export function visibleScenarios(
  all: readonly ScenarioContent[],
  modeInfo: Pick<SessionModeResponse, "scenarios"> | null | undefined,
  locale: ReleasedWebLanguage,
): ScenarioContent[] {
  return all.filter((scenario) => !scenario.onlyWhenStartable || isScenarioStartable(modeInfo?.scenarios[scenario.id], locale));
}
