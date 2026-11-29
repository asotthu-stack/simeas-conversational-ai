import type { TechDiagnosticView, TechSessionStateResponse } from "@simeas/shared";
import { describe, expect, it } from "vitest";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import {
  allDiagnostics,
  asTechData,
  computeConnectionColor,
  latestDiagnosticForDevice,
  onTechToolResponse,
  techHasOpenBusiness,
  techOutboxMapper,
  techResultMapper,
} from "../../../../src/demo/real-scenario/techsupport/data";
import { EMPTY_TECH_DATA, type TechScenarioData } from "../../../../src/demo/real-scenario/techsupport/types";
import type { RealScenarioSessionState } from "../../../../src/demo/real-scenario/types";

function toolResponse(toolName: string, body: unknown, isError = false) {
  return { toolName, isError, fullResult: JSON.stringify(body) };
}

function diagnostic(overrides: Partial<TechDiagnosticView> = {}): TechDiagnosticView {
  return { diagnosticId: "TS-D1", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z", ...overrides };
}

describe("computeConnectionColor (Auftrag E8-06 §2)", () => {
  it("gray: no diagnostic yet, unexamined", () => {
    expect(computeConnectionColor("unexamined", "online", null)).toBe("gray");
  });

  it("yellow: action_pending overrides an otherwise clean diagnostic", () => {
    expect(computeConnectionColor("action_pending", "online", diagnostic({ code: null }))).toBe("yellow");
  });

  it("yellow: a code of SIM-W01/SIM-N02 on the far device", () => {
    expect(computeConnectionColor("diagnosed", "online", diagnostic({ code: "SIM-W01" }))).toBe("yellow");
    expect(computeConnectionColor("diagnosed", "online", diagnostic({ code: "SIM-N02" }))).toBe("yellow");
  });

  it("green: verified, or a diagnostic with no code", () => {
    expect(computeConnectionColor("verified", "online", diagnostic({ code: null }))).toBe("green");
    expect(computeConnectionColor("diagnosed", "online", diagnostic({ code: null }))).toBe("green");
  });

  it("red: escalated, SIM-U03, or the far device is offline", () => {
    expect(computeConnectionColor("escalated", "online", null)).toBe("red");
    expect(computeConnectionColor("diagnosed", "online", diagnostic({ code: "SIM-U03" }))).toBe("red");
    expect(computeConnectionColor("diagnosed", "offline", null)).toBe("red");
  });
});

describe("latestDiagnosticForDevice/allDiagnostics (Auftrag E8-06 §1)", () => {
  it("prefers a newer ephemeral tool response over the state list for the same device", () => {
    const stale = diagnostic({ diagnosticId: "TS-D1", code: "SIM-W01", createdAt: "2026-09-26T09:00:00.000Z" });
    const fresh = diagnostic({ diagnosticId: "TS-D2", code: null, values: { mbit_s: 72 }, createdAt: "2026-09-26T09:05:00.000Z" });
    const data: TechScenarioData = { ...EMPTY_TECH_DATA, lastDiagnostic: fresh, tech: { ...emptyState(), diagnostics: [stale] } };
    expect(latestDiagnosticForDevice(data, "N1-5012")?.diagnosticId).toBe("TS-D2");
  });

  it("returns null for a device without any diagnostic yet", () => {
    const data: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), diagnostics: [] } };
    expect(latestDiagnosticForDevice(data, "N1-5012")).toBeNull();
  });

  it("allDiagnostics prepends the ephemeral finding once, never duplicating an id already present", () => {
    const found = diagnostic({ diagnosticId: "TS-D1" });
    const already: TechScenarioData = { ...EMPTY_TECH_DATA, lastDiagnostic: found, tech: { ...emptyState(), diagnostics: [found] } };
    expect(allDiagnostics(already)).toHaveLength(1);

    const notYet: TechScenarioData = { ...EMPTY_TECH_DATA, lastDiagnostic: found, tech: { ...emptyState(), diagnostics: [] } };
    expect(allDiagnostics(notYet)).toEqual([found]);
  });
});

function emptyState(): TechSessionStateResponse {
  return { role: null, devices: [], diagnostics: [], diagnosisState: "unexamined", actions: [], tickets: [], outbox: [], t0Date: null };
}

describe("onTechToolResponse (Auftrag E8-06 §1)", () => {
  it("tech_get_context: builds no separate card (like service_get_context)", () => {
    const result = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_get_context", { found: true, role: { id: "TS-C201", displayName: "Mira König", summary: "…", contractRef: "TS-K5011" }, devices: [], tickets: [], diagnosisState: "unexamined", message: "ok" }));
    expect(result).toBeUndefined();
  });

  it("tech_search_knowledge: a source card only for a real hit, cleared on a miss", () => {
    const found = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_search_knowledge", { found: true, results: [{ documentId: "TS-04", version: "1", title: "Schwaches Signal", excerpt: "…" }], message: "1 Treffer" })) as TechScenarioData;
    expect(found.knowledgeResult?.documentId).toBe("TS-04");

    const notFound = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_search_knowledge", { found: false, results: [], message: "Keine passende Anleitung gefunden." })) as TechScenarioData;
    expect(notFound.knowledgeResult).toBeNull();
  });

  it("tech_run_diagnostics: a success sets an ephemeral last-finding card, a failure changes nothing", () => {
    const success = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_run_diagnostics", { found: true, diagnosticId: "TS-D1", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z", message: "…" })) as TechScenarioData;
    expect(success.lastDiagnostic?.code).toBe("SIM-W01");

    const failure = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_run_diagnostics", { found: false, error: "unknown_device", message: "Unbekannte Geräte-ID." }));
    expect(failure).toBeUndefined();
  });

  it("tech_restart_node: keeps the backend's own understandable message for ok:true and ok:false alike", () => {
    const ok = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_restart_node", { ok: true, status: "done", actionId: "TS-A1", device: { deviceId: "N1-5022", kind: "node_n1", status: "online", signalLevel: 0, location: "Büro", version: 2 }, message: "Neustart abgeschlossen, Gerät ist jetzt online." })) as TechScenarioData;
    expect(ok.lastRestart?.ok).toBe(true);
    expect(ok.lastRestart?.message).toContain("Neustart abgeschlossen");

    const rejected = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_restart_node", { ok: false, error: "not_confirmed", message: "Ohne Bestätigung wird kein Neustart ausgeführt." })) as TechScenarioData;
    expect(rejected.lastRestart?.ok).toBe(false);
    expect(rejected.lastRestart?.message).toBe("Ohne Bestätigung wird kein Neustart ausgeführt.");
  });

  it("tech_create_ticket: unknown_diagnostic never produces an ok:true card", () => {
    const rejected = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_create_ticket", { ok: false, error: "unknown_diagnostic", message: "Mindestens eine Diagnose-ID ist unbekannt." })) as TechScenarioData;
    expect(rejected.lastTicket?.ok).toBe(false);
  });

  it("tech_find_callback_slots: an offer list on success, a not-found hint with separate alternatives on a miss", () => {
    const offered = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_find_callback_slots", { found: true, slots: [{ slotId: "support-agent:1:600", date: "2026-09-30", weekdayLabel: "Mittwoch", startTime: "10:00", endTime: "10:30" }], message: "1 freier Rückruftermin gefunden" })) as TechScenarioData;
    expect(offered.offeredCallbackSlots?.slots).toHaveLength(1);
    expect(offered.callbackNotFound).toBeNull();

    const notFound = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_find_callback_slots", { found: false, reason: "no_slots_in_range", alternatives: [{ slotId: "support-agent:1:540", date: "2026-09-30", weekdayLabel: "Mittwoch", startTime: "09:00", endTime: "09:30" }], message: "Keine freien Rückruftermine im gesuchten Zeitraum." })) as TechScenarioData;
    expect(notFound.offeredCallbackSlots).toBeNull();
    expect(notFound.callbackNotFound?.alternatives).toHaveLength(1);
  });

  it("tech_book_callback: keeps ok and message as-is", () => {
    const rejected = onTechToolResponse(EMPTY_TECH_DATA, toolResponse("tech_book_callback", { ok: false, error: "slot_taken", message: "Rückruf konnte nicht gebucht werden." })) as TechScenarioData;
    expect(rejected.lastCallback?.ok).toBe(false);
  });

  it("returns undefined for an unknown tool name or an unparseable payload", () => {
    expect(onTechToolResponse(EMPTY_TECH_DATA, toolResponse("some_other_tool", { anything: true }))).toBeUndefined();
    expect(onTechToolResponse(EMPTY_TECH_DATA, { toolName: "tech_get_context", isError: false, fullResult: "{not json" })).toBeUndefined();
  });
});

describe("techResultMapper/techOutboxMapper/techHasOpenBusiness (Auftrag E8-06 §4)", () => {
  function stateWith(data: TechScenarioData, contact = "mira.koenig@example.com"): RealScenarioSessionState {
    return { ...createInitialRealScenarioSessionState("techsupport", "system"), scenarioData: data, role: { id: "TS-C201", scenario: "techsupport", displayName: "Mira König", summary: "…", contact } };
  }

  it("verified with a speed before/after reading appears under confirmed with both values", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: {
        ...emptyState(),
        diagnosisState: "verified",
        diagnostics: [diagnostic({ diagnosticId: "TS-D2", code: null, values: { mbit_s: 72 }, createdAt: "2026-09-26T09:05:00.000Z" }), diagnostic({ diagnosticId: "TS-D1", code: "SIM-W01", values: { mbit_s: 18 }, createdAt: "2026-09-26T09:00:00.000Z" })],
      },
    };
    const result = techResultMapper(stateWith(data));
    expect(result.confirmed.map((line) => line.label)).toEqual(["Nachprüfung bestätigt: 18 → 72 Mbit/s, Simulation"]);
    expect(result.pending).toHaveLength(0);
  });

  it("a good reading without diagnosisState:verified never counts as confirmed (Abnahmefall 6)", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: { ...emptyState(), diagnosisState: "action_pending", diagnostics: [diagnostic({ code: null })], actions: [{ actionId: "TS-A1", deviceId: "N1-5022", status: "done", createdAt: "2026-09-26T09:01:00.000Z" }] },
    };
    const result = techResultMapper(stateWith(data));
    expect(result.confirmed).toHaveLength(0);
    expect(result.pending.map((line) => line.id)).toContain("diagnosis-pending");
  });

  it("a ticket without a booked callback counts as pending (open), one with callback_scheduled as confirmed", () => {
    const data: TechScenarioData = {
      ...EMPTY_TECH_DATA,
      tech: {
        ...emptyState(),
        diagnosisState: "escalated",
        tickets: [
          { ticketId: "TS-T1", summary: "…", diagnosticIds: [], stepsTaken: [], contactPreference: "phone", priority: "normal", status: "open", version: 1, callback: null },
          { ticketId: "TS-T2", summary: "…", diagnosticIds: [], stepsTaken: [], contactPreference: "phone", priority: "high", status: "callback_scheduled", version: 2, callback: { id: "a1", start: "2026-09-30T08:00:00.000Z", end: "2026-09-30T08:30:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 } },
        ],
      },
    };
    const result = techResultMapper(stateWith(data));
    expect(result.pending.map((line) => line.id)).toEqual(["ticket-TS-T1"]);
    expect(result.confirmed.map((line) => line.id)).toEqual(["ticket-TS-T2"]);
  });

  it("outboxMapper combines all outbox entries into a single card addressed to the selected role's demo contact", () => {
    const data: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "TS-T1: …" }] } };
    const card = techOutboxMapper(stateWith(data, "mira.koenig@example.com"));
    expect(card?.recipient).toBe("mira.koenig@example.com");
    expect(card?.body).toContain("TS-T1");
  });

  it("outboxMapper returns null without any outbox entry, hasOpenBusiness reflects diagnosis/ticket state", () => {
    expect(techOutboxMapper(stateWith(EMPTY_TECH_DATA))).toBeNull();
    expect(techHasOpenBusiness(stateWith(EMPTY_TECH_DATA))).toBe(false);

    const diagnosed: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), diagnosisState: "diagnosed" } };
    expect(techHasOpenBusiness(stateWith(diagnosed))).toBe(true);

    const verified: TechScenarioData = { ...EMPTY_TECH_DATA, tech: { ...emptyState(), diagnosisState: "verified" } };
    expect(techHasOpenBusiness(stateWith(verified))).toBe(false);
  });

  it("asTechData falls back to the empty fixture for null/undefined scenarioData", () => {
    expect(asTechData(null)).toEqual(EMPTY_TECH_DATA);
    expect(asTechData(undefined)).toEqual(EMPTY_TECH_DATA);
  });
});
