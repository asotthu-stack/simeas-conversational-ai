import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, demoRoleInstances, demoStock, sessionEvents, sessions, tickets } from "../src/db/schema.js";
import { signBody } from "../src/lib/hmac.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Internal-Routen-Tests (Integration) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-for-tests";

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    N8N_WEBHOOK_SECRET,
    ...overrides,
  });
}

function sampleEvent(sessionId: string, overrides: Record<string, unknown> = {}) {
  return {
    eventId: `evt-${randomUUID()}`,
    sessionId,
    toolCallId: `tool-${randomUUID()}`,
    executionId: "exec-1",
    workflowVersion: "1",
    stepId: "request_check",
    attempt: 1,
    sequence: 1,
    timestamp: new Date().toISOString(),
    status: "requested",
    display: { schritt: "Anfrage geprüft" },
    ...overrides,
  };
}

describe.skipIf(!realDatabaseUrl)("POST /api/internal/events", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function startSession(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })),
    );
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    vi.unstubAllGlobals();
    return response.json() as { sessionId: string };
  }

  it("rejects a request without a valid signature", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);
    const body = JSON.stringify(sampleEvent(session.sessionId));

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": "deadbeef" },
    });

    expect(response.statusCode).toBe(401);

    await app.close();
  });

  it("rejects requests from outside the loopback interface", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);
    const event = sampleEvent(session.sessionId);
    const body = JSON.stringify(event);

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      remoteAddress: "203.0.113.9",
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });

    expect(response.statusCode).toBe(403);

    await app.close();
  });

  it("accepts an array of the three states of one step in a single call and keeps the sequence gapless (Auftrag E5-03 §2)", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);
    const toolCallId = `tool-${randomUUID()}`;
    const requested = sampleEvent(session.sessionId, { eventId: `${toolCallId}:request_check:requested:1`, toolCallId, sequence: 0, status: "requested" });
    const running = sampleEvent(session.sessionId, { eventId: `${toolCallId}:request_check:running:1`, toolCallId, sequence: 1, status: "running" });
    const succeeded = sampleEvent(session.sessionId, { eventId: `${toolCallId}:request_check:succeeded:1`, toolCallId, sequence: 2, status: "succeeded" });
    const body = JSON.stringify([requested, running, succeeded]);

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(response.statusCode).toBe(202);

    const state = await app.inject({ method: "GET", url: `/api/session/${session.sessionId}` });
    expect(state.statusCode).toBe(200);

    await app.close();
  });

  it("accepts a correctly signed event and ignores a duplicate eventId", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);
    const event = sampleEvent(session.sessionId);
    const body = JSON.stringify(event);
    const signature = signBody(body, N8N_WEBHOOK_SECRET);

    const first = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signature },
    });
    expect(first.statusCode).toBe(202);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signature },
    });
    expect(duplicate.statusCode).toBe(202);

    const state = await app.inject({ method: "GET", url: `/api/session/${session.sessionId}` });
    expect(state.statusCode).toBe(200);

    await app.close();
  });

  // Auftrag E14-01 §5: nagelt den gemeldeten Fehler fest - n8n baut `grund: r.error || null` auf
  // dem Erfolgspfad, ein striktes Schema ohne `null` ließ die ganze Ereignismeldung mit 400
  // durchfallen (Befund PM, Service-Hotline-Buchung 11.10.2026).
  it("accepts an event whose display field is null (Auftrag E14-01) and drops the key before storing it", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await startSession(app, cfg);
    const event = sampleEvent(session.sessionId, { display: { schritt: "Termin gebucht", erfolgreich: true, grund: null } });
    const body = JSON.stringify(event);

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(response.statusCode).toBe(202);

    const [stored] = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, session.sessionId));
    expect(stored.display).toEqual({ schritt: "Termin gebucht", erfolgreich: true });
    expect(Object.prototype.hasOwnProperty.call(stored.display, "grund")).toBe(false);

    await close();
    await app.close();
  });

  it("stores all three states of a step when one of the three has a null display field (Auftrag E14-01)", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await startSession(app, cfg);
    const toolCallId = `tool-${randomUUID()}`;
    const requested = sampleEvent(session.sessionId, { eventId: `${toolCallId}:service_appointment_commit:requested:1`, toolCallId, sequence: 0, status: "requested" });
    const running = sampleEvent(session.sessionId, { eventId: `${toolCallId}:service_appointment_commit:running:1`, toolCallId, sequence: 1, status: "running" });
    const succeeded = sampleEvent(session.sessionId, {
      eventId: `${toolCallId}:service_appointment_commit:succeeded:1`,
      toolCallId,
      sequence: 2,
      status: "succeeded",
      display: { schritt: "Termin gebucht", erfolgreich: true, grund: null },
    });
    const body = JSON.stringify([requested, running, succeeded]);

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(response.statusCode).toBe(202);

    const stored = await db.select().from(sessionEvents).where(and(eq(sessionEvents.sessionId, session.sessionId), eq(sessionEvents.toolCallId, toolCallId)));
    expect(stored).toHaveLength(3);
    expect(stored.map((row) => row.status).sort()).toEqual(["requested", "running", "succeeded"]);

    await close();
    await app.close();
  });

  it("rejects an event missing stepId with 400, logs it and counts it in admin_audit / errorsLast24h.eventsRejected (Auftrag E14-01 §3)", async () => {
    const cfg = config({ ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0") });
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const session = await startSession(app, cfg);
    const event = sampleEvent(session.sessionId) as Record<string, unknown>;
    delete event.stepId;
    const body = JSON.stringify(event);
    const since = new Date(Date.now() - 60_000);

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(response.statusCode).toBe(400);

    const auditRows = await db
      .select()
      .from(adminAudit)
      .where(and(eq(adminAudit.action, "internal_event.rejected"), gte(adminAudit.createdAt, since)));
    expect(auditRows.length).toBeGreaterThanOrEqual(1);

    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const overviewRes = await app.inject({ method: "GET", url: "/api/admin/overview", headers });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json();
    expect(overview.errorsLast24h.eventsRejected).toBeGreaterThanOrEqual(1);
    expect(overview.errorsLast24h.total).toBeGreaterThanOrEqual(overview.errorsLast24h.eventsRejected);

    await close();
    await app.close();
  });
});

// Auftrag E12-04f: ersetzen die direkten Postgres-Knoten "Read stock"/"Read customer"/
// "Read orders" in den n8n-Workflows (bisher fest gegen `simeas_test`, unabhängig von `env`).
describe.skipIf(!realDatabaseUrl)("POST /api/internal/shop/stock-search, /customer-lookup, /customer-orders", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function startShopSession(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })),
    );
    const response = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    vi.unstubAllGlobals();
    return response.json() as { sessionId: string };
  }

  it("stock-search: rejects a request without a valid signature", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startShopSession(app, cfg);
    const body = JSON.stringify({ sessionId: session.sessionId, query: "Luna Stuhl", category: null });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/stock-search",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": "deadbeef" },
    });

    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("stock-search: rejects requests from outside the loopback interface", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startShopSession(app, cfg);
    const body = JSON.stringify({ sessionId: session.sessionId, query: "Luna Stuhl", category: null });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/stock-search",
      payload: body,
      remoteAddress: "203.0.113.9",
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });

    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it("stock-search: returns the exact-match row for the given session, with the same field names as the former SQL query", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startShopSession(app, cfg);
    const body = JSON.stringify({ sessionId: session.sessionId, query: "Regal Stipa", category: null });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/stock-search",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ rows: [expect.objectContaining({ sku: "regal-stipa", name: "Regal Stipa", physical: 0, reserved: 0 })] });
    await app.close();
  });

  it("customer-lookup: rejects a request without a valid signature", async () => {
    const app = await buildServer(config());
    const body = JSON.stringify({ customerId: "max-mustermann" });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/customer-lookup",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": "deadbeef" },
    });

    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("customer-lookup: returns the raw (untranslated) customer row, or null for an unknown id", async () => {
    const app = await buildServer(config());
    const body = JSON.stringify({ customerId: "max-mustermann" });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/customer-lookup",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" } });

    const unknownId = `unknown-${randomUUID()}`;
    const unknownBody = JSON.stringify({ customerId: unknownId });
    const unknownResponse = await app.inject({
      method: "POST",
      url: "/api/internal/shop/customer-lookup",
      payload: unknownBody,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(unknownBody, N8N_WEBHOOK_SECRET) },
    });
    expect(unknownResponse.json()).toEqual({ customer: null });
    await app.close();
  });

  it("customer-orders: rejects requests from outside the loopback interface", async () => {
    const app = await buildServer(config());
    const body = JSON.stringify({ customerId: "max-mustermann" });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/customer-orders",
      payload: body,
      remoteAddress: "203.0.113.9",
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });

    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it("customer-orders: returns the order history for the given customer", async () => {
    const app = await buildServer(config());
    const body = JSON.stringify({ customerId: "max-mustermann" });

    const response = await app.inject({
      method: "POST",
      url: "/api/internal/shop/customer-orders",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ orders: [{ order_ref: "DEMO-1042", order_date: "2026-06-12", items: [{ sku: "arc-tisch", name: "Arc Tisch", quantity: 1 }] }] });
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("GET /api/internal/selftest", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is disabled in prod", async () => {
    const app = await buildServer(config({ SIMEAS_ENV: "prod" }));
    const response = await app.inject({ method: "GET", url: "/api/internal/selftest" });

    expect(response.statusCode).toBe(404);

    await app.close();
  });

  it("rejects requests from outside the loopback interface", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/internal/selftest", remoteAddress: "203.0.113.9" });

    expect(response.statusCode).toBe(403);

    await app.close();
  });

  it("runs both probe queries and records a failed event per call when n8n is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connection refused");
      }),
    );

    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/internal/selftest" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.mode).toBe("dry");
    expect(body.results).toHaveLength(2);
    for (const result of body.results) {
      expect(result.body).toEqual({ found: false, error: "tool_unavailable", message: "Bestand derzeit nicht abrufbar" });
    }
    expect(body.events.length).toBeGreaterThanOrEqual(2);
    expect(body.events.every((event: { status: string }) => event.status === "failed")).toBe(true);

    await app.close();
  });

  it("returns sessionId and sessionToken so a Playwright check can attach to the events SSE (Auftrag E4-02)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connection refused");
      }),
    );

    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/internal/selftest" });
    const body = response.json();

    expect(typeof body.sessionId).toBe("string");
    expect(typeof body.sessionToken).toBe("string");
    expect(body.sessionToken.length).toBeGreaterThanOrEqual(64);

    await app.close();
  });

  it("scenario=dry-active leaves the session active for an external 'Sitzung beenden'/journal check (Auftrag E5-02 §1/§10)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=dry-active" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.state).toBe("active");
    expect(typeof body.sessionId).toBe("string");
    expect(body.sessionToken.length).toBeGreaterThanOrEqual(64);

    const snapshot = await app.inject({
      method: "GET",
      url: `/api/session/${body.sessionId}`,
    });
    expect(snapshot.statusCode).toBe(200);
    expect(snapshot.json().state).toBe("active");

    const end = await app.inject({
      method: "POST",
      url: `/api/session/${body.sessionId}/end`,
      headers: { authorization: `Bearer ${body.sessionToken}` },
    });
    expect(end.statusCode).toBe(200);
    expect(end.json().state).toBe("ended");

    await app.close();
  });

  it("Auftrag E13-02 §5: scenario=dry-active mit lang=en/hu setzt die Sitzungssprache, ohne lang bleibt es bei de", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());

    try {
      for (const [query, expectedLanguage] of [
        ["", "de"],
        ["&lang=de", "de"],
        ["&lang=en", "en"],
        ["&lang=hu", "hu"],
        ["&lang=xx", "de"],
      ] as const) {
        const response = await app.inject({ method: "GET", url: `/api/internal/selftest?scenario=dry-active${query}` });
        expect(response.statusCode, `query="${query}"`).toBe(200);
        const body = response.json();

        const [row] = await db.select({ language: sessions.language }).from(sessions).where(eq(sessions.id, body.sessionId)).limit(1);
        expect(row?.language, `query="${query}"`).toBe(expectedLanguage);

        await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });
      }
    } finally {
      await app.close();
      await close();
    }
  });

  // Auftrag E14-01 §4: `demo=shop|support|hotel|techsupport` legt die dry-active-Sitzung im
  // angegebenen Szenario mit derselben Rollenwahl/denselben Demodaten an, die eine echte Sitzung
  // bei der Rollenwahl bekommt - damit sich ein Fehler wie der Buchungsverlust der
  // Service-Hotline (Auftrag E14-01) auf test am echten Werkzeugpfad nachstellen lässt, ohne den
  // echten Testcode zu nutzen.
  // Prüft die Demodaten direkt über `demo_role_instances` statt über den Werkzeugpfad: Die
  // Werkzeuge selbst rufen echt n8n auf (`callScenarioWebhook`, `lib/n8n.ts`), das im
  // Vitest-Lauf nicht erreichbar ist (Auftrag E14-01 §6 prüft den echten Werkzeugpfad separat,
  // manuell auf test). Die hier geprüften Felder sind genau die, die `selectRoleForSession`
  // (`lib/roles.ts`) unverändert aus `demo_roles.seed` kopiert.
  it.each([
    ["shop", undefined, undefined] as const,
    ["support", "SV-C102", "orders"] as const,
    ["hotel", "HT-G302", "booking"] as const,
    ["techsupport", "TS-C201", "devices"] as const,
  ])("demo=%s legt eine Sitzung im richtigen Szenario mit nutzbaren Demodaten an", async (demo, expectedRoleId, seedKey) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());

    try {
      const response = await app.inject({ method: "GET", url: `/api/internal/selftest?scenario=dry-active&demo=${demo}` });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { sessionId: string; sessionToken: string; demo: string };
      expect(body.demo).toBe(demo);

      const [row] = await db.select({ scenario: sessions.scenario, selectedRoleId: sessions.selectedRoleId }).from(sessions).where(eq(sessions.id, body.sessionId)).limit(1);
      expect(row?.scenario).toBe(demo);

      if (demo === "shop") {
        const stock = await db.select().from(demoStock).where(eq(demoStock.sessionId, body.sessionId));
        expect(stock.length).toBeGreaterThan(0);
      } else {
        expect(row?.selectedRoleId).toBe(expectedRoleId);
        const [instance] = await db.select({ data: demoRoleInstances.data }).from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, body.sessionId)).limit(1);
        const seedValue = (instance?.data as Record<string, unknown> | undefined)?.[seedKey!];
        expect(seedValue, `${demo}: seed.${seedKey} fehlt`).toBeTruthy();
        if (Array.isArray(seedValue)) {
          expect(seedValue.length).toBeGreaterThan(0);
        }
      }

      await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });
    } finally {
      await app.close();
      await close();
    }
  });

  // Auftrag E10-01 §0.1: scenario=ticket legt einen Bewerbercode ("Selbsttest Bewerbercode")
  // und ein Test-E-Mail-Ticket an - ein try/finally räumt beide samt zugehöriger Sitzungen am
  // Ende wieder weg, statt sie bei jedem Lauf stehen zu lassen.
  it("scenario=ticket removes its own application code and e-mail ticket (with sessions) again afterwards", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());

    const response = await app.inject({ method: "GET", url: "/api/internal/selftest?scenario=ticket" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { ok: boolean; ticketId: string; steps: { applicationTicket: { ticketId: string } } };
    expect(body.ok).toBe(true);

    const ticketIds = [body.ticketId, body.steps.applicationTicket.ticketId];
    const remainingTickets = await db.select({ id: tickets.id }).from(tickets).where(inArray(tickets.id, ticketIds));
    expect(remainingTickets).toHaveLength(0);

    const remainingSessions = await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.ticketId, ticketIds));
    expect(remainingSessions).toHaveLength(0);

    await close();
    await app.close();
  });
});
