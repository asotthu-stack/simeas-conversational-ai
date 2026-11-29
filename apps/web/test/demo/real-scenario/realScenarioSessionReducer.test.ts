import { describe, expect, it } from "vitest";
import { createInitialRealScenarioSessionState, realScenarioSessionReducer } from "../../../src/demo/real-scenario/realScenarioSessionReducer";
import type { RealScenarioSessionState } from "../../../src/demo/real-scenario/types";

const MODE_INFO_BASE = {
  mode: "test" as const,
  ticketing: false,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  capacityUnavailableReason: null,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
  qualityAnalysis: "off" as const,
};

function initial(): RealScenarioSessionState {
  return createInitialRealScenarioSessionState("support", "cases");
}

describe("realScenarioSessionReducer: MODE_LOADED (Auftrag E8-02 §1)", () => {
  it("goes to testCode when the scenario is enabled and configured (test mode, no ticket)", () => {
    const state = realScenarioSessionReducer(initial(), { type: "MODE_LOADED", modeInfo: MODE_INFO_BASE, ticket: null, locale: "de" });
    expect(state.startStep).toBe("testCode");
  });

  it("goes to unavailable when the scenario has no agent configured, even with a valid ticket", () => {
    const modeInfo = { ...MODE_INFO_BASE, scenarios: { ...MODE_INFO_BASE.scenarios, support: { enabled: true, agentConfigured: false, languages: { de: false, en: false } } } };
    const state = realScenarioSessionReducer(initial(), {
      type: "MODE_LOADED",
      modeInfo,
      ticket: { ticketToken: "t", expiresAt: "2030-01-01T00:00:00.000Z", budgetRemainingSeconds: 500 },
      locale: "de",
    });
    expect(state.startStep).toBe("unavailable");
  });

  it("goes to unavailable when the scenario is disabled by admin", () => {
    const modeInfo = { ...MODE_INFO_BASE, scenarios: { ...MODE_INFO_BASE.scenarios, support: { enabled: false, agentConfigured: true, languages: { de: false, en: false } } } };
    const state = realScenarioSessionReducer(initial(), { type: "MODE_LOADED", modeInfo, ticket: null, locale: "de" });
    expect(state.startStep).toBe("unavailable");
  });

  it("skips straight to micCheck when a usable ticket is already present", () => {
    const state = realScenarioSessionReducer(initial(), {
      type: "MODE_LOADED",
      modeInfo: MODE_INFO_BASE,
      ticket: { ticketToken: "t", expiresAt: "2030-01-01T00:00:00.000Z", budgetRemainingSeconds: 500 },
      locale: "de",
    });
    expect(state.startStep).toBe("micCheck");
  });
});

describe("realScenarioSessionReducer: Rollenwahl (Auftrag E8-01 §2/E8-02 §2)", () => {
  function atRoleStep(): RealScenarioSessionState {
    let state = initial();
    state = realScenarioSessionReducer(state, { type: "MODE_LOADED", modeInfo: MODE_INFO_BASE, ticket: null, locale: "de" });
    state = realScenarioSessionReducer(state, { type: "SUBMIT_TEST_CODE" });
    state = { ...state, testCode: "code" };
    state = realScenarioSessionReducer(state, { type: "SUBMIT_TEST_CODE" });
    state = realScenarioSessionReducer(state, { type: "MIC_CHECK_OK" });
    state = realScenarioSessionReducer(state, { type: "ACCEPT_PRIVACY" });
    return state;
  }

  it("reaches the role step after accepting privacy", () => {
    expect(atRoleStep().startStep).toBe("role");
  });

  it("ROLES_LOADED with an empty array is a valid, distinct state from 'still loading'", () => {
    let state = atRoleStep();
    expect(state.roles).toBeNull();
    state = realScenarioSessionReducer(state, { type: "ROLES_LOADED", roles: [] });
    expect(state.roles).toEqual([]);
    expect(state.rolesLoadFailed).toBe(false);
  });

  it("SELECT_ROLE_OPTION only applies while at the role step", () => {
    const beforeRole = initial();
    const unaffected = realScenarioSessionReducer(beforeRole, { type: "SELECT_ROLE_OPTION", roleId: "x" });
    expect(unaffected.selectedRoleId).toBeNull();

    const atRole = atRoleStep();
    const selected = realScenarioSessionReducer(atRole, { type: "SELECT_ROLE_OPTION", roleId: "SV-C101" });
    expect(selected.selectedRoleId).toBe("SV-C101");
  });

  it("CONFIRM_ROLE_SELECTION requires a selected role - no-op otherwise", () => {
    const atRole = atRoleStep();
    const stillRole = realScenarioSessionReducer(atRole, { type: "CONFIRM_ROLE_SELECTION" });
    expect(stillRole.startStep).toBe("role");

    const withSelection = realScenarioSessionReducer(atRole, { type: "SELECT_ROLE_OPTION", roleId: "SV-C101" });
    const ready = realScenarioSessionReducer(withSelection, { type: "CONFIRM_ROLE_SELECTION" });
    expect(ready.startStep).toBe("ready");
  });

  it("START_FAILED with role_select_failed returns to ready with the error code set, not a hanging state", () => {
    let state = atRoleStep();
    state = realScenarioSessionReducer(state, { type: "SELECT_ROLE_OPTION", roleId: "SV-C101" });
    state = realScenarioSessionReducer(state, { type: "CONFIRM_ROLE_SELECTION" });
    state = realScenarioSessionReducer(state, { type: "START_REQUESTED" });
    state = realScenarioSessionReducer(state, { type: "START_FAILED", code: "role_select_failed" });

    expect(state.startStep).toBe("ready");
    expect(state.startErrorCode).toBe("role_select_failed");
    expect(state.phase).toBe("start");
  });

  it("RESTORE_ACTIVE carries the role and lock status from the restored session", () => {
    const role = { id: "SV-C101", scenario: "support" as const, displayName: "Lea Sommer", summary: "Termin verschieben", contact: "lea.sommer@example.com" };
    const state = realScenarioSessionReducer(initial(), {
      type: "RESTORE_ACTIVE",
      session: { sessionId: "s1", sessionToken: "t1" },
      remainingSeconds: 400,
      role,
      roleLocked: true,
    });
    expect(state.phase).toBe("interrupted");
    expect(state.role).toEqual(role);
    expect(state.roleLocked).toBe(true);
  });
});

describe("realScenarioSessionReducer: keepAlive kommt vom Aufrufer, nicht aus dem Reducer (Auftrag E8-02 §3)", () => {
  it("CONFIRM_END_CALL respects the keepAlive flag passed in the action", () => {
    const active = { ...initial(), phase: "active" as const };
    const endedNow = realScenarioSessionReducer(active, { type: "CONFIRM_END_CALL", reason: "manual", keepAlive: false });
    expect(endedNow.phase).toBe("ended");

    const staysOpen = realScenarioSessionReducer(active, { type: "CONFIRM_END_CALL", reason: "manual", keepAlive: true });
    expect(staysOpen.phase).toBe("afterCall");
  });

  it("END_AFTERCALL_SESSION only applies from the afterCall phase", () => {
    const active = { ...initial(), phase: "active" as const };
    const unaffected = realScenarioSessionReducer(active, { type: "END_AFTERCALL_SESSION" });
    expect(unaffected.phase).toBe("active");

    const afterCall = { ...initial(), phase: "afterCall" as const };
    const ended = realScenarioSessionReducer(afterCall, { type: "END_AFTERCALL_SESSION" });
    expect(ended.phase).toBe("ended");
  });
});

describe("realScenarioSessionReducer: WorkflowEvent-Handling und 'aktuell passiert' (Briefing §4.4)", () => {
  it("keeps events sorted by sequence and drops duplicate eventIds (SSE reconnect replay)", () => {
    let state = initial();
    const base = { sessionId: "s", toolCallId: "tc", executionId: "ex", workflowVersion: "v1", attempt: 0, timestamp: "2026-01-01T00:00:00Z", display: {} };
    state = realScenarioSessionReducer(state, { type: "WORKFLOW_EVENT", event: { ...base, eventId: "e2", stepId: "b", sequence: 2, status: "succeeded" } });
    state = realScenarioSessionReducer(state, { type: "WORKFLOW_EVENT", event: { ...base, eventId: "e1", stepId: "a", sequence: 1, status: "succeeded" } });
    state = realScenarioSessionReducer(state, { type: "WORKFLOW_EVENT", event: { ...base, eventId: "e1", stepId: "a", sequence: 1, status: "succeeded" } });

    expect(state.events.map((event) => event.eventId)).toEqual(["e1", "e2"]);
  });
});

describe("realScenarioSessionReducer: APPLY_DEV_STATE (Auftrag E8-02 §6)", () => {
  it("'none' leaves the state untouched", () => {
    const state = realScenarioSessionReducer(initial(), { type: "APPLY_DEV_STATE", state: "none" });
    expect(state).toEqual(initial());
  });

  it("'active' seeds a role, an active phase and sample events", () => {
    const state = realScenarioSessionReducer(initial(), { type: "APPLY_DEV_STATE", state: "active" });
    expect(state.phase).toBe("active");
    expect(state.role).not.toBeNull();
    expect(state.events.length).toBeGreaterThan(0);
  });

  it("'ended' seeds a terminal phase with a reason", () => {
    const state = realScenarioSessionReducer(initial(), { type: "APPLY_DEV_STATE", state: "ended" });
    expect(state.phase).toBe("ended");
    expect(state.endReason).not.toBeNull();
  });
});
