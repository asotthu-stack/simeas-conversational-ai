import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { demoStock, sessionEvents, sessions, toolCalls } from "../db/schema.js";
import { computeT0, formatCivilDate } from "./demo-dates.js";
import { copyDemoStockForSession } from "./events.js";
import { signBody } from "./hmac.js";
import { generateSessionToken, hashToken } from "./session-token.js";

interface Step {
  step: string;
  statusCode: number;
  body: unknown;
}

interface SessionLog {
  sessionId: string;
  sessionToken: string;
  steps: Step[];
  events: Array<{ sequence: number; stepId: string; status: string; display: unknown }>;
  toolCalls: Array<{ tool: string; status: string; durationMs: number | null; createdAt: Date }>;
}

/**
 * Legt eine `dry`-Sitzung an (wie der bestehende Selbsttest) und kopiert den Demo-Bestand.
 * `t0Date` (Auftrag E8-12b, Nachtrag zu §9): ohne gesetztes `t0Date` liefert
 * `copyDemoStockForSession`/`computeShopRestockFields` (`lib/shop.ts`) für JEDEN Artikel
 * `restockExpectedAt:null` (früher Rückgabepfad bei fehlendem T0), unabhängig vom
 * `SHOP_RESTOCK_PLAN` - der Schritt "restock-info" hätte sonst nie den beabsichtigten
 * bekannten Termin gezeigt, wie bei Service/Hotel-Selbsttests (`routes/internal.ts`,
 * `formatCivilDate(computeT0())`).
 */
async function createDrySession(db: Db, config: Config): Promise<{ sessionId: string; token: string }> {
  const token = generateSessionToken();
  const budgetSeconds = config.SESSION_BUDGET_SECONDS;
  const [row] = await db
    .insert(sessions)
    .values({
      env: config.SIMEAS_ENV,
      scenario: "shop",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds,
      reservedUntil: new Date(Date.now() + budgetSeconds * 1000),
      startedAt: new Date(),
      t0Date: formatCivilDate(computeT0()),
    })
    .returning({ id: sessions.id });
  await copyDemoStockForSession(db, row.id);
  return { sessionId: row.id, token };
}

async function endDrySession(db: Db, sessionId: string): Promise<void> {
  await db.update(sessions).set({ state: "ended", endedAt: new Date() }).where(eq(sessions.id, sessionId));
}

async function stockRow(db: Db, sessionId: string, sku: string) {
  const [row] = await db
    .select({ physical: demoStock.physical, reserved: demoStock.reserved })
    .from(demoStock)
    .where(and(eq(demoStock.sessionId, sessionId), eq(demoStock.sku, sku)))
    .limit(1);
  return row ?? null;
}

/** Ereignisfolge einer Sitzung, wie der bestehende Selbsttest sie ausliest (Auftrag E5-01 §Selbsttest). */
async function fetchEvents(db: Db, sessionId: string): Promise<SessionLog["events"]> {
  return db
    .select({ sequence: sessionEvents.sequence, stepId: sessionEvents.stepId, status: sessionEvents.status, display: sessionEvents.display })
    .from(sessionEvents)
    .where(eq(sessionEvents.sessionId, sessionId))
    .orderBy(asc(sessionEvents.sequence), asc(sessionEvents.sourceSequence));
}

/** Werkzeugantwortzeiten (Auftrag E5-03 §2/§4: `tool_calls.duration_ms` je Route, Ziel < 500 ms für cart/order/check-stock). */
async function fetchToolCalls(db: Db, sessionId: string): Promise<SessionLog["toolCalls"]> {
  return db
    .select({ tool: toolCalls.tool, status: toolCalls.status, durationMs: toolCalls.durationMs, createdAt: toolCalls.createdAt })
    .from(toolCalls)
    .where(eq(toolCalls.sessionId, sessionId))
    .orderBy(asc(toolCalls.createdAt));
}

class SessionRunner {
  readonly steps: Step[] = [];
  constructor(
    private readonly app: FastifyInstance,
    readonly sessionId: string,
    readonly token: string,
  ) {}

  async call(step: string, method: "GET" | "POST", url: string, payload?: Record<string, unknown>, useAuth = true) {
    const response = await this.app.inject({
      method,
      url,
      payload,
      headers: useAuth ? { authorization: `Bearer ${this.token}` } : undefined,
    });
    this.steps.push({ step, statusCode: response.statusCode, body: response.json() });
    return response;
  }

  record(step: string, body: unknown): void {
    this.steps.push({ step, statusCode: 200, body });
  }
}

/**
 * Vollständiger Selbsttest der Bestellhotline (Auftrag E5-01 §"Selbsttest
 * erweitern", `GET /api/internal/selftest?scenario=shop-full`). Nutzt
 * `app.inject`, damit dieselben Routen/Validierungen wie ein echter Besucher
 * durchlaufen werden; nur der Idempotenzbeleg für `/reserve` ruft den
 * internen Endpunkt direkt auf, weil dafür kein Toolaufruf existiert.
 */
export async function runShopFullSelftest(app: FastifyInstance, db: Db, config: Config): Promise<Record<string, unknown>> {
  // Sitzung 1: vollständiger Kauf inkl. Mengenänderung, Bestandsgrenze, Zahlung und Doppel-Zahlung.
  const s1 = await createDrySession(db, config);
  const run1 = new SessionRunner(app, s1.sessionId, s1.token);
  await run1.call("select-customer", "POST", `/api/session/${s1.sessionId}/shop/customer`, { customerId: "max-mustermann" });
  await run1.call("customer-context", "POST", "/api/tools/shop/customer-context", { session_token: s1.token }, false);
  await run1.call("cart-add-2", "POST", "/api/tools/shop/cart", { session_token: s1.token, action: "add", sku: "luna-stuhl", quantity: 2 }, false);
  // Auftrag E5-03 §1/§4: nach cart-add-2 enthält recommendations das Bodengleiter-Set (kompatibel,
  // verfügbar, noch nicht im Warenkorb); nach diesem Zubehör-Add verschwindet die Empfehlung wieder
  // (bereits im Warenkorb) - sichtbar am folgenden cart-set-3-Schritt.
  await run1.call("cart-add-accessory", "POST", "/api/tools/shop/cart", { session_token: s1.token, action: "add", sku: "bodengleiter-set", quantity: 1 }, false);
  await run1.call("cart-set-3", "POST", "/api/tools/shop/cart", { session_token: s1.token, action: "set", sku: "luna-stuhl", quantity: 3 }, false);
  await run1.call(
    "cart-add-insufficient",
    "POST",
    "/api/tools/shop/cart",
    { session_token: s1.token, action: "add", sku: "luna-stuhl", quantity: 100 },
    false,
  );
  await run1.call("cart-get", "POST", "/api/tools/shop/cart-get", { session_token: s1.token }, false);
  await run1.call("order-create", "POST", "/api/tools/shop/order", { session_token: s1.token, confirm: true }, false);
  await run1.call("pay", "POST", `/api/session/${s1.sessionId}/shop/pay`, {});
  await run1.call("pay-duplicate", "POST", `/api/session/${s1.sessionId}/shop/pay`, {});
  run1.record("stock-after-payment", await stockRow(db, s1.sessionId, "luna-stuhl"));
  const events1 = await fetchEvents(db, s1.sessionId);
  const toolCalls1 = await fetchToolCalls(db, s1.sessionId);
  await endDrySession(db, s1.sessionId);

  // Sitzung 2: Abbruchpfad — Auftrag anlegen, dann stornieren, Reservierung wird freigegeben.
  const s2 = await createDrySession(db, config);
  const run2 = new SessionRunner(app, s2.sessionId, s2.token);
  await run2.call("select-customer", "POST", `/api/session/${s2.sessionId}/shop/customer`, { customerId: "erika-beispiel" });
  await run2.call("cart-add", "POST", "/api/tools/shop/cart", { session_token: s2.token, action: "add", sku: "bosco-hocker", quantity: 1 }, false);
  await run2.call("order-create", "POST", "/api/tools/shop/order", { session_token: s2.token, confirm: true }, false);
  await run2.call("order-cancel", "POST", `/api/session/${s2.sessionId}/shop/order/cancel`, {});
  run2.record("stock-after-cancel", await stockRow(db, s2.sessionId, "bosco-hocker"));
  const events2 = await fetchEvents(db, s2.sessionId);
  const toolCalls2 = await fetchToolCalls(db, s2.sessionId);
  await endDrySession(db, s2.sessionId);

  // Sitzung 3: Idempotenzbeleg — zweiter interner Reservierungsaufruf mit
  // gleicher operation_id reserviert nicht doppelt (Konzept §18).
  const s3 = await createDrySession(db, config);
  const run3 = new SessionRunner(app, s3.sessionId, s3.token);
  const idemOperationId = `selftest-reserve-idem-${s3.sessionId}`;
  async function callInternal(step: string, url: string, body: Record<string, unknown>) {
    const payload = JSON.stringify(body);
    const response = await app.inject({
      method: "POST",
      url,
      payload,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(payload, config.N8N_WEBHOOK_SECRET ?? "") },
    });
    run3.steps.push({ step, statusCode: response.statusCode, body: response.json() });
  }
  await callInternal("reserve-first", "/api/internal/shop/reserve", { operationId: idemOperationId, sessionId: s3.sessionId, sku: "nova-stuhl", action: "add", quantity: 2 });
  await callInternal("reserve-duplicate", "/api/internal/shop/reserve", { operationId: idemOperationId, sessionId: s3.sessionId, sku: "nova-stuhl", action: "add", quantity: 2 });
  run3.record("stock-after-duplicate", await stockRow(db, s3.sessionId, "nova-stuhl"));
  const events3 = await fetchEvents(db, s3.sessionId);
  const toolCalls3 = await fetchToolCalls(db, s3.sessionId);
  await endDrySession(db, s3.sessionId);

  // Sitzung 4 (Auftrag E8-12 §9): Nachbestand/Benachrichtigung (B-02) und Reklamation als Gast
  // ohne gewählte Kundenrolle (B-01) - bewusst OHNE select-customer-Schritt.
  const s4 = await createDrySession(db, config);
  const run4 = new SessionRunner(app, s4.sessionId, s4.token);

  // restock-info: shop_check_stock liefert für einen Artikel mit bekanntem Nachbestandstermin
  // (vio-tischleuchte, siehe lib/shop.ts SHOP_RESTOCK_PLAN) restockExpectedAt/restockQty, bei
  // einer die Verfügbarkeit übersteigenden Menge zusätzlich einen gebündelten Kurzantwort-Satz.
  await run4.call("restock-info", "POST", "/api/tools/shop/check-stock", { session_token: s4.token, query: "Vio Tischleuchte", quantity: 100 }, false);

  // restock-notify (+ Idempotenz): derselbe idempotency_key liefert beim zweiten Aufruf dieselbe
  // notificationRef zurück, ohne einen zweiten Datensatz anzulegen.
  const restockIdemKey = `selftest-restock-${s4.sessionId}`;
  await run4.call(
    "restock-notify",
    "POST",
    "/api/tools/shop/shop_notify_restock",
    { session_token: s4.token, sku: "vio-tischleuchte", quantity: 40, channel: "email", idempotency_key: restockIdemKey },
    false,
  );
  await run4.call(
    "restock-notify-duplicate",
    "POST",
    "/api/tools/shop/shop_notify_restock",
    { session_token: s4.token, sku: "vio-tischleuchte", quantity: 40, channel: "email", idempotency_key: restockIdemKey },
    false,
  );

  // complaint-guest: Reklamation ohne gewählte Kundenrolle - priority/status nach der
  // Prioritätsregel (customerMood:"sehr_veraergert" -> high/escalated), callbackPromise gesetzt.
  await run4.call(
    "complaint-guest",
    "POST",
    "/api/tools/shop/shop_open_complaint",
    { session_token: s4.token, category: "defekt", description: "Der Nova-Stuhl ist binnen einer Woche gebrochen.", customer_wish: "ersatz", customer_mood: "sehr_veraergert" },
    false,
  );

  // complaint-foreign-order: eine fremde/unbekannte order_ref wird mit 404 abgewiesen (kein Datenleck).
  await run4.call(
    "complaint-foreign-order",
    "POST",
    "/api/tools/shop/shop_open_complaint",
    { session_token: s4.token, category: "sonstiges", description: "Fremde Bestellnummer.", customer_wish: "offen", customer_mood: "ruhig", order_ref: "DEMO-UNBEKANNT9" },
    false,
  );

  const events4 = await fetchEvents(db, s4.sessionId);
  const toolCalls4 = await fetchToolCalls(db, s4.sessionId);
  await endDrySession(db, s4.sessionId);

  return {
    scenario: "shop-full",
    session1: { sessionId: s1.sessionId, sessionToken: s1.token, steps: run1.steps, events: events1, toolCalls: toolCalls1 } satisfies SessionLog,
    session2: { sessionId: s2.sessionId, sessionToken: s2.token, steps: run2.steps, events: events2, toolCalls: toolCalls2 } satisfies SessionLog,
    session3: { sessionId: s3.sessionId, sessionToken: s3.token, steps: run3.steps, events: events3, toolCalls: toolCalls3 } satisfies SessionLog,
    session4: { sessionId: s4.sessionId, sessionToken: s4.token, steps: run4.steps, events: events4, toolCalls: toolCalls4 } satisfies SessionLog,
  };
}
