import { describe, expect, it } from "vitest";
import {
  asSupportData,
  onSupportToolResponse,
  supportHasOpenBusiness,
  supportOutboxMapper,
  supportResultMapper,
} from "../../../../src/demo/real-scenario/support/data";
import { EMPTY_SUPPORT_DATA, type SupportScenarioData } from "../../../../src/demo/real-scenario/support/types";
import { createInitialRealScenarioSessionState } from "../../../../src/demo/real-scenario/realScenarioSessionReducer";
import type { RealScenarioSessionState } from "../../../../src/demo/real-scenario/types";

function toolResponse(toolName: string, body: unknown, isError = false) {
  return { toolName, isError, fullResult: JSON.stringify(body) };
}

describe("onSupportToolResponse (Auftrag E8-04 §4)", () => {
  it("service_get_context: merges known appointments per orderRef/caseId, builds no separate card", () => {
    const result = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_get_context", {
      found: true,
      role: { id: "SV-C101", displayName: "Lea Sommer", summary: "…", objectLabel: "Atelier Morgen" },
      orders: [
        { orderRef: "SV-O101", serviceKind: "office", objectLabel: "Atelier Morgen", status: "appointment_confirmed", priceEur: 89, durationMinutes: 90, version: 1,
          appointment: { id: "a1", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 } },
      ],
      cases: [],
      message: "ok",
    })) as SupportScenarioData;

    expect(result.knownAppointments["SV-O101"]?.id).toBe("a1");
  });

  it("service_search_knowledge: builds a source card only for the first result of a real hit", () => {
    const found = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_search_knowledge", {
      found: true,
      results: [
        { documentId: "SV-03", version: "1", title: "Umbuchungsregeln", excerpt: "Bis 24 Stunden vor Beginn kostenfrei umbuchbar." },
        { documentId: "SV-02", version: "1", title: "Pakete", excerpt: "…" },
      ],
      message: "2 Treffer",
    })) as SupportScenarioData;
    expect(found.knowledgeResult?.documentId).toBe("SV-03");

    const notFound = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_search_knowledge", { found: false, results: [], message: "Keine passende Regel gefunden." })) as SupportScenarioData;
    expect(notFound.knowledgeResult).toBeNull();
  });

  it("service_find_slots: builds an offer list on success, clears it on a rejection (never treated as a booking)", () => {
    const offered = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_find_slots", {
      found: true,
      slots: [{ slotId: "team-a:2:840", date: "2026-09-29", weekdayLabel: "Dienstag", startTime: "14:00", endTime: "15:30", team: "Team A" }],
      priceEur: 89,
      durationMinutes: 90,
      message: "1 Termin gefunden",
    })) as SupportScenarioData;
    expect(offered.offeredSlots?.slots).toHaveLength(1);

    const rejected = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_find_slots", { found: false, error: "unknown_order", message: "Unbekannter Auftrag." })) as SupportScenarioData;
    expect(rejected.offeredSlots).toBeNull();
  });

  it("service_commit_appointment: a rejection (slot_taken) never produces a successful lastCommit", () => {
    const previous: SupportScenarioData = { ...EMPTY_SUPPORT_DATA, knownAppointments: { "SV-O101": { id: "old", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 } } };

    const rejected = onSupportToolResponse(previous, toolResponse("service_commit_appointment", { ok: false, error: "slot_taken", message: "Termin bereits belegt." })) as SupportScenarioData;
    expect(rejected.lastCommit?.ok).toBe(false);
    expect(rejected.lastCommit?.after).toBeNull();

    const tooLate = onSupportToolResponse(previous, toolResponse("service_commit_appointment", { ok: false, error: "too_late_to_change", message: "Zu kurzfristig." })) as SupportScenarioData;
    expect(tooLate.lastCommit?.ok).toBe(false);

    const notEligible = onSupportToolResponse(previous, toolResponse("service_commit_appointment", { ok: false, error: "not_eligible", message: "Kein Anspruch." })) as SupportScenarioData;
    expect(notEligible.lastCommit?.ok).toBe(false);
  });

  it("service_commit_appointment: a success reads 'before' from knownAppointments and records 'after' from the response (Vorher/Nachher)", () => {
    const previous: SupportScenarioData = { ...EMPTY_SUPPORT_DATA, knownAppointments: { "SV-O101": { id: "old", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 } } };

    const result = onSupportToolResponse(previous, toolResponse("service_commit_appointment", {
      ok: true,
      orderRef: "SV-O101",
      appointment: { id: "new", start: "2026-09-30T12:00:00.000Z", end: "2026-09-30T13:30:00.000Z", weekdayLabel: "Mittwoch", status: "rescheduled", version: 2 },
      priceEur: 89,
      freeOfCharge: false,
      message: "Termin bestätigt.",
    })) as SupportScenarioData;

    expect(result.lastCommit?.ok).toBe(true);
    expect(result.lastCommit?.before?.id).toBe("old");
    expect(result.lastCommit?.after?.id).toBe("new");
    expect(result.knownAppointments["SV-O101"]?.id).toBe("new");
  });

  it("service_open_case: a not-eligible outcome (already_remediated) is still ok:true but never eligible - a ticket card must not claim success", () => {
    const result = onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("service_open_case", {
      ok: true,
      eligible: false,
      reason: "already_remediated",
      caseId: "SV-F123456",
      order: { orderRef: "SV-O102", status: "completed" },
      message: "Für diesen Auftrag wurde bereits eine kostenlose Nachbesserung vereinbart.",
    })) as SupportScenarioData;
    expect(result.lastCase?.eligible).toBe(false);
    expect(result.lastCase?.caseId).toBe("SV-F123456");
  });

  it("returns undefined (no state change) for an unknown tool name or an unparseable payload", () => {
    expect(onSupportToolResponse(EMPTY_SUPPORT_DATA, toolResponse("some_other_tool", { anything: true }))).toBeUndefined();
    expect(onSupportToolResponse(EMPTY_SUPPORT_DATA, { toolName: "service_get_context", isError: false, fullResult: "{not json" })).toBeUndefined();
    expect(onSupportToolResponse(EMPTY_SUPPORT_DATA, { toolName: "service_get_context", isError: false, fullResult: undefined })).toBeUndefined();
  });
});

describe("supportResultMapper/supportOutboxMapper/supportHasOpenBusiness (Auftrag E8-04 §4/§5)", () => {
  function stateWith(data: SupportScenarioData, roleContact = "lea.sommer@example.com"): RealScenarioSessionState {
    return { ...createInitialRealScenarioSessionState("support", "cases"), scenarioData: data, role: { id: "SV-C101", scenario: "support", displayName: "Lea Sommer", summary: "…", contact: roleContact } };
  }

  it("a confirmed order appears under confirmed, a manual_review order under pending", () => {
    const data: SupportScenarioData = {
      ...EMPTY_SUPPORT_DATA,
      service: {
        role: null,
        orders: [
          { orderRef: "SV-O101", serviceKind: "office", objectLabel: "…", status: "appointment_confirmed", priceEur: 89, durationMinutes: 90, version: 1,
            appointment: { id: "a1", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 } },
          { orderRef: "SV-O999", serviceKind: "windows", objectLabel: "…", status: "manual_review", priceEur: 99, durationMinutes: 90, version: 1, appointment: null },
        ],
        cases: [],
        outbox: [],
      },
    };
    const result = supportResultMapper(stateWith(data));
    expect(result.confirmed.map((line) => line.id)).toContain("order-SV-O101");
    expect(result.pending.map((line) => line.id)).toContain("order-SV-O999");
  });

  it("a case is never 'confirmed' without a booked appointment - open and manual_review both count as pending (Briefing §1.8)", () => {
    const data: SupportScenarioData = {
      ...EMPTY_SUPPORT_DATA,
      service: {
        role: null,
        orders: [],
        cases: [
          { caseId: "SV-F1", kind: "complaint", orderRef: "SV-O102", description: "…", eligible: true, reason: "within_remediation_window", allowedServiceKind: "stairwell", status: "open", priority: "normal", version: 1, appointment: null },
          { caseId: "SV-F2", kind: "complaint", orderRef: "SV-O102", description: "…", eligible: false, reason: "already_remediated", allowedServiceKind: null, status: "manual_review", priority: "normal", version: 1, appointment: null },
          { caseId: "SV-F3", kind: "complaint", orderRef: "SV-O102", description: "…", eligible: true, reason: "within_remediation_window", allowedServiceKind: "stairwell", status: "scheduled", priority: "normal", version: 1,
            appointment: { id: "a2", start: "2026-09-26T09:00:00.000Z", end: "2026-09-26T10:00:00.000Z", weekdayLabel: "Samstag", status: "confirmed", version: 1 } },
        ],
        outbox: [],
      },
    };
    const result = supportResultMapper(stateWith(data));
    expect(result.pending.map((line) => line.id)).toEqual(["case-SV-F1", "case-SV-F2"]);
    expect(result.confirmed.map((line) => line.id)).toEqual(["case-SV-F3"]);
  });

  it("outboxMapper combines all confirmed entries into a single card addressed to the selected role's demo contact", () => {
    const data: SupportScenarioData = { ...EMPTY_SUPPORT_DATA, service: { role: null, orders: [], cases: [], outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "SV-O101: …" }] } };
    const card = supportOutboxMapper(stateWith(data, "lea.sommer@example.com"));
    expect(card?.recipient).toBe("lea.sommer@example.com");
    expect(card?.body).toContain("SV-O101");
  });

  it("outboxMapper returns null without any outbox entry", () => {
    expect(supportOutboxMapper(stateWith(EMPTY_SUPPORT_DATA))).toBeNull();
  });

  it("hasOpenBusiness is true while a case is still open/manual_review, false once every case is scheduled or there are none", () => {
    const open: SupportScenarioData = {
      ...EMPTY_SUPPORT_DATA,
      service: { role: null, orders: [], cases: [{ caseId: "SV-F1", kind: "complaint", orderRef: "SV-O102", description: "…", eligible: true, reason: "within_remediation_window", allowedServiceKind: "stairwell", status: "open", priority: "normal", version: 1, appointment: null }], outbox: [] },
    };
    expect(supportHasOpenBusiness(stateWith(open))).toBe(true);
    expect(supportHasOpenBusiness(stateWith(EMPTY_SUPPORT_DATA))).toBe(false);
  });

  it("asSupportData falls back to the empty fixture for null/undefined scenarioData", () => {
    expect(asSupportData(null)).toEqual(EMPTY_SUPPORT_DATA);
    expect(asSupportData(undefined)).toEqual(EMPTY_SUPPORT_DATA);
  });
});
