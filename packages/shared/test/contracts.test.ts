import { describe, expect, it } from "vitest";
import {
  ApiErrorSchema,
  HealthResponseSchema,
  LanguageSchema,
  ScenarioIdSchema,
  ShopCartRequestSchema,
  ShopCartResponseSchema,
  ShopCheckStockRequestSchema,
  ShopCheckStockResponseSchema,
  ShopCustomerContextResponseSchema,
  ShopOrderResponseSchema,
  ShopOrderSettleResultSchema,
  ShopReserveRequestSchema,
  ShopReserveResultSchema,
  SessionModeResponseSchema,
  SessionStateSchema,
  TicketRedeemRequestSchema,
  TicketRedeemResponseSchema,
  TicketRequestResponseSchema,
  TicketRequestSchema,
  TicketStateSchema,
  TicketStatusResponseSchema,
  WorkflowEventBatchSchema,
  WorkflowEventSchema,
} from "../src/index.js";

describe("ApiErrorSchema", () => {
  it("validates a well-formed error", () => {
    const value = { error: { code: "not_found", message: "Nicht gefunden" } };
    expect(ApiErrorSchema.parse(value)).toEqual(value);
  });

  it("rejects a missing message", () => {
    expect(() => ApiErrorSchema.parse({ error: { code: "not_found" } })).toThrow();
  });
});

describe("HealthResponseSchema", () => {
  it("validates a well-formed health response", () => {
    const value = { ok: true, env: "dev", version: "0.1.0" };
    expect(HealthResponseSchema.parse(value)).toEqual(value);
  });

  it("rejects an unknown environment", () => {
    expect(() => HealthResponseSchema.parse({ ok: true, env: "staging", version: "0.1.0" })).toThrow();
  });
});

describe("ScenarioIdSchema", () => {
  it("accepts every documented scenario", () => {
    for (const scenario of ["support", "hotel", "techsupport", "shop"]) {
      expect(ScenarioIdSchema.parse(scenario)).toBe(scenario);
    }
  });

  it("rejects an undocumented scenario", () => {
    expect(() => ScenarioIdSchema.parse("restaurant")).toThrow();
  });
});

describe("LanguageSchema", () => {
  it("accepts every documented language", () => {
    for (const language of ["de", "en", "hu"]) {
      expect(LanguageSchema.parse(language)).toBe(language);
    }
  });
});

describe("SessionStateSchema", () => {
  it("accepts every documented state", () => {
    for (const state of ["preparing", "connecting", "active", "ended", "expired", "aborted"]) {
      expect(SessionStateSchema.parse(state)).toBe(state);
    }
  });
});

describe("SessionModeResponseSchema", () => {
  // Auftrag E8-01 §1: `scenarios` (je Szenario enabled/agentConfigured) ist seither Pflichtfeld.
  // Auftrag E10-02a: `languages` ergänzt die Verfügbarkeit je Gesprächssprache.
  const scenarios = {
    shop: { enabled: true, agentConfigured: true, languages: { de: true, en: false } },
    support: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    techsupport: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    hotel: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
    emotive: { enabled: false, agentConfigured: false, languages: { de: false, en: false } },
  };

  it("accepts the test mode response (Auftrag E6-01 §6)", () => {
    const value = { mode: "test", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, capacityUnavailableReason: null, scenarios, qualityAnalysis: "off" };
    expect(SessionModeResponseSchema.parse(value)).toEqual(value);
  });

  it("accepts prod with ticketing enabled", () => {
    const value = { mode: "prod", ticketing: true, maintenance: false, maintenanceMessage: "", capacityAvailable: true, capacityUnavailableReason: null, scenarios, qualityAnalysis: "claude_api" };
    expect(SessionModeResponseSchema.parse(value)).toEqual(value);
  });

  it("rejects a missing maintenance flag", () => {
    expect(() => SessionModeResponseSchema.parse({ mode: "prod", ticketing: true, capacityAvailable: true })).toThrow();
  });
});

describe("TicketRequestSchema / TicketRequestResponseSchema (Auftrag E6-01 §2)", () => {
  it("accepts a well-formed request", () => {
    const value = { email: "visitor@example.org", scenario: "shop" as const };
    expect(TicketRequestSchema.parse(value)).toEqual(value);
  });

  it("accepts a request without scenario", () => {
    expect(TicketRequestSchema.parse({ email: "visitor@example.org" })).toEqual({ email: "visitor@example.org" });
  });

  it("always answers ok:true regardless of internal state (Enumeration-Schutz)", () => {
    const value = { ok: true as const, message: "Falls die Adresse gültig ist, erhalten Sie in Kürze eine E-Mail." };
    expect(TicketRequestResponseSchema.parse(value)).toEqual(value);
  });
});

describe("TicketRedeemRequestSchema / TicketRedeemResponseSchema (Auftrag E6-01 §4)", () => {
  it("accepts a well-formed redeem request", () => {
    const value = { email: "visitor@example.org", code: "ABCD2345" };
    expect(TicketRedeemRequestSchema.parse(value)).toEqual(value);
  });

  it("accepts a well-formed redeem response", () => {
    const value = { ticketToken: "a".repeat(64), budgetRemainingSeconds: 900, expiresAt: "2026-09-22T10:00:00.000Z" };
    expect(TicketRedeemResponseSchema.parse(value)).toEqual(value);
  });
});

describe("TicketStateSchema", () => {
  it("accepts every documented state", () => {
    for (const state of ["issued", "active", "exhausted", "expired", "blocked"]) {
      expect(TicketStateSchema.parse(state)).toBe(state);
    }
  });
});

describe("TicketStatusResponseSchema (Auftrag E6-02 §3)", () => {
  it("accepts a well-formed status response", () => {
    const value = { state: "issued" as const, budgetRemainingSeconds: 780, expiresAt: "2026-09-22T10:00:00.000Z" };
    expect(TicketStatusResponseSchema.parse(value)).toEqual(value);
  });

  it("rejects an undocumented state", () => {
    expect(() => TicketStatusResponseSchema.parse({ state: "cancelled", budgetRemainingSeconds: 0, expiresAt: "2026-09-22T10:00:00.000Z" })).toThrow();
  });
});

describe("WorkflowEventSchema", () => {
  it("validates a well-formed workflow event", () => {
    const value = {
      eventId: "evt_1",
      sessionId: "sess_1",
      toolCallId: "tool_1",
      executionId: "exec_1",
      workflowVersion: "1.0.0",
      stepId: "step_reserve_item",
      attempt: 1,
      sequence: 3,
      timestamp: "2026-09-19T12:00:00.000Z",
      status: "succeeded",
      display: { itemName: "Kaffeemaschine", quantity: 2, inStock: true },
    };
    expect(WorkflowEventSchema.parse(value)).toEqual(value);
  });

  it("rejects an unknown status", () => {
    const value = {
      eventId: "evt_1",
      sessionId: "sess_1",
      toolCallId: "tool_1",
      executionId: "exec_1",
      workflowVersion: "1.0.0",
      stepId: "step_reserve_item",
      attempt: 1,
      sequence: 3,
      timestamp: "2026-09-19T12:00:00.000Z",
      status: "pending",
      display: {},
    };
    expect(() => WorkflowEventSchema.parse(value)).toThrow();
  });

  it("rejects display values outside string, number or boolean", () => {
    const value = {
      eventId: "evt_1",
      sessionId: "sess_1",
      toolCallId: "tool_1",
      executionId: "exec_1",
      workflowVersion: "1.0.0",
      stepId: "step_reserve_item",
      attempt: 1,
      sequence: 3,
      timestamp: "2026-09-19T12:00:00.000Z",
      status: "running",
      display: { nested: { not: "allowed" } },
    };
    expect(() => WorkflowEventSchema.parse(value)).toThrow();
  });
});

describe("ShopCheckStockRequestSchema", () => {
  it("accepts a well-formed tool request", () => {
    const value = { session_token: "a".repeat(64), query: "Luna Stuhl", quantity: 2 };
    expect(ShopCheckStockRequestSchema.parse(value)).toEqual(value);
  });

  it("rejects a short session token", () => {
    expect(() => ShopCheckStockRequestSchema.parse({ session_token: "short", query: "Luna Stuhl" })).toThrow();
  });
});

describe("ShopCheckStockResponseSchema", () => {
  it("accepts a found result with the demo-data note", () => {
    const value = {
      found: true,
      products: [
        {
          sku: "luna-stuhl",
          name: "Luna Stuhl",
          description: "shop.product.luna-stuhl.description",
          price_eur: 229,
          physical: 24,
          reserved: 0,
          available: 24,
          restock_expected_at: null,
          restock_qty: null,
        },
      ],
      message: "1 Treffer",
      note: "Demodaten" as const,
    };
    expect(ShopCheckStockResponseSchema.parse(value)).toEqual(value);
  });

  it("accepts the tool_unavailable fallback shape", () => {
    const value = { found: false as const, error: "tool_unavailable" as const, message: "Bestand derzeit nicht abrufbar" };
    expect(ShopCheckStockResponseSchema.parse(value)).toEqual(value);
  });

  it("Auftrag E13-02 §2/§3.2: akzeptiert weiterhin eine Antwort ganz ohne description (noch nicht importierter n8n-Workflow) - sonst würde shop_check_stock schon vor dem Import an der Schemaprüfung scheitern", () => {
    const value = {
      found: true,
      products: [{ sku: "luna-stuhl", name: "Luna Stuhl", price_eur: 229, physical: 24, reserved: 0, available: 24, restock_expected_at: null, restock_qty: null }],
      message: "1 Treffer",
      note: "Demodaten" as const,
    };
    expect(ShopCheckStockResponseSchema.parse(value)).toEqual(value);
  });
});

describe("ShopCustomerContextResponseSchema", () => {
  it("accepts a customer with order history", () => {
    const value = {
      customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" },
      recent_orders: [{ order_ref: "DEMO-1042", date: "2026-06-12", items: [{ sku: "arc-tisch", name: "Arc Tisch", quantity: 1 }] }],
      note: "Demodaten" as const,
    };
    expect(ShopCustomerContextResponseSchema.parse(value)).toEqual(value);
  });

  it("accepts the no-customer-selected shape", () => {
    const value = { customer: null, message: "Bitte zuerst Kundenrolle wählen" };
    expect(ShopCustomerContextResponseSchema.parse(value)).toEqual(value);
  });
});

describe("ShopCartRequestSchema", () => {
  it("requires quantity for add/set but not for remove", () => {
    expect(() => ShopCartRequestSchema.parse({ session_token: "a".repeat(64), action: "set", sku: "luna-stuhl" })).toThrow();
    expect(ShopCartRequestSchema.parse({ session_token: "a".repeat(64), action: "remove", sku: "luna-stuhl" })).toMatchObject({ action: "remove" });
  });
});

describe("ShopCartResponseSchema", () => {
  it("accepts an insufficient_stock rejection with the available quantity", () => {
    const value = {
      ok: false,
      cart: { items: [], total_eur: 0, status: "open" as const, version: 0 },
      message: "Nur 5 verfügbar",
      error: "insufficient_stock" as const,
      available: 5,
      recommendations: [] as const,
    };
    expect(ShopCartResponseSchema.parse(value)).toEqual(value);
  });

  it("defaults recommendations to an empty array when the field is missing (older responses)", () => {
    const value = { ok: true, cart: { items: [], total_eur: 0, status: "open" as const, version: 0 }, message: "Warenkorb ist leer" };
    expect(ShopCartResponseSchema.parse(value)).toEqual({ ...value, recommendations: [] });
  });

  it("accepts up to two recommendations with the German cross-sell reason (Auftrag E5-03 §1)", () => {
    const value = {
      ok: true,
      cart: { items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 2, unit_price_eur: 229, line_total_eur: 458 }], total_eur: 458, status: "reserved" as const, version: 1 },
      message: "Position hinzugefügt",
      recommendations: [{ sku: "bodengleiter-set", name: "Bodengleiter-Set", price_eur: 12.9, available: 40, reason: "Bodengleiter-Set passend zu Luna Stuhl" }],
    };
    expect(ShopCartResponseSchema.parse(value)).toEqual(value);
  });

  it("rejects more than two recommendations", () => {
    const rec = { sku: "a", name: "A", price_eur: 1, available: 1, reason: "r" };
    const value = {
      ok: true,
      cart: { items: [], total_eur: 0, status: "open" as const, version: 0 },
      message: "ok",
      recommendations: [rec, rec, rec],
    };
    expect(() => ShopCartResponseSchema.parse(value)).toThrow();
  });
});

describe("ShopOrderResponseSchema", () => {
  it("accepts a created order", () => {
    const value = {
      order_id: "DEMO-12345",
      version: 1,
      total_eur: 22.9,
      items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 1, unit_price_eur: 22.9 }],
      message: "Auftrag DEMO-12345 angelegt",
    };
    expect(ShopOrderResponseSchema.parse(value)).toEqual(value);
  });

  it("accepts the empty_cart error shape", () => {
    const value = { error: "empty_cart" as const, message: "Warenkorb ist leer" };
    expect(ShopOrderResponseSchema.parse(value)).toEqual(value);
  });
});

describe("ShopReserveRequestSchema (intern)", () => {
  it("requires a positive quantity", () => {
    expect(() =>
      ShopReserveRequestSchema.parse({ operationId: "op1", sessionId: "s1", sku: "luna-stuhl", action: "add", quantity: 0 }),
    ).toThrow();
  });
});

describe("ShopReserveResultSchema (intern)", () => {
  it("accepts a cent-based recommendation alongside the reserved cart (Auftrag E5-03 §1)", () => {
    const value = {
      ok: true,
      cart: { items: [{ sku: "luna-stuhl", name: "Luna Stuhl", quantity: 2, unitPriceCents: 22900 }], totalCents: 45800, status: "reserved", version: 1 },
      recommendations: [{ sku: "bodengleiter-set", name: "Bodengleiter-Set", priceCents: 1290, available: 40, reason: "Bodengleiter-Set passend zu Luna Stuhl" }],
    };
    expect(ShopReserveResultSchema.parse(value)).toEqual(value);
  });

  it("requires recommendations even when empty", () => {
    const value = { ok: true, cart: { items: [], totalCents: 0, status: "open", version: 0 } };
    expect(() => ShopReserveResultSchema.parse(value)).toThrow();
  });
});

describe("WorkflowEventBatchSchema (Auftrag E5-03 §2)", () => {
  const baseEvent = {
    eventId: "evt_1",
    sessionId: "sess_1",
    toolCallId: "tool_1",
    executionId: "exec_1",
    workflowVersion: "1",
    stepId: "request_check",
    attempt: 1,
    sequence: 0,
    timestamp: "2026-09-19T12:00:00.000Z",
    status: "requested" as const,
    display: {},
  };

  it("accepts a single event, unchanged from before (abwärtskompatibel)", () => {
    expect(WorkflowEventBatchSchema.parse(baseEvent)).toEqual(baseEvent);
  });

  it("accepts an array of the three states of one step in a single call", () => {
    const running = { ...baseEvent, eventId: "evt_2", sequence: 1, status: "running" as const };
    const succeeded = { ...baseEvent, eventId: "evt_3", sequence: 2, status: "succeeded" as const };
    const value = [baseEvent, running, succeeded];
    expect(WorkflowEventBatchSchema.parse(value)).toEqual(value);
  });

  it("rejects an empty array", () => {
    expect(() => WorkflowEventBatchSchema.parse([])).toThrow();
  });
});

describe("ShopOrderSettleResultSchema (intern)", () => {
  it("accepts a completed settlement", () => {
    const value = {
      ok: true,
      order: { id: "DEMO-12345", version: 1, status: "completed" as const, totalCents: 2290, currency: "EUR" as const, paidAt: "2026-09-20T10:00:00.000Z" },
    };
    expect(ShopOrderSettleResultSchema.parse(value)).toEqual(value);
  });

  it("accepts a version_mismatch rejection", () => {
    expect(ShopOrderSettleResultSchema.parse({ ok: false, error: "version_mismatch" })).toEqual({ ok: false, error: "version_mismatch" });
  });

  it("accepts a session_expired rejection (Befund 2, E5-04-Pruefbericht.md §4)", () => {
    expect(ShopOrderSettleResultSchema.parse({ ok: false, error: "session_expired" })).toEqual({ ok: false, error: "session_expired" });
  });
});
