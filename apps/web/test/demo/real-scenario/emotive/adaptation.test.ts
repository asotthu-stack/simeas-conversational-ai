import { describe, expect, it } from "vitest";
import de from "../../../../src/i18n/de.json";
import { buildAdaptationSection } from "../../../../src/demo/real-scenario/emotive/adaptation";
import { createPauseObserver, PAUSE_WAITED_THRESHOLD_MS } from "../../../../src/demo/real-scenario/emotive/observations";
import { createInitialRealScenarioSessionState, realScenarioSessionReducer } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";

const none = { interruptions: 0, pausesWaited: 0 };

describe("Abschnitt 'Was passt der Agent an?' (Auftrag E15-04b §2)", () => {
  it("behauptet bei leerer Datenlage nichts: keine Karte, keine Beobachtung", () => {
    const model = buildAdaptationSection({ role: null, roleChosen: false, hideHintFromAgent: false, observations: none });
    expect(model.roleCard).toBeNull();
    expect(model.observed).toEqual([]);
    expect(model.principleKeys).toHaveLength(4);
  });

  it("ohne gewählte Karte keine Rollenkarte, auch wenn der Server eine Standardrolle trägt", () => {
    const model = buildAdaptationSection({ role: { displayName: "Neutral", summary: "x" }, roleChosen: false, hideHintFromAgent: false, observations: none });
    expect(model.roleCard).toBeNull();
  });

  it("zeigt die gewählte Karte und kennzeichnet den verborgenen Hinweis", () => {
    const shown = buildAdaptationSection({ role: { displayName: "Karte", summary: "Spiel" }, roleChosen: true, hideHintFromAgent: false, observations: none });
    expect(shown.roleCard).toEqual({ displayName: "Karte", summary: "Spiel", hiddenFromAgent: false });
    const hidden = buildAdaptationSection({ role: { displayName: "Karte", summary: "Spiel" }, roleChosen: true, hideHintFromAgent: true, observations: none });
    expect(hidden.roleCard?.hiddenFromAgent).toBe(true);
  });

  it("zeigt höchstens die beiden belegten Ereignisse", () => {
    const model = buildAdaptationSection({ role: null, roleChosen: false, hideHintFromAgent: false, observations: { interruptions: 2, pausesWaited: 1 } });
    expect(model.observed.map((entry) => entry.key)).toEqual(["realScenario.emotive.adapt.observed.interruption", "realScenario.emotive.adapt.observed.pause"]);
  });

  it("enthält in den deutschen Texten kein Gefühlsetikett, keine Skala, kein 'erkannt'/'gemessen'", () => {
    const texts = Object.entries(de as Record<string, string>)
      .filter(([key]) => key.startsWith("realScenario.emotive.adapt."))
      .map(([, value]) => value);
    expect(texts.length).toBeGreaterThan(8);
    for (const text of texts) {
      expect(text).not.toMatch(/erkannt|gemessen|Prozent|%|Skala|ängstlich|wütend|traurig|nervös|gestresst/i);
    }
  });
});

describe("Pausenbeobachtung (Auftrag E15-04b §2)", () => {
  it("zählt erst über vier Sekunden und höchstens einmal je Äußerung", () => {
    const observer = createPauseObserver();
    observer.userUtteranceEnded(0);
    expect(observer.agentOutputStarted(PAUSE_WAITED_THRESHOLD_MS)).toBe(false);
    observer.userUtteranceEnded(10_000);
    expect(observer.agentOutputStarted(10_000 + PAUSE_WAITED_THRESHOLD_MS + 1)).toBe(true);
    expect(observer.agentOutputStarted(20_000)).toBe(false);
  });

  it("zählt ohne vorherige Nutzeräußerung nichts", () => {
    expect(createPauseObserver().agentOutputStarted(99_999)).toBe(false);
  });

  it("Reducer: Zähler starten bei 0 und steigen nur durch Beobachtungen", () => {
    let state = createInitialRealScenarioSessionState("emotive", "appointments");
    expect(state.observations).toEqual(none);
    state = realScenarioSessionReducer(state, { type: "OBSERVE_INTERRUPTION" });
    state = realScenarioSessionReducer(state, { type: "OBSERVE_PAUSE_WAITED" });
    expect(state.observations).toEqual({ interruptions: 1, pausesWaited: 1 });
  });
});
