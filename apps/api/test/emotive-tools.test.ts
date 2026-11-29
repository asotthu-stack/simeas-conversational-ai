import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoEmotiveAppointments, demoEmotiveCases, toolCalls } from "../src/db/schema.js";
import { signBody } from "../src/lib/hmac.js";
import { buildServer } from "../src/server.js";
import { insertEmotiveSession } from "./emotive-helpers.js";
import { resetRuntimeSettings, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Werkzeug-Tests (Auftrag E15-01 §3) werden übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-emotive-tests";
const TOOLS = ["emotive_get_context", "emotive_find_appointments", "emotive_book_appointment", "emotive_create_case", "emotive_request_handoff"] as const;

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET });
}

/** Fängt genau einen `simeas/emotive/<key>`-Webhookaufruf ab und gibt den gesendeten Körper zurück. */
function stubEmotiveWebhook(key: string, body: unknown, captured: { sent?: Record<string, unknown>; signature?: string; raw?: string } = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (input.toString().includes(`/webhook/simeas/emotive/${key}`)) {
        captured.raw = String(init?.body);
        captured.sent = JSON.parse(captured.raw) as Record<string, unknown>;
        captured.signature = (init?.headers as Record<string, string>)["x-simeas-signature"];
        return new Response(JSON.stringify(body), { status: 200 });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${input.toString()}`);
    }),
  );
}

/** Ruft eine interne Rückrufroute so auf, wie n8n es täte (HMAC über den Rohkörper, loopback). */
async function internal(app: Awaited<ReturnType<typeof buildServer>>, path: string, payload: Record<string, unknown>, secret: string | null = N8N_WEBHOOK_SECRET) {
  const raw = JSON.stringify(payload);
  return app.inject({
    method: "POST",
    url: `/api/internal/emotive/${path}`,
    payload: raw,
    headers: { "content-type": "application/json", ...(secret ? { "x-simeas-signature": signBody(raw, secret) } : {}) },
  });
}

describe.skipIf(!realDatabaseUrl)("POST /api/tools/emotive/* (Auftrag E15-01 §3)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(TOOLS)("%s: ohne/mit ungültigem Sitzungstoken -> 401", async (tool) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(config());
    const none = await app.inject({ method: "POST", url: `/api/tools/emotive/${tool}`, payload: {} });
    expect(none.statusCode).toBe(401);
    const invalid = await app.inject({ method: "POST", url: `/api/tools/emotive/${tool}`, payload: { session_token: "x".repeat(40), offer_id: "o", slot_id: "s", expected_version: 1, kind: "other", summary: "s" } });
    expect(invalid.statusCode).toBe(401);
    await app.close();
    await close();
  });

  it("Sitzung eines anderen Szenarios -> 403 scenario_mismatch", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { emotive: true });
    const app = await buildServer(config());
    const hotel = await insertEmotiveSession(db, null, { scenario: "hotel" });
    const response = await app.inject({ method: "POST", url: "/api/tools/emotive/emotive_get_context", payload: { session_token: hotel.token } });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("scenario_mismatch");
    await app.close();
    await close();
  });

  it("echte (nicht-dry) Sitzung bei SCENARIOS_ENABLED.emotive=false -> 503 scenario_disabled; Dry-Sitzung läuft", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    const app = await buildServer(config());
    const live = await insertEmotiveSession(db, null, { mode: "live" });
    const blocked = await app.inject({ method: "POST", url: "/api/tools/emotive/emotive_get_context", payload: { session_token: live.token } });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe("scenario_disabled");

    const dry = await insertEmotiveSession(db, null);
    stubEmotiveWebhook("context", { found: false, error: "no_role_selected", message: "m" });
    const ok = await app.inject({ method: "POST", url: "/api/tools/emotive/emotive_get_context", payload: { session_token: dry.token } });
    expect(ok.statusCode).toBe(200);
    await app.close();
    await close();
  });

  it("HMAC-Kanon: Feldreihenfolge und Signatur je Werkzeug exakt wie dokumentiert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { emotive: true });
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db);

    async function call(tool: string, key: string, payload: Record<string, unknown>) {
      const captured: { raw?: string; signature?: string } = {};
      stubEmotiveWebhook(key, { ok: false, error: "x", message: "m" }, captured);
      // Antwortschema ist je Werkzeug eine Union - hier zählt nur der gesendete Körper; ein
      // nicht passendes Ergebnis führt zur dokumentierten Fallback-Antwort (HTTP 200).
      const response = await app.inject({ method: "POST", url: `/api/tools/emotive/${tool}`, payload: { session_token: session.token, ...payload } });
      expect(response.statusCode).toBe(200);
      return captured;
    }
    const keysOf = (raw: string | undefined) => {
      const { env, ...rest } = JSON.parse(raw ?? "{}") as Record<string, unknown>;
      expect(env).toBe("test");
      return Object.keys(rest);
    };

    expect(keysOf((await call("emotive_get_context", "context", {})).raw)).toEqual(["sessionId", "toolCallId"]);
    expect(keysOf((await call("emotive_find_appointments", "find-appointments", { from_date: "2026-11-02", time_of_day: "morning" })).raw)).toEqual(["sessionId", "toolCallId", "fromDate", "timeOfDay"]);
    expect(keysOf((await call("emotive_find_appointments", "find-appointments", {})).raw)).toEqual(["sessionId", "toolCallId"]);
    expect(keysOf((await call("emotive_book_appointment", "book-appointment", { offer_id: "EMO-O-1", slot_id: "EMS-001", expected_version: 1 })).raw)).toEqual([
      "sessionId",
      "toolCallId",
      "offerId",
      "slotId",
      "expectedVersion",
    ]);
    expect(keysOf((await call("emotive_create_case", "create-case", { kind: "callback", summary: "s", idempotency_key: "k" })).raw)).toEqual(["sessionId", "toolCallId", "kind", "summary", "idempotencyKey"]);
    expect(keysOf((await call("emotive_request_handoff", "request-handoff", { note: "n" })).raw)).toEqual(["sessionId", "toolCallId", "note"]);

    // Signatur: über den Körper OHNE `env` (wie bei allen Szenarien, siehe lib/n8n.ts)
    const captured = await call("emotive_get_context", "context", {});
    const { env: _env, ...signedBody } = JSON.parse(captured.raw ?? "{}") as Record<string, unknown>;
    expect(captured.signature).toBe(signBody(JSON.stringify(signedBody), N8N_WEBHOOK_SECRET));

    await app.close();
    await close();
  });

  it("ein technischer Fehler im Webhook liefert die Fallback-Antwort und protokolliert den Schritt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(db);
    await setScenariosEnabled(db, { emotive: true });
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    const response = await app.inject({ method: "POST", url: "/api/tools/emotive/emotive_book_appointment", payload: { session_token: session.token, offer_id: "o", slot_id: "s", expected_version: 1 } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, error: "tool_unavailable" });
    const calls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, session.id));
    expect(calls.some((c) => c.tool === "emotive_emotive_book_appointment" && c.status === "failed")).toBe(true);
    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("/api/internal/emotive/* (Auftrag E15-01 §3, Rückrufe von n8n)", () => {
  it("lehnt ohne gültige HMAC-Signatur mit 401 ab", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db);
    for (const path of ["context", "find-appointments", "book-appointment", "create-case", "request-handoff"]) {
      const none = await internal(app, path, { sessionId: session.id, operationId: "o" }, null);
      expect(none.statusCode, path).toBe(401);
      const wrong = await internal(app, path, { sessionId: session.id, operationId: "o" }, "falsches-geheimnis");
      expect(wrong.statusCode, path).toBe(401);
    }
    await app.close();
    await close();
  });

  it("kompletter Ablauf: Kontext -> Suche -> Buchung -> Vorgang -> Übergabe, jeder Fehlercode erreichbar", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db, "EM-R02");

    const ctx = (await internal(app, "context", { sessionId: session.id })).json();
    expect(ctx).toMatchObject({ found: true, patient: { version: 1 }, bookedAppointment: null, rolePlayHint: "Die Anruferin ist verärgert und ungeduldig." });

    const find = (await internal(app, "find-appointments", { sessionId: session.id, timeOfDay: "any" })).json();
    expect(find.found).toBe(true);
    expect(find.slots).toHaveLength(3);
    expect(typeof find.message).toBe("string");

    // slot_taken (seedgemäß vergebener Slot) und stale_version
    const takenSlot = "EMS-002";
    expect((await internal(app, "book-appointment", { operationId: `${session.id}-t1`, sessionId: session.id, offerId: find.offerId, slotId: takenSlot, expectedVersion: 1 })).json()).toMatchObject({ ok: false, error: "slot_taken" });
    expect((await internal(app, "book-appointment", { operationId: `${session.id}-t2`, sessionId: session.id, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: 9 })).json()).toMatchObject({
      ok: false,
      error: "stale_version",
    });
    const booked = (await internal(app, "book-appointment", { operationId: `${session.id}-t3`, sessionId: session.id, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: 1 })).json();
    expect(booked).toMatchObject({ ok: true, version: 2, alreadyBooked: false });
    expect((await internal(app, "book-appointment", { operationId: `${session.id}-t4`, sessionId: session.id, offerId: find.offerId, slotId: find.slots[1].slotId, expectedVersion: 2 })).json()).toMatchObject({
      ok: false,
      error: "already_booked",
    });

    expect((await internal(app, "create-case", { operationId: `${session.id}-c1`, sessionId: session.id, kind: "unbekannt", summary: "s" })).json()).toMatchObject({ ok: false, error: "invalid_kind" });
    expect((await internal(app, "create-case", { operationId: `${session.id}-c2`, sessionId: session.id, kind: "callback", summary: "q".repeat(201) })).json()).toMatchObject({ ok: false, error: "summary_too_long" });
    const created = (await internal(app, "create-case", { operationId: `${session.id}-c3`, sessionId: session.id, kind: "callback", summary: "Rückruf am Vormittag" })).json();
    expect(created).toMatchObject({ ok: true, kind: "callback" });
    expect(created.caseNo).toMatch(/^EMO-\d{4}$/);
    expect(created.nextSteps).toContain("09:00");

    const handoff = (await internal(app, "request-handoff", { operationId: `${session.id}-h1`, sessionId: session.id })).json();
    expect(handoff).toMatchObject({ ok: true, state: "noted" });
    expect(handoff.message).toMatch(/niemand verbunden/i);

    const after = (await internal(app, "context", { sessionId: session.id })).json();
    expect(after.bookedAppointment.appointmentId).toBe(booked.appointment.appointmentId);
    expect(after.openCases).toHaveLength(1);
    expect(after.handoff).toEqual({ state: "noted", note: null });

    // not_found
    expect((await internal(app, "book-appointment", { operationId: `${session.id}-n1`, sessionId: session.id, offerId: "EMO-O-NOPE", slotId: "EMS-001", expectedVersion: 2 })).json()).toMatchObject({ ok: false, error: "not_found" });

    await app.close();
    await close();
  });

  it("offer_expired: ein abgelaufenes Angebot wird abgelehnt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db);
    const find = (await internal(app, "find-appointments", { sessionId: session.id })).json();
    const { demoEmotiveOffers } = await import("../src/db/schema.js");
    await db.update(demoEmotiveOffers).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(demoEmotiveOffers.sessionId, session.id));
    const response = (await internal(app, "book-appointment", { operationId: `${session.id}-e1`, sessionId: session.id, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: 1 })).json();
    expect(response).toMatchObject({ ok: false, error: "offer_expired" });
    await app.close();
    await close();
  });

  it("Sitzungstrennung: Sitzung A sieht nie Daten von Sitzung B", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const a = await insertEmotiveSession(db);
    const b = await insertEmotiveSession(db);
    const find = (await internal(app, "find-appointments", { sessionId: a.id })).json();
    await internal(app, "book-appointment", { operationId: `${a.id}-s1`, sessionId: a.id, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: 1 });
    await internal(app, "create-case", { operationId: `${a.id}-s2`, sessionId: a.id, kind: "other", summary: "nur A" });

    const ctxB = (await internal(app, "context", { sessionId: b.id })).json();
    expect(ctxB.bookedAppointment).toBeNull();
    expect(ctxB.openCases).toEqual([]);
    expect(ctxB.patient.version).toBe(1);
    expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, b.id))).toHaveLength(0);
    expect((await db.select().from(demoEmotiveAppointments).where(eq(demoEmotiveAppointments.sessionId, b.id))).filter((r) => r.state === "booked")).toHaveLength(0);
    // Angebot von A lässt sich in B nicht einlösen
    expect((await internal(app, "book-appointment", { operationId: `${b.id}-s3`, sessionId: b.id, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: 1 })).json()).toMatchObject({
      ok: false,
      error: "not_found",
    });
    await app.close();
    await close();
  });

  it("rolePlayHint wird bei hideHintFromAgent (Rollenwahl-Route) nicht ausgeliefert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db, null);

    const select = await app.inject({ method: "POST", url: `/api/session/${session.id}/role`, headers: { authorization: `Bearer ${session.token}` }, payload: { roleId: "EM-R01", hideHintFromAgent: true } });
    expect(select.statusCode).toBe(200);
    const ctx = (await internal(app, "context", { sessionId: session.id })).json();
    expect(ctx.found).toBe(true);
    expect("rolePlayHint" in ctx).toBe(false);

    // dieselbe Karte ohne Flag liefert den Hinweis
    const visible = await insertEmotiveSession(db, null);
    const selectVisible = await app.inject({ method: "POST", url: `/api/session/${visible.id}/role`, headers: { authorization: `Bearer ${visible.token}` }, payload: { roleId: "EM-R01" } });
    expect(selectVisible.statusCode).toBe(200);
    expect((await internal(app, "context", { sessionId: visible.id })).json().rolePlayHint).toBe("Die Anruferin ist aufgebracht und macht sich Vorwürfe.");

    await app.close();
    await close();
  });
});
