import { describe, expect, it } from "vitest";
import {
  createInitialTicketFlowState,
  isResendLocked,
  normalizeTicketCode,
  ticketFlowReducer,
  type TicketFlowAction,
  type TicketFlowState,
} from "../../src/routes/demoTicketReducer";

const modeInfo = {
  mode: "test" as const,
  ticketing: true,
  maintenance: false,
  maintenanceMessage: "",
  capacityAvailable: true,
  capacityUnavailableReason: null,
  scenarios: {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  },
  qualityAnalysis: "off" as const,
};
const ticket = { ticketToken: "tt-1", expiresAt: "2026-09-22T10:00:00.000Z", budgetRemainingSeconds: 780 };

function reduce(state: TicketFlowState, ...actions: TicketFlowAction[]): TicketFlowState {
  return actions.reduce(ticketFlowReducer, state);
}

describe("normalizeTicketCode (Auftrag E6-02 §2: Großschreibung, Trennzeichen, Länge)", () => {
  it("uppercases and strips whitespace/dashes", () => {
    expect(normalizeTicketCode("ab-cd 23 45")).toBe("ABCD2345");
  });

  it("caps at 8 characters (also covers a pasted, longer string)", () => {
    expect(normalizeTicketCode("abcd2345extra")).toBe("ABCD2345");
  });

  it("strips characters outside A-Z0-9 (e.g. pasted punctuation)", () => {
    expect(normalizeTicketCode("ABCD-2345!")).toBe("ABCD2345");
  });
});

describe("ticketFlowReducer: hydration (Auftrag E6-02 §2 Reducer/Flow)", () => {
  it("a valid stored ticket jumps straight to step 3 (scenario)", () => {
    const state = reduce(createInitialTicketFlowState(), { type: "TICKET_HYDRATED", ticket });
    expect(state.step).toBe("scenario");
    expect(state.ticket).toEqual(ticket);
  });

  it("no stored ticket falls back to step 1 (email)", () => {
    const state = reduce(createInitialTicketFlowState(), { type: "TICKET_HYDRATED", ticket: null });
    expect(state.step).toBe("email");
  });

  it("an expired/exhausted ticket (TICKET_INVALID) returns to step 1 with a reason", () => {
    const state = reduce(
      createInitialTicketFlowState(),
      { type: "TICKET_HYDRATED", ticket },
      { type: "TICKET_INVALID", reason: "expired" },
    );
    expect(state.step).toBe("email");
    expect(state.ticket).toBeNull();
    expect(state.backToEmailReason).toBe("expired");
  });

  it("an exhausted ticket carries the exhausted reason", () => {
    const state = reduce(createInitialTicketFlowState(), { type: "TICKET_INVALID", reason: "exhausted" });
    expect(state.backToEmailReason).toBe("exhausted");
  });

  it("MODE_LOAD_FAILED still advances from loading to email so the page isn't stuck", () => {
    const state = reduce(createInitialTicketFlowState(), { type: "MODE_LOAD_FAILED" });
    expect(state.step).toBe("email");
    expect(state.modeLoadFailed).toBe(true);
  });
});

describe("ticketFlowReducer: request/redeem flow", () => {
  it("MODE_LOADED stores the mode info without changing the step", () => {
    const state = reduce({ ...createInitialTicketFlowState(), step: "email" }, { type: "MODE_LOADED", modeInfo });
    expect(state.modeInfo).toEqual(modeInfo);
    expect(state.step).toBe("email");
  });

  it("a successful request (202) always shows the generic notice and moves to step 2, locking resend for 60s", () => {
    const now = 1_000_000;
    const state = reduce(
      { ...createInitialTicketFlowState(), step: "email", email: "visitor@example.org" },
      { type: "REQUEST_STARTED" },
      { type: "REQUEST_SUCCEEDED", now },
    );
    expect(state.step).toBe("code");
    expect(state.requestNotice).toBe(true);
    expect(state.resendAvailableAt).toBe(now + 60_000);
    expect(isResendLocked(state, now)).toBe(true);
    expect(isResendLocked(state, now + 60_000)).toBe(false);
  });

  it("a failed request keeps the user on step 1 with the error code set", () => {
    const state = reduce(
      { ...createInitialTicketFlowState(), step: "email" },
      { type: "REQUEST_STARTED" },
      { type: "REQUEST_FAILED", code: "maintenance" },
    );
    expect(state.step).toBe("email");
    expect(state.requestErrorCode).toBe("maintenance");
    expect(state.requestPending).toBe(false);
  });

  it("SET_CODE normalizes as the user types", () => {
    const state = reduce({ ...createInitialTicketFlowState(), step: "code" }, { type: "SET_CODE", value: "ab cd-23 45" });
    expect(state.code).toBe("ABCD2345");
  });

  it("a successful redeem stores the ticket and moves to step 3", () => {
    const state = reduce(
      { ...createInitialTicketFlowState(), step: "code", code: "ABCD2345" },
      { type: "REDEEM_STARTED" },
      { type: "REDEEM_SUCCEEDED", ticket },
    );
    expect(state.step).toBe("scenario");
    expect(state.ticket).toEqual(ticket);
    expect(state.code).toBe("");
  });

  it("a failed redeem keeps the user on step 2 with the error code set", () => {
    const state = reduce(
      { ...createInitialTicketFlowState(), step: "code", code: "WRONGCOD" },
      { type: "REDEEM_STARTED" },
      { type: "REDEEM_FAILED", code: "invalid_code" },
    );
    expect(state.step).toBe("code");
    expect(state.redeemErrorCode).toBe("invalid_code");
    expect(state.redeemPending).toBe(false);
  });
});

describe("ticketFlowReducer: code-only entry (Auftrag E8-10d §2)", () => {
  it("SHOW_CODE_STEP moves straight to step 2 without a preceding request (no notice, resend stays hidden via requestNotice=false)", () => {
    const state = reduce({ ...createInitialTicketFlowState(), step: "email" }, { type: "SHOW_CODE_STEP" });
    expect(state.step).toBe("code");
    expect(state.requestNotice).toBe(false);
    expect(state.resendAvailableAt).toBeNull();
  });

  it("BACK_TO_START returns to step 1 and clears the code-step state", () => {
    const now = 1_000_000;
    const afterRequest = reduce(
      { ...createInitialTicketFlowState(), step: "email", email: "visitor@example.org" },
      { type: "REQUEST_STARTED" },
      { type: "REQUEST_SUCCEEDED", now },
      { type: "SET_CODE", value: "ABCD2345" },
    );
    const state = reduce(afterRequest, { type: "BACK_TO_START" });
    expect(state.step).toBe("email");
    expect(state.code).toBe("");
    expect(state.requestNotice).toBe(false);
    expect(state.resendAvailableAt).toBeNull();
    // Die E-Mail-Adresse aus Schritt 1 bleibt erhalten.
    expect(state.email).toBe("visitor@example.org");
  });
});
