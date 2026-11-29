import { afterEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createDbClient } from "../src/db/client.js";
import { sessionEvents, sessions, toolCalls } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { resetRuntimeSettings, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Technik-Werkzeugrouten-Tests (Auftrag E8-05 §3) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-techsupport-tests";

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET });
}

/** Fängt genau einen `simeas/techsupport/<key>`-Webhookaufruf ab (Muster: test/service-tools.test.ts). */
function stubTechWebhook(key: string, body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes(`/webhook/simeas/techsupport/${key}`)) {
        return new Response(JSON.stringify(body), { status });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

function stubTechWebhookUnreachable(key: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes(`/webhook/simeas/techsupport/${key}`)) {
        throw new Error("network unreachable (simuliert)");
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

type TestDb = ReturnType<typeof createDbClient>["db"];

async function insertSession(db: TestDb, scenario = "techsupport"): Promise<{ id: string; token: string }> {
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
      t0Date: "2026-01-05",
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/tools/techsupport/* (Auftrag E8-05 §3, generischer Rahmen Auftrag E8-01 §6)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tech_get_context forwards the n8n result unchanged with HTTP 200", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("context", { found: false, error: "no_role_selected", message: "Bitte zuerst eine Kundenrolle wählen." });

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "no_role_selected", message: "Bitte zuerst eine Kundenrolle wählen." });

    await app.close();
    await close();
  });

  it("tech_run_diagnostics answers HTTP 404 for an unknown device id (Briefing §2.6: keine Datenfreigabe)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("diagnostics", { found: false, error: "unknown_device", message: "Unbekannte Geräte-ID." }, 404);

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_run_diagnostics", payload: { session_token: session.token, deviceId: "N1-FOREIGN", testType: "status" } });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("tech_run_diagnostics answers HTTP 200 for a normal diagnostic result", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("diagnostics", {
      found: true,
      diagnosticId: "TS-D123456",
      deviceId: "N1-5012",
      testType: "speed",
      code: "SIM-W01",
      values: { mbit_s: 18 },
      simulated: true,
      createdAt: new Date().toISOString(),
      message: "Prüfung ausgeführt: SIM-W01 festgestellt.",
    });

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_run_diagnostics", payload: { session_token: session.token, deviceId: "N1-5012", testType: "speed" } });
    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });

  it("tech_restart_node answers HTTP 404 for an unknown device id", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("restart", { ok: false, error: "unknown_device", message: "Unbekannte Geräte-ID." }, 404);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_restart_node",
      payload: { session_token: session.token, deviceId: "H1-FOREIGN", confirmed: true, expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("tech_restart_node answers HTTP 200 with not_confirmed for a business rejection (not a technical error)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("restart", { ok: false, error: "not_confirmed", message: "Ohne Bestätigung wird kein Neustart ausgeführt." });

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_restart_node",
      payload: { session_token: session.token, deviceId: "N1-5022", confirmed: false, expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, error: "not_confirmed" });

    await app.close();
    await close();
  });

  it("tech_create_ticket answers HTTP 400 for an unknown diagnostic id (Auftrag E8-05 §3, echte Eingabeablehnung statt Datenfreigabe)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    // Auftrag E8-05 §3: anders als unknown_order/unknown_case (echter 404 am Webhook, Auftrag
    // E8-04-Muster) antwortet der n8n-Workflow hier immer 200 - `resolveStatus` in
    // `routes/techsupport-tools.ts` bestimmt den öffentlichen 400 erst für die Werkzeugantwort.
    stubTechWebhook("ticket", { ok: false, error: "unknown_diagnostic", message: "Mindestens eine Diagnose-ID ist unbekannt." });

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_create_ticket",
      payload: { session_token: session.token, summary: "x", diagnosticIds: ["TS-D-FAKE"], contactPreference: "phone", consent: true },
    });
    expect(response.statusCode).toBe(400);

    await app.close();
    await close();
  });

  it("tech_book_callback answers HTTP 404 for an unknown ticket id", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("callback", { ok: false, error: "unknown_ticket", message: "Rückruf konnte nicht gebucht werden." }, 404);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_book_callback",
      payload: { session_token: session.token, ticketId: "TS-T-FAKE", expectedVersion: 1, slotId: "support-agent:2:540" },
    });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("falls back to the configured unavailableResponse when n8n answers with a genuine technical error (500)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhook("context", { message: "internal error" }, 500);

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ found: false, error: "tool_unavailable", message: "Gerätekontext derzeit nicht abrufbar." });

    await app.close();
    await close();
  });

  it("falls back to the configured unavailableResponse with HTTP 200 and records a failed WorkflowEvent when n8n is unreachable", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);
    stubTechWebhookUnreachable("restart");

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_restart_node",
      payload: { session_token: session.token, deviceId: "N1-5022", confirmed: true, expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: false, error: "tool_unavailable", message: "Neustart derzeit nicht möglich." });

    const calls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, session.id));
    expect(calls[0].status).toBe("failed");
    const events = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, session.id));
    expect(events.some((e) => e.status === "failed" && e.stepId === "tech_restart_requested")).toBe(true);

    await app.close();
    await close();
  });

  it("rejects a session of a different scenario with 403 scenario_mismatch", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db, "shop");

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_get_context", payload: { session_token: session.token } });
    expect(response.statusCode).toBe(403);

    await app.close();
    await close();
  });

  it("tech_search_knowledge runs directly in the handler and records a succeeded WorkflowEvent (Briefing §4.2)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "POST", url: "/api/tools/techsupport/tech_search_knowledge", payload: { session_token: session.token, query: "SIM-W01" } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { found: boolean; results: Array<{ documentId: string }> };
    expect(body.found).toBe(true);
    expect(body.results.some((r) => r.documentId === "TS-04")).toBe(true);

    const events = await db.select().from(sessionEvents).where(and(eq(sessionEvents.sessionId, session.id), eq(sessionEvents.stepId, "tech_knowledge_search")));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("succeeded");

    await app.close();
    await close();
  });

  it("tech_find_callback_slots runs directly in the handler and records a succeeded WorkflowEvent", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { techsupport: true });
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({
      method: "POST",
      url: "/api/tools/techsupport/tech_find_callback_slots",
      payload: { session_token: session.token, earliestDate: "2026-01-07", latestDate: "2026-01-09" },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { found: boolean };
    expect(body.found).toBe(true);

    const events = await db.select().from(sessionEvents).where(and(eq(sessionEvents.sessionId, session.id), eq(sessionEvents.stepId, "request_check")));
    expect(events.some((e) => e.status === "succeeded")).toBe(true);

    await app.close();
    await close();
  });
});
