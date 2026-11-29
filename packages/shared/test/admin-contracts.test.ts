import { describe, expect, it } from "vitest";
import {
  ADMIN_SETTING_KEYS,
  AdminAuditListResponseSchema,
  AdminCreateOkResponseSchema,
  AdminDemoStateSchema,
  AdminDisposableOverrideRequestSchema,
  AdminEmergencyReleaseResponseSchema,
  AdminEmergencyStopResponseSchema,
  AdminLoginRequestSchema,
  AdminLoginResponseSchema,
  AdminLogoutResponseSchema,
  AdminMeResponseSchema,
  AdminOverviewResponseSchema,
  AdminReasonSchema,
  AdminRoleSchema,
  AdminSessionDetailResponseSchema,
  AdminSessionsListResponseSchema,
  AdminSettingsListResponseSchema,
  AdminSettingsPatchRequestSchema,
  AdminSettingsPatchResponseSchema,
  AdminApplicationTicketListItemSchema,
  AdminApplicationTicketRequestSchema,
  AdminApplicationTicketResponseSchema,
  AdminApplicationTicketsListResponseSchema,
  AdminTicketActionResponseSchema,
  AdminTicketExceptionRequestSchema,
  AdminTicketExtendResponseSchema,
  AdminTicketsListResponseSchema,
  AdminTotpRequestSchema,
  AdminTotpResponseSchema,
} from "../src/index.js";

describe("AdminRoleSchema", () => {
  it("accepts owner and agent", () => {
    expect(AdminRoleSchema.parse("owner")).toBe("owner");
    expect(AdminRoleSchema.parse("agent")).toBe("agent");
  });

  it("rejects an undocumented role", () => {
    expect(() => AdminRoleSchema.parse("superadmin")).toThrow();
  });
});

describe("Anmeldung (Vertrag E7-01 §3.1)", () => {
  it("AdminLoginRequestSchema requires username and password", () => {
    expect(AdminLoginRequestSchema.parse({ username: "inhaber", password: "secret" })).toEqual({ username: "inhaber", password: "secret" });
    expect(() => AdminLoginRequestSchema.parse({ username: "inhaber" })).toThrow();
  });

  it("AdminLoginResponseSchema accepts the pending-token shape", () => {
    const value = { ok: true as const, pendingToken: "a".repeat(64), expiresAt: "2026-09-23T10:05:00.000Z" };
    expect(AdminLoginResponseSchema.parse(value)).toEqual(value);
  });

  it("AdminTotpRequestSchema requires exactly one of code/recoveryCode", () => {
    expect(AdminTotpRequestSchema.parse({ pendingToken: "p", code: "123456" })).toMatchObject({ code: "123456" });
    expect(AdminTotpRequestSchema.parse({ pendingToken: "p", recoveryCode: "abcd-efgh" })).toMatchObject({ recoveryCode: "abcd-efgh" });
    expect(() => AdminTotpRequestSchema.parse({ pendingToken: "p" })).toThrow();
    expect(() => AdminTotpRequestSchema.parse({ pendingToken: "p", code: "123456", recoveryCode: "abcd-efgh" })).toThrow();
  });

  it("AdminTotpResponseSchema/AdminLogoutResponseSchema/AdminMeResponseSchema", () => {
    expect(AdminTotpResponseSchema.parse({ ok: true, username: "inhaber" })).toEqual({ ok: true, username: "inhaber" });
    expect(AdminLogoutResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(AdminMeResponseSchema.parse({ username: "inhaber", role: "owner" })).toEqual({ username: "inhaber", role: "owner" });
    expect(AdminMeResponseSchema.parse({})).toEqual({});
  });
});

describe("Laufzeitkonfiguration (Vertrag E7-01 §3.2)", () => {
  it("ADMIN_SETTING_KEYS lists every documented key", () => {
    expect(ADMIN_SETTING_KEYS).toEqual([
      "TICKETS_PER_EMAIL_PER_DAY",
      "TICKETS_PER_DAY_GLOBAL",
      "TICKET_BUDGET_SECONDS",
      "MAX_CONCURRENT_SESSIONS",
      "MAX_MINUTES_PER_DAY",
      "MAX_MINUTES_PER_MONTH",
      "MAINTENANCE_MODE",
      "MAINTENANCE_MESSAGE",
      "SCENARIOS_ENABLED",
      "QUALITY_ANALYSIS_MODE",
      "CREDITS_WARN_PERCENT",
      "CREDITS_BLOCK_REMAINING",
      "ELEVENLABS_SWEEP_SCOPE",
    ]);
  });

  it("AdminSettingsListResponseSchema accepts a well-formed settings list", () => {
    const value = {
      settings: [
        { key: "MAINTENANCE_MODE" as const, value: false, default: false, source: "env" as const, bounds: "true/false" },
        { key: "SCENARIOS_ENABLED" as const, value: { shop: true, support: false, hotel: false, techsupport: false }, default: { shop: true, support: false, hotel: false, techsupport: false }, source: "env" as const, bounds: "Map je Szenario" },
      ],
    };
    expect(AdminSettingsListResponseSchema.parse(value)).toEqual(value);
  });

  it("AdminSettingsListResponseSchema rejects an undocumented key", () => {
    expect(() =>
      AdminSettingsListResponseSchema.parse({ settings: [{ key: "NOT_A_KEY", value: 1, default: 1, source: "env", bounds: "" }] }),
    ).toThrow();
  });

  it("AdminSettingsPatchRequestSchema requires a reason of at least 5 characters", () => {
    expect(AdminSettingsPatchRequestSchema.parse({ key: "MAINTENANCE_MESSAGE", value: "Wartung", reason: "genug Zeichen" })).toMatchObject({ key: "MAINTENANCE_MESSAGE" });
    expect(() => AdminSettingsPatchRequestSchema.parse({ key: "MAINTENANCE_MESSAGE", value: "x", reason: "kurz" })).toThrow();
  });

  it("AdminSettingsPatchResponseSchema accepts old/new value pair", () => {
    const value = { ok: true as const, key: "MAX_MINUTES_PER_DAY", oldValue: 100, newValue: 150 };
    expect(AdminSettingsPatchResponseSchema.parse(value)).toEqual(value);
  });

  it("AdminReasonSchema enforces the shared 5-character minimum used across ops/ticket actions", () => {
    expect(AdminReasonSchema.parse({ reason: "gültig" })).toEqual({ reason: "gültig" });
    expect(() => AdminReasonSchema.parse({ reason: "xx" })).toThrow();
  });
});

describe("Änderungsprotokoll (Vertrag E7-01 §3.2)", () => {
  it("AdminAuditListResponseSchema accepts entries with nullable fields and a cursor", () => {
    const value = {
      entries: [
        {
          id: "audit-1",
          adminUserId: "user-1",
          actorRole: "owner" as const,
          action: "settings.update",
          target: "MAINTENANCE_MESSAGE",
          oldValue: "",
          newValue: "Wartung",
          reason: "geplante Wartung",
          createdAt: "2026-09-23T09:00:00.000Z",
        },
        {
          id: "audit-2",
          adminUserId: null,
          actorRole: "agent" as const,
          action: "admin.agent_auth_failed",
          target: null,
          oldValue: null,
          newValue: null,
          reason: null,
          createdAt: "2026-09-23T09:01:00.000Z",
        },
      ],
      nextCursor: "2026-09-23T09:00:00.000Z",
    };
    expect(AdminAuditListResponseSchema.parse(value)).toEqual(value);
  });
});

describe("Wartung/Notstopp/Übersicht (Vertrag E7-01 §3.3/§3.4)", () => {
  it("AdminDemoStateSchema accepts every documented state", () => {
    for (const state of ["normal", "maintenance", "emergency_stop"]) {
      expect(AdminDemoStateSchema.parse(state)).toBe(state);
    }
  });

  it("AdminEmergencyStopResponseSchema/AdminEmergencyReleaseResponseSchema", () => {
    expect(AdminEmergencyStopResponseSchema.parse({ ok: true, terminatedSessions: 2, alreadyActive: false })).toEqual({ ok: true, terminatedSessions: 2, alreadyActive: false });
    expect(AdminEmergencyReleaseResponseSchema.parse({ ok: true, wasActive: true })).toEqual({ ok: true, wasActive: true });
  });

  it("AdminOverviewResponseSchema accepts the full overview shape", () => {
    const value = {
      demoState: "normal" as const,
      emergency: null,
      scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false, emotive: false },
      // Auftrag E8-01 §1: `scenarios` (enabled+agentConfigured je Szenario) ist seither Pflichtfeld, ergänzend zu `scenariosEnabled`.
      scenarios: {
        shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
        support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      },
      activeSessions: 1,
      activeSessionsTest: 0,
      ticketsToday: { requested: 3, issued: 2, redeemed: 1, mailFailed: 0, dayRange: { start: "2026-09-23T00:00:00.000Z", end: "2026-09-23T23:59:59.999Z" } },
      minutes: { today: 15, month: 120, limitPerDay: 1000, limitPerMonth: 20000 },
      errorsLast24h: {
        toolCallsFailed: 0,
        mailFailed: 0,
        codeOnlyGlobalThrottled: 0,
        eventsRejected: 0,
        total: 0,
        source: "tool_calls.status=failed, ticket_events.type=mail_failed, admin_audit.action=ticket.code_only_global_throttle",
      },
      costEstimate: { note: "Schätzung", creditsToday: 10, creditsMonth: 100, eurPer1000Credits: null, eurEstimateToday: null, eurEstimateMonth: null },
      credits: {
        status: "ok" as const,
        usedCredits: 1000,
        totalCredits: 100_000,
        remainingCredits: 99_000,
        percentRemaining: 99,
        tier: "creator",
        nextResetAt: "2026-10-23T00:00:00.000Z",
        fetchedAt: "2026-09-23T09:00:00.000Z",
        warnPercent: 20,
        blockRemaining: 6500,
      },
      elevenlabsRetention: { at: "2026-11-30T03:00:00.000Z", scope: "account" as const, found: 12, deleted: 11, failed: 1, state: "partial" as const, cause: "http_500", moreRemaining: false, dryRun: false },
      elevenlabsAgentConfig: {
        at: "2026-11-30T03:00:00.000Z",
        checkedAgents: 3,
        state: "deviations" as const,
        cause: null,
        deviations: [{ agent: "Shop", field: "privacy.retention_days", expected: "0–30", actual: "-1" }],
      },
    };
    expect(AdminOverviewResponseSchema.parse(value)).toEqual(value);
  });

  it("AdminOverviewResponseSchema accepts an active emergency stop", () => {
    const value = {
      demoState: "emergency_stop" as const,
      emergency: { reason: "Testlauf", since: "2026-09-23T09:00:00.000Z" },
      scenariosEnabled: { shop: true, support: false, hotel: false, techsupport: false, emotive: false },
      scenarios: {
        shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
        support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
        techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
      },
      activeSessions: 0,
      activeSessionsTest: 0,
      ticketsToday: { requested: 0, issued: 0, redeemed: 0, mailFailed: 0, dayRange: { start: "2026-09-23T00:00:00.000Z", end: "2026-09-23T23:59:59.999Z" } },
      minutes: { today: 0, month: 0, limitPerDay: 1000, limitPerMonth: 20000 },
      errorsLast24h: { toolCallsFailed: 0, mailFailed: 0, codeOnlyGlobalThrottled: 0, eventsRejected: 0, total: 0, source: "x" },
      costEstimate: { note: "Schätzung", creditsToday: 0, creditsMonth: 0, eurPer1000Credits: 5, eurEstimateToday: 0, eurEstimateMonth: 0 },
      credits: {
        status: "unknown" as const,
        usedCredits: null,
        totalCredits: null,
        remainingCredits: null,
        percentRemaining: null,
        tier: null,
        nextResetAt: null,
        fetchedAt: "2026-09-23T09:00:00.000Z",
        warnPercent: 20,
        blockRemaining: 6500,
      },
      elevenlabsRetention: null,
      elevenlabsAgentConfig: null,
    };
    expect(AdminOverviewResponseSchema.parse(value)).toEqual(value);
  });
});

describe("Sitzungen (Vertrag E7-01 §3.4)", () => {
  it("AdminSessionsListResponseSchema accepts a list with nullable numeric fields", () => {
    const value = {
      items: [
        {
          id: "sess-1",
          env: "test",
          scenario: "shop",
          mode: "prod",
          state: "ended",
          budgetSeconds: 900,
          durationSeconds: 120,
          elevenlabsDurationSecs: null,
          elevenlabsCostCredits: null,
          ticketEmailMasked: "a***@example.org",
          ticketKind: "email" as const,
          endReason: "ended",
          startedAt: "2026-09-23T09:00:00.000Z",
          endedAt: "2026-09-23T09:02:00.000Z",
          createdAt: "2026-09-23T08:59:00.000Z",
        },
      ],
      nextCursor: null,
    };
    expect(AdminSessionsListResponseSchema.parse(value)).toEqual(value);
  });

  it("AdminSessionDetailResponseSchema accepts technical events but no transcript field", () => {
    const value = {
      id: "sess-1",
      env: "test",
      scenario: "shop",
      mode: "prod",
      state: "active",
      budgetSeconds: 900,
      startedAt: "2026-09-23T09:00:00.000Z",
      endedAt: null,
      reservedUntil: "2026-09-23T09:15:00.000Z",
      elevenlabsDurationSecs: null,
      elevenlabsCostCredits: null,
      ticketEmailMasked: null,
      ticketKind: null,
      // Auftrag E8-10 §3 (Befund A-03): Shop hat keine Rollenwahl - beide null.
      selectedRoleId: null,
      roleLabel: null,
      events: [{ sequence: 0, stepId: "step_reserve_item", status: "succeeded", display: { itemName: "Luna Stuhl" }, timestamp: "2026-09-23T09:00:01.000Z", receivedAt: "2026-09-23T09:00:01.100Z" }],
      // Auftrag E8-14 §1/§3: seither Pflichtfelder im Sitzungsdetail.
      clientEvents: [],
      callReport: null,
    };
    expect(AdminSessionDetailResponseSchema.parse(value)).toEqual(value);
    expect("transcript" in value).toBe(false);
  });

  it("AdminSessionDetailResponseSchema accepts a resolved roleLabel next to selectedRoleId (Auftrag E8-10 §3, Befund A-03)", () => {
    const value = {
      id: "sess-2",
      env: "test",
      scenario: "hotel",
      mode: "prod",
      state: "ended",
      budgetSeconds: 900,
      startedAt: "2026-09-23T09:00:00.000Z",
      endedAt: "2026-09-23T09:10:00.000Z",
      reservedUntil: null,
      elevenlabsDurationSecs: 600,
      elevenlabsCostCredits: 80,
      ticketEmailMasked: null,
      ticketKind: null,
      selectedRoleId: "HT-G301",
      roleLabel: "Anna Seidel (HT-G301)",
      events: [],
      clientEvents: [],
      callReport: null,
    };
    expect(AdminSessionDetailResponseSchema.parse(value)).toEqual(value);
  });
});

describe("Tickets (Vertrag E7-01 §3.4)", () => {
  it("AdminTicketsListResponseSchema accepts masked or full email plus every ticket state", () => {
    for (const state of ["issued", "active", "exhausted", "expired", "blocked"] as const) {
      const value = {
        items: [
          {
            id: "ticket-1",
            email: "a***@example.org",
            issuedAt: "2026-09-23T08:00:00.000Z",
            expiresAt: "2026-09-24T08:00:00.000Z",
            budgetSeconds: 900,
            consumedSeconds: 0,
            state,
            mailState: "sent",
            mailError: null,
            resendCount: 0,
            attemptsFailed: 0,
            blockedReason: null,
            adminExtended: false,
            kind: "email" as const,
            label: null,
          },
        ],
        nextCursor: null,
      };
      expect(AdminTicketsListResponseSchema.parse(value)).toEqual(value);
    }
  });

  it("AdminApplicationTicket* schemas (Auftrag E9-04 §A, Sprache ergänzt in E10-02a) apply defaults and round-trip the list item", () => {
    expect(AdminApplicationTicketRequestSchema.parse({ label: "TeleClinic", reason: "Bewerbung" })).toMatchObject({ budgetMinutes: 30, validDays: 14, language: "de" });
    expect(AdminApplicationTicketRequestSchema.parse({ label: "TeleClinic", reason: "Bewerbung", language: "en" })).toMatchObject({ language: "en" });
    expect(() => AdminApplicationTicketRequestSchema.parse({ label: "", reason: "Bewerbung" })).toThrow();

    const response = { ticketId: "t-1", code: "ABCD2345", link: "https://simeas.org/demo#code=ABCD2345", expiresAt: "2026-10-16T08:00:00.000Z", budgetSeconds: 1800 };
    expect(AdminApplicationTicketResponseSchema.parse(response)).toEqual(response);

    const item = {
      id: "t-1",
      label: "TeleClinic – AI & Automation Manager",
      issuedAt: "2026-10-02T08:00:00.000Z",
      expiresAt: "2026-10-16T08:00:00.000Z",
      state: "issued" as const,
      firstRedeemedAt: null,
      consumedSeconds: 0,
      budgetSeconds: 1800,
      scenariosUsed: [],
      conversationCount: 0,
      language: "de" as const,
    };
    expect(AdminApplicationTicketListItemSchema.parse(item)).toEqual(item);
    expect(AdminApplicationTicketsListResponseSchema.parse({ items: [item] })).toEqual({ items: [item] });
  });

  it("AdminTicketActionResponseSchema/AdminTicketExtendResponseSchema", () => {
    expect(AdminTicketActionResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(AdminTicketExtendResponseSchema.parse({ ok: true, expiresAt: "2026-09-25T08:00:00.000Z" })).toEqual({ ok: true, expiresAt: "2026-09-25T08:00:00.000Z" });
  });

  it("AdminTicketExceptionRequestSchema requires a YYYY-MM-DD date and a reason", () => {
    const value = { email: "visitor@example.org", date: "2026-09-23", extraTickets: 1 as const, reason: "Kulanz nach Rücksprache" };
    expect(AdminTicketExceptionRequestSchema.parse(value)).toEqual(value);
    expect(() => AdminTicketExceptionRequestSchema.parse({ ...value, date: "23.09.2026" })).toThrow();
  });

  it("AdminDisposableOverrideRequestSchema normalizes the domain to lowercase and requires a valid shape", () => {
    expect(AdminDisposableOverrideRequestSchema.parse({ domain: "Mailinator.COM", allow: true, reason: "Fehlklassifikation korrigiert" })).toMatchObject({ domain: "mailinator.com" });
    expect(() => AdminDisposableOverrideRequestSchema.parse({ domain: "no", allow: true, reason: "zu kurze Domain" })).toThrow();
  });

  it("AdminCreateOkResponseSchema", () => {
    expect(AdminCreateOkResponseSchema.parse({ ok: true })).toEqual({ ok: true });
  });
});
