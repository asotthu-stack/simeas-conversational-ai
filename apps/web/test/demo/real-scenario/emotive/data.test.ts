import type { EmotiveSessionStateResponse } from "@simeas/shared";
import { describe, expect, it } from "vitest";
import { emotiveAfterCallMessage, emotiveHasOpenBusiness, emotiveOutboxMapper, emotiveResultMapper, formatEmotiveDateTime } from "../../../../src/demo/real-scenario/emotive/data";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import type { RealScenarioSessionState } from "../../../../src/demo/real-scenario/types";

const cancelled = { appointmentId: "a0", label: "Kontrolltermin", startsAt: "2026-10-14T08:00:00.000Z", startsAtLabel: "Mittwoch, 14. Oktober, 10:00 Uhr", durationMinutes: 20, state: "cancelled" as const };

function emptyEmotive(): EmotiveSessionStateResponse {
  return { role: null, patient: null, appointments: [cancelled], activeOffer: null, cases: [], handoff: null, feedback: null, outbox: [], t0Date: null };
}

function stateWith(emotive: EmotiveSessionStateResponse | null): RealScenarioSessionState {
  return { ...createInitialRealScenarioSessionState("emotive", "appointments"), scenarioData: { emotive } };
}

const future = () => new Date(Date.now() + 4 * 60 * 1000).toISOString();

describe("emotive Fachdaten (Auftrag E15-04b §1)", () => {
  it("ohne Daten: nichts offen, keine Meldung, leeres Ergebnis", () => {
    const state = stateWith(null);
    expect(emotiveHasOpenBusiness(state)).toBe(false);
    expect(emotiveAfterCallMessage(state)).toBe("");
    expect(emotiveResultMapper(state)).toEqual({ confirmed: [], pending: [], failed: [] });
    expect(emotiveOutboxMapper(state)).toBeNull();
  });

  it("gültiges Angebot hält offen und trägt die Angebotsmeldung", () => {
    const state = stateWith({ ...emptyEmotive(), activeOffer: { offerId: "o1", expiresAt: future(), slots: [] } });
    expect(emotiveHasOpenBusiness(state)).toBe(true);
    expect(emotiveAfterCallMessage(state)).toBe("Ihr Terminvorschlag ist noch wenige Minuten gültig.");
    expect(emotiveResultMapper(state).pending.map((line) => line.id)).toEqual(["offer"]);
  });

  it("abgelaufenes Angebot hält nicht offen", () => {
    const state = stateWith({ ...emptyEmotive(), activeOffer: { offerId: "o1", expiresAt: new Date(Date.now() - 1000).toISOString(), slots: [] } });
    expect(emotiveHasOpenBusiness(state)).toBe(false);
  });

  it("offener Vorgang hält offen und trägt die Vorgangsmeldung; Angebot hat Vorrang", () => {
    const withCase = stateWith({ ...emptyEmotive(), cases: [{ caseNo: "EM-C1", kind: "callback", summary: "Rückruf", state: "open" }] });
    expect(emotiveHasOpenBusiness(withCase)).toBe(true);
    expect(emotiveAfterCallMessage(withCase)).toBe("Ihr Anliegen liegt dem Demo-Praxisteam vor.");
    const both = stateWith({ ...emptyEmotive(), cases: withCase.scenarioData ? (withCase.scenarioData as { emotive: EmotiveSessionStateResponse }).emotive.cases : [], activeOffer: { offerId: "o", expiresAt: future(), slots: [] } });
    expect(emotiveAfterCallMessage(both)).toBe("Ihr Terminvorschlag ist noch wenige Minuten gültig.");
  });

  it("gebuchter Termin ist bestätigt, Übergabe nur 'vorgemerkt' unter offen", () => {
    const state = stateWith({
      ...emptyEmotive(),
      appointments: [cancelled, { appointmentId: "a1", label: "Kontrolltermin", startsAt: "2026-10-15T07:20:00.000Z", startsAtLabel: "Donnerstag, 15. Oktober, 9:20 Uhr", durationMinutes: 20, state: "booked" }],
      handoff: { state: "noted", note: null },
    });
    const result = emotiveResultMapper(state);
    expect(result.confirmed).toHaveLength(1);
    expect(result.pending.map((line) => line.id)).toEqual(["handoff"]);
    expect(result.pending[0].label).toContain("es wird niemand verbunden");
    // eine bloße Übergabe ist kein offenes Geschäft und kein bestätigtes Ergebnis
    expect(emotiveHasOpenBusiness(state)).toBe(false);
  });

  it("Outbox nur mit Einträgen, Empfänger immer example.com", () => {
    const state = stateWith({ ...emptyEmotive(), outbox: [{ label: "x", detail: "Termin gebucht." }] });
    const card = emotiveOutboxMapper(state);
    expect(card?.body).toBe("Termin gebucht.");
    expect(card?.recipient).toMatch(/@example\.com$/);
  });
});

describe("formatEmotiveDateTime (Auftrag E15-07c §2, Befund B-10)", () => {
  it("zeigt die Uhrzeit in der projektweiten Demo-Zeitzone, unabhängig von der Browserzeitzone - Sommer- und Winterzeit", () => {
    // 07:20 UTC = 09:20 CEST, 07:20 UTC = 08:20 CET (nach der Umstellung am 25.10.2026).
    expect(formatEmotiveDateTime("2026-10-15T07:20:00.000Z")).toContain("09:20");
    expect(formatEmotiveDateTime("2026-10-29T07:20:00.000Z")).toContain("08:20");
  });
});
