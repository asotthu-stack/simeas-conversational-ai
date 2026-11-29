import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessionEvents, sessions, toolCalls } from "../src/db/schema.js";
import { and, eq } from "drizzle-orm";
import { buildServer } from "../src/server.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { resetRuntimeSettings, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Service-Werkzeugrouten-Tests (Auftrag E8-03 §3) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-service-tests";

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET });
}

/** Fängt genau einen `simeas/support/<key>`-Webhookaufruf ab und antwortet mit dem gegebenen Körper (Muster: test/tools.test.ts). */
function stubServiceWebhook(key: string, body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes(`/webhook/simeas/support/${key}`)) {
        return new Response(JSON.stringify(body), { status });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

function stubServiceWebhookUnreachable(key: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes(`/webhook/simeas/support/${key}`)) {
        throw new Error("network unreachable (simuliert)");
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

type TestDb = ReturnType<typeof createDbClient>["db"];

async function insertSession(db: TestDb, scenario = "support"): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario,
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/tools/support/* (Auftrag E8-03 §3, generischer Rahmen Auftrag E8-01 §6)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("service_get_context forwards the n8n result unchanged with HTTP 200", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("context", { found: false, error: "no_role_selected", message: "Bitte zuerst eine Kundenrolle wählen." });

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "no_role_selected", message: "Bitte zuerst eine Kundenrolle wählen." });

    await app.close();
    await close();
  });

  it("service_find_slots answers HTTP 404 for an unknown orderRef (Briefing §1.8: keine Datenfreigabe)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    // Auftrag E8-04 §1 (Fund beim Live-Beleg): der reale n8n-Workflow spiegelt den 404 der
    // internen Route direkt am Webhook - der Stub muss das nachbilden, sonst prüft dieser Test
    // `callScenarioWebhook` nie gegen den tatsächlichen, nicht-2xx-Antwortpfad.
    stubServiceWebhook("find-slots", { found: false, error: "unknown_order", message: "Unbekannte Auftrags-ID." }, 404);

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_find_slots", payload: { session_token: session.token, orderRef: "SV-O-FOREIGN" } });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("service_find_slots answers HTTP 200 for a normal (no-error) result", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("find-slots", { found: true, slots: [], priceEur: 89, durationMinutes: 90, message: "Keine freien Termine im gesuchten Zeitraum" });

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_find_slots", payload: { session_token: session.token, serviceKind: "office" } });
    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });

  it("service_commit_appointment answers HTTP 404 for an unknown caseId", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("commit-appointment", { ok: false, error: "unknown_case", message: "Unbekannter Vorgang." }, 404);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/support/service_commit_appointment",
      payload: { session_token: session.token, action: "create", slotId: "team-a:1:540", caseId: "SV-F-FOREIGN", summary: "Kostenlose Nachbesserung" },
    });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("service_open_case answers HTTP 404 for an unknown orderRef", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("open-case", { ok: false, error: "unknown_order", message: "Unbekannte Auftrags-ID." }, 404);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/support/service_open_case",
      payload: { session_token: session.token, kind: "complaint", orderRef: "SV-O-FOREIGN", description: "…", consent: true },
    });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("service_open_case answers HTTP 200 with eligible:false for a business rejection (not a technical error)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("open-case", { ok: true, eligible: false, reason: "window_expired", caseId: "SV-F123456", message: "Die Nachbesserungsfrist ist abgelaufen." });

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/support/service_open_case",
      payload: { session_token: session.token, kind: "complaint", orderRef: "SV-O101", description: "Zu spät gemeldet.", consent: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ eligible: false, reason: "window_expired" });

    await app.close();
    await close();
  });

  it("falls back to the configured unavailableResponse when n8n answers with a genuine technical error (500), unlike the intentional 404 above", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhook("find-slots", { message: "internal error" }, 500);

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_find_slots", payload: { session_token: session.token, serviceKind: "office" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "tool_unavailable", message: "Termine derzeit nicht abrufbar." });

    await app.close();
    await close();
  });

  it("falls back to the configured unavailableResponse with HTTP 200 and records a failed WorkflowEvent when n8n is unreachable", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubServiceWebhookUnreachable("find-slots");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_find_slots", payload: { session_token: session.token, serviceKind: "office" } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "tool_unavailable", message: "Termine derzeit nicht abrufbar." });

    const calls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, session.id));
    expect(calls[0].status).toBe("failed");
    const events = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, session.id));
    expect(events.some((e) => e.status === "failed" && e.stepId === "service_slots_read")).toBe(true);

    await app.close();
    await close();
  });

  it("rejects a session of a different scenario with 403 scenario_mismatch", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db, "shop");

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(403);

    await app.close();
    await close();
  });

  it("service_search_knowledge runs directly in the handler and records a succeeded WorkflowEvent (Briefing §4.2)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { support: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "POST", url: "/api/tools/support/service_search_knowledge", payload: { session_token: session.token, query: "Umbuchung" } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { found: boolean; results: Array<{ documentId: string }> };
    expect(body.found).toBe(true);
    expect(body.results.some((r) => r.documentId === "SV-03")).toBe(true);

    const events = await db.select().from(sessionEvents).where(and(eq(sessionEvents.sessionId, session.id), eq(sessionEvents.stepId, "service_knowledge_search")));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("succeeded");

    await app.close();
    await close();
  });
});
