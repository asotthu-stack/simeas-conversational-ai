import { describe, expect, it } from "vitest";
import { AnalysisJobSchema, CRITERION_RESULTS, DEFAULT_CRITERION_RESULT, FindingInputSchema, FindingSchema, SCENARIO_QUALITY_CRITERIA, SCENARIO_QUALITY_CRITERION_IDS } from "../src/index.js";
import type { ScenarioId } from "../src/index.js";

const SCENARIOS: ScenarioId[] = ["support", "techsupport", "hotel", "shop", "emotive"];

describe("SCENARIO_QUALITY_CRITERIA (Auftrag E8-10 §4, Befund A-04)", () => {
  it("liefert für jedes Szenario alle sechs Kriterien mit deutscher Beschreibung und 2-3 Prüfhinweisen", () => {
    for (const scenario of SCENARIOS) {
      const criteria = SCENARIO_QUALITY_CRITERIA[scenario];
      expect(criteria.map((c) => c.id).sort()).toEqual([...SCENARIO_QUALITY_CRITERION_IDS].sort());
      for (const criterion of criteria) {
        expect(criterion.labelDe.length).toBeGreaterThan(0);
        expect(criterion.descriptionDe.length).toBeGreaterThan(0);
        expect(criterion.checksDe.length).toBeGreaterThanOrEqual(1);
        expect(criterion.checksDe.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it("Standardergebnis ohne Datenbasis ist nicht_beurteilbar, nie bestanden", () => {
    expect(DEFAULT_CRITERION_RESULT).toBe("nicht_beurteilbar");
    expect(CRITERION_RESULTS).toContain("bestanden");
    expect(CRITERION_RESULTS).toContain("nicht_bestanden");
  });
});

describe("FindingSchema/FindingInputSchema criterionResult (Auftrag E8-10 §4)", () => {
  it("FindingInputSchema akzeptiert ein Kriterienergebnis, macht es aber optional", () => {
    const withResult = FindingInputSchema.parse({
      dimension: "intent_captured",
      severity: "info",
      summary: "Anliegen korrekt erfasst.",
      sources: [{ sessionId: "s1", turnIndex: 2 }],
      criterionResult: "bestanden",
    });
    expect(withResult.criterionResult).toBe("bestanden");

    const withoutResult = FindingInputSchema.parse({
      dimension: "tool_correct",
      severity: "minor",
      summary: "Werkzeugreihenfolge unklar.",
      sources: [{ sessionId: "s1", eventId: "e1" }],
    });
    expect(withoutResult.criterionResult).toBeUndefined();
  });

  it("lehnt ein undokumentiertes Kriterienergebnis ab", () => {
    expect(() =>
      FindingInputSchema.parse({
        dimension: "intent_captured",
        severity: "info",
        summary: "x",
        sources: [{ sessionId: "s1", eventId: "e1" }],
        criterionResult: "vielleicht",
      }),
    ).toThrow();
  });

  it("FindingSchema (materialisierter Befund) roundtriped criterionResult null oder gesetzt", () => {
    const base = {
      id: "f1",
      analysisJobId: "j1",
      sessionId: "s1",
      dimension: "consent_respected" as const,
      severity: "major" as const,
      summary: "Buchung ohne Zustimmung ausgelöst.",
      suggestion: null,
      sources: [{ sessionId: "s1", timestamp: "2026-09-27T10:00:00.000Z" }],
      status: "open" as const,
      statusReason: null,
      createdAt: "2026-09-27T10:00:00.000Z",
    };
    expect(FindingSchema.parse({ ...base, criterionResult: "nicht_bestanden" }).criterionResult).toBe("nicht_bestanden");
    expect(FindingSchema.parse({ ...base, criterionResult: null }).criterionResult).toBeNull();
  });
});

describe("AnalysisJobSchema.sessionScenarios (Auftrag E8-10 §4)", () => {
  it("ordnet jeder sessionId des Auftrags ihr Szenario zu, damit ein claimender Agent die Matrix ohne Zusatzabfrage anwenden kann", () => {
    const job = AnalysisJobSchema.parse({
      id: "j1",
      sessionIds: ["s1", "s2"],
      kind: "session_quality",
      dimensions: ["intent_captured"],
      promptHint: null,
      requestedByRole: "owner",
      state: "queued",
      claimedAt: null,
      finishedAt: null,
      error: null,
      createdAt: "2026-09-27T10:00:00.000Z",
      sessionScenarios: { s1: "hotel", s2: "techsupport" },
    });
    expect(job.sessionScenarios).toEqual({ s1: "hotel", s2: "techsupport" });
  });

  it("lehnt ein unbekanntes Szenario in sessionScenarios ab", () => {
    expect(() =>
      AnalysisJobSchema.parse({
        id: "j1",
        sessionIds: ["s1"],
        kind: "session_quality",
        dimensions: ["intent_captured"],
        promptHint: null,
        requestedByRole: "owner",
        state: "queued",
        claimedAt: null,
        finishedAt: null,
        error: null,
        createdAt: "2026-09-27T10:00:00.000Z",
        sessionScenarios: { s1: "unbekannt" },
      }),
    ).toThrow();
  });
});
