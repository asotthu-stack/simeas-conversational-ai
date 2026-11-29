import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { toolCalls } from "../src/db/schema.js";
import { createOrderFromCart, reserveCartItem } from "../src/lib/shop.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Shop-Routen-Tests (Integration) werden übersprungen.");
}

function config() {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ELEVENLABS_AGENT_ID_SHOP_EN: "agent_shop_en_test",
    N8N_WEBHOOK_SECRET: "n8n-secret-for-tests",
  });
}

function stubElevenLabsAndN8n(n8nHandler: (path: string, body: string) => Response): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 });
      }
      const match = /\/webhook\/simeas\/shop\/([\w-]+)$/.exec(url);
      if (match) {
        return n8nHandler(match[1], init?.body as string);
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

async function startSession(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>, language: "de" | "en" = "de") {
  const response = await app.inject({
    method: "POST",
    url: "/api/session/start",
    payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE, language },
    remoteAddress: randomTestIp(),
  });
  return response.json() as { sessionId: string; sessionToken: string };
}

describe.skipIf(!realDatabaseUrl)("Shop-Toolrouten (Auftrag E5-01)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("customer-context: rejects an invalid session token with 401", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/customer-context",
      payload: { session_token: "a".repeat(64) },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("customer-context: reports no customer selected without inventing one", async () => {
    stubElevenLabsAndN8n((path) => {
      expect(path).toBe("customer-context");
      return new Response(JSON.stringify({ customer: null, message: "Bitte zuerst Kundenrolle wählen" }), { status: 200 });
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/customer-context",
      payload: { session_token: session.sessionToken },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ customer: null, message: "Bitte zuerst Kundenrolle wählen" });
    await app.close();
  });

  it("cart: falls back to the current cart snapshot when n8n is unreachable", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("connection refused");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "add", sku: "luna-stuhl", quantity: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, cart: { items: [], total_eur: 0, status: "open" } });
    await app.close();
  });

  it("cart: rejects a malformed request (missing quantity for 'set')", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart",
      payload: { session_token: session.sessionToken, action: "set", sku: "luna-stuhl" },
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it("cart-get: returns an empty cart for a fresh session without calling n8n", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("cart-get darf n8n nicht aufrufen");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/cart-get",
      payload: { session_token: session.sessionToken },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, cart: { items: [], total_eur: 0, status: "open" } });
    await app.close();
  });

  it("order: reports order_unavailable instead of inventing an order when n8n is unreachable", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("connection refused");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/shop/order",
      payload: { session_token: session.sessionToken, confirm: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ error: "order_unavailable", message: "Auftrag derzeit nicht anlegbar" });
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("Shop-Sitzungsrouten (Auftrag E5-01)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POST /shop/customer: rejects without a Bearer token", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: `/api/session/${randomUUID()}/shop/customer`,
      payload: { customerId: "max-mustermann" },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("POST /shop/customer: 404 for an unknown customer, then 200 for a known one", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("kein n8n-Aufruf für diese Route erwartet");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const unknown = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/customer`,
      payload: { customerId: "does-not-exist" },
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(unknown.statusCode).toBe(404);

    const known = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/customer`,
      payload: { customerId: "max-mustermann" },
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual({ ok: true, customer: { id: "max-mustermann", name: "Max Mustermann", segment: "Privatkunde" } });
    await app.close();
  });

  it("Auftrag E10-02b/E10-02b2 §2: POST /shop/customer liefert ein englisches Kundensegment in einer en-Sitzung", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("kein n8n-Aufruf für diese Route erwartet");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg, "en");

    const known = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/customer`,
      payload: { customerId: "max-mustermann" },
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual({ ok: true, customer: { id: "max-mustermann", name: "Max Mustermann", segment: "private customer" } });
    await app.close();
  });

  it("GET /shop/state: reflects the session-scoped catalog and an empty cart for a fresh session", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("kein n8n-Aufruf für diese Route erwartet");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "GET",
      url: `/api/session/${session.sessionId}/shop/state`,
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.customer).toBeNull();
    expect(body.order).toBeNull();
    expect(body.cart).toEqual({ items: [], total_eur: 0, status: "open", version: 0 });
    expect(body.catalog.length).toBeGreaterThan(0);
    await app.close();
  });

  it("POST /shop/pay: rejects when no order is pending", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("kein n8n-Aufruf für diese Route erwartet");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const response = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/pay`,
      payload: {},
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("no_pending_order");
    await app.close();
  });

  it("POST /shop/pay: records tool_calls.duration_ms for shop_pay (Auftrag E8-10 §5, Befund A-05 - vorher immer NULL)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    let settleResponse: () => Response = () => {
      throw new Error("noch keine Bestellung angelegt");
    };
    stubElevenLabsAndN8n(() => settleResponse());
    const session = await startSession(app, cfg);

    await reserveCartItem(db, { operationId: randomUUID(), sessionId: session.sessionId, sku: "luna-stuhl", action: "add", quantity: 1 });
    const created = await createOrderFromCart(db, { operationId: randomUUID(), sessionId: session.sessionId });
    if (!created.ok || !created.order) throw new Error("Auftrag nicht angelegt");
    const { id: orderId, version, totalCents } = created.order;
    settleResponse = () =>
      new Response(JSON.stringify({ ok: true, order: { id: orderId, version, status: "completed", totalCents, currency: "EUR", paidAt: new Date().toISOString() } }), { status: 200 });

    const response = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/pay`,
      payload: {},
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(response.statusCode).toBe(200);

    const [toolCall] = await db
      .select({ durationMs: toolCalls.durationMs })
      .from(toolCalls)
      .where(and(eq(toolCalls.sessionId, session.sessionId), eq(toolCalls.tool, "shop_pay")))
      .orderBy(desc(toolCalls.createdAt))
      .limit(1);
    expect(toolCall?.durationMs).not.toBeNull();
    expect(toolCall!.durationMs).toBeGreaterThanOrEqual(0);

    await close();
    await app.close();
  });

  it("POST /shop/order/modify and /shop/order/cancel: reject when there is nothing to modify/cancel", async () => {
    stubElevenLabsAndN8n(() => {
      throw new Error("kein n8n-Aufruf für diese Route erwartet");
    });
    const cfg = config();
    const app = await buildServer(cfg);
    const session = await startSession(app, cfg);

    const modify = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/order/modify`,
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(modify.statusCode).toBe(409);

    const cancel = await app.inject({
      method: "POST",
      url: `/api/session/${session.sessionId}/shop/order/cancel`,
      headers: { authorization: `Bearer ${session.sessionToken}` },
    });
    expect(cancel.statusCode).toBe(409);
    await app.close();
  });
});
