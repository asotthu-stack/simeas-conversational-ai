import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { elevenlabsCallReports, sessionReconnectHistory, sessions, ticketEvents, tickets } from "../src/db/schema.js";
import { signElevenLabsWebhook } from "../src/lib/hmac.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - ElevenLabs-Webhook-Tests (Auftrag E6-03) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ELEVENLABS_WEBHOOK_SECRET: `wh-secret-${randomUUID()}`, ...overrides });
}

// Auftrag E8-14 §3: Standard-Transkript mit einer Agentenäußerung - die bestehenden Tests prüfen
// normale Abrechnung, nicht den neuen "ohne Agentenausgabe"-Fall (siehe eigene Tests unten, die
// bewusst `transcript: []` übergeben).
const DEFAULT_TRANSCRIPT = [
  { role: "agent", message: "Guten Tag, wie kann ich helfen?" },
  { role: "user", message: "Ich habe eine Frage." },
];

function transcriptionPayload(
  conversationId: string,
  callDurationSecs: number,
  extra: Partial<{ status: string; cost: number; terminationReason: string; agentId: string; transcript: unknown[] }> = {},
): string {
  return JSON.stringify({
    type: "post_call_transcription",
    event_timestamp: Math.floor(Date.now() / 1000),
    data: {
      conversation_id: conversationId,
      agent_id: extra.agentId ?? "agent_test",
      status: extra.status ?? "done",
      metadata: { call_duration_secs: callDurationSecs, cost: extra.cost ?? 10, termination_reason: extra.terminationReason ?? "" },
      transcript: extra.transcript ?? DEFAULT_TRANSCRIPT,
    },
  });
}

function audioPayload(conversationId: string): string {
  return JSON.stringify({ type: "post_call_audio", event_timestamp: Math.floor(Date.now() / 1000), data: { conversation_id: conversationId, agent_id: "agent_test", full_audio: "AAAA" } });
}

async function postWebhook(app: Awaited<ReturnType<typeof buildServer>>, payload: string, secret: string, timestampSeconds?: number) {
  return app.inject({
    method: "POST",
    url: "/api/webhooks/elevenlabs",
    payload,
    headers: { "content-type": "application/json", "elevenlabs-signature": signElevenLabsWebhook(payload, secret, timestampSeconds) },
  });
}

async function insertTicket(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof tickets.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(tickets)
    .values({
      emailNormalized: `webhook-${randomUUID()}@example.org`,
      emailDisplay: `webhook-${randomUUID()}@example.org`,
      codeHash: `dummy-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      budgetSeconds: 900,
      state: "active",
      ...overrides,
    })
    .returning({ id: tickets.id });
  return row.id;
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> & { conversationId: string }): Promise<string> {
  const { conversationId, ...rest } = overrides;
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      elevenlabsConversationId: conversationId,
      budgetSeconds: 900,
      ...rest,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("POST /api/webhooks/elevenlabs (Auftrag E6-03)", () => {
  // Auftrag E12-04b §3: jede unbekannte conversation_id löst seit diesem Auftrag einen echten
  // fetch()-Aufruf an die Loopback-Gegenstelle (3100/3110) aus - in Tests immer stubben, sonst
  // würde ein Testlauf auf diesem Host tatsächlich den LAUFENDEN Prod-Dienst auf Port 3100
  // erreichen (CLAUDE.md Regel 1: andere Umgebungen nie unbeabsichtigt anfassen).
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("responds 503 not_configured when ELEVENLABS_WEBHOOK_SECRET is missing", async () => {
    const app = await buildServer(config({ ELEVENLABS_WEBHOOK_SECRET: undefined }));
    const response = await postWebhook(app, transcriptionPayload("conv_x", 60), "irrelevant-secret");
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("not_configured");
    await app.close();
  });

  it("rejects a signature computed with the wrong secret with 401, without leaking details", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await postWebhook(app, transcriptionPayload("conv_x", 60), "the-wrong-secret");
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: { code: "unauthorized", message: expect.any(String) } });
    await app.close();
  });

  it("rejects a tampered body (signature no longer matches) with 401", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const signedPayload = transcriptionPayload("conv_x", 60);
    const signature = signElevenLabsWebhook(signedPayload, cfg.ELEVENLABS_WEBHOOK_SECRET!);
    const response = await app.inject({
      method: "POST",
      url: "/api/webhooks/elevenlabs",
      payload: transcriptionPayload("conv_x", 999),
      headers: { "content-type": "application/json", "elevenlabs-signature": signature },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("rejects a timestamp older than 30 minutes with 401, even with a correct HMAC", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const payload = transcriptionPayload("conv_x", 60);
    const staleTimestamp = Math.floor(Date.now() / 1000) - 31 * 60;
    const response = await postWebhook(app, payload, cfg.ELEVENLABS_WEBHOOK_SECRET!, staleTimestamp);
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("discards post_call_audio events with 200 and stores nothing (Konzept: keine Audioaufzeichnung)", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_audio_${randomUUID()}`;

    const response = await postWebhook(app, audioPayload(conversationId), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: false });

    const stored = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId));
    expect(stored).toHaveLength(0);

    await close();
    await app.close();
  });

  it("ends an orphaned still-active session with the reported (not the estimated) duration and bills the ticket", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_orphan_${randomUUID()}`;
    const ticketId = await insertTicket(db);
    const sessionId = await insertSession(db, {
      conversationId,
      ticketId,
      startedAt: new Date(Date.now() - 5_000),
      reservedUntil: new Date(Date.now() + 900_000),
    });

    const response = await postWebhook(app, transcriptionPayload(conversationId, 120), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: true, sessionMatched: true, sessionId, sessionEndedNow: true });

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.state).toBe("ended");
    expect(session?.elevenlabsDurationSecs).toBe(120);

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(120);

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId)).limit(1);
    expect(report).toMatchObject({ sessionId, callDurationSecs: 120, costCredits: 10 });
    // Auftrag E7-06 §2: delete_after wird beim Anlegen gesetzt (Gesprächsende + RETENTION_DAYS,
    // hier testConfig-Standard 30 Tage), nicht erst nachträglich durch den Fristenlauf.
    expect(report.deleteAfter).toBeInstanceOf(Date);
    expect(report.deleteAfter.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    expect(report.deleteAfter.getTime()).toBeLessThan(Date.now() + 31 * 24 * 60 * 60 * 1000);

    await close();
    await app.close();
  });

  it("Auftrag E8-14 §3: does NOT bill an orphaned session whose conversation has an empty transcript (no agent output)", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_silent_${randomUUID()}`;
    const ticketId = await insertTicket(db);
    const sessionId = await insertSession(db, {
      conversationId,
      ticketId,
      startedAt: new Date(Date.now() - 31_000),
      reservedUntil: new Date(Date.now() + 900_000),
    });

    // Der PM-Befund (E8-14, conv_demo_empty_transcript): 31s Verbindung, 0 TTS-/ASR-Aktivität.
    const response = await postWebhook(app, transcriptionPayload(conversationId, 31, { transcript: [] }), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: true, sessionMatched: true, sessionId, sessionEndedNow: true, billed: false, deltaSeconds: 0 });

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.state).toBe("ended");
    // Beobachtbarkeit bleibt erhalten - nur das Ticket wird nicht belastet.
    expect(session?.elevenlabsDurationSecs).toBe(31);

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(0);

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId)).limit(1);
    expect(report?.billed).toBe(false);

    const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
    expect(events.some((event) => event.type === "session_not_billed")).toBe(true);

    await close();
    await app.close();
  });

  it("Auftrag E8-14 §3: a transcript with only visitor turns (no agent role) is also treated as no agent output", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_visitor_only_${randomUUID()}`;
    const ticketId = await insertTicket(db);
    await insertSession(db, { conversationId, ticketId, startedAt: new Date(Date.now() - 10_000), reservedUntil: new Date(Date.now() + 900_000) });

    const response = await postWebhook(app, transcriptionPayload(conversationId, 10, { transcript: [{ role: "user", message: "Hallo?" }] }), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ billed: false, deltaSeconds: 0 });

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(0);

    await close();
    await app.close();
  });

  it("is idempotent: a second webhook for the same conversation_id does not double-bill the ticket", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_dup_${randomUUID()}`;
    const ticketId = await insertTicket(db);
    await insertSession(db, { conversationId, ticketId, startedAt: new Date(Date.now() - 5_000), reservedUntil: new Date(Date.now() + 900_000) });

    const payload = transcriptionPayload(conversationId, 120);
    const timestampSeconds = Math.floor(Date.now() / 1000);
    const first = await postWebhook(app, payload, cfg.ELEVENLABS_WEBHOOK_SECRET!, timestampSeconds);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ processed: true });

    const second = await postWebhook(app, payload, cfg.ELEVENLABS_WEBHOOK_SECRET!, timestampSeconds);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ ok: true, processed: false, reason: "duplicate" });

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(120);

    await close();
    await app.close();
  });

  it("tops up ticket.consumedSeconds when the reported duration for an already-ended session is larger than the server estimate", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_topup_${randomUUID()}`;
    const ticketId = await insertTicket(db, { consumedSeconds: 200 });
    const startedAt = new Date(Date.now() - 200_000);
    const endedAt = new Date();
    const sessionId = await insertSession(db, { conversationId, ticketId, state: "ended", startedAt, endedAt, reservedUntil: new Date(startedAt.getTime() + 900_000) });

    // Server schätzte ~200s (startedAt..endedAt); ElevenLabs meldet 250s -> Differenz 50s wird nachgebucht.
    const response = await postWebhook(app, transcriptionPayload(conversationId, 250), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ processed: true, sessionEndedNow: false, deltaSeconds: 50 });

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(250);

    const [session] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(session?.elevenlabsDurationSecs).toBe(250);

    const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
    const reconciled = events.find((event) => event.type === "duration_reconciled");
    expect(reconciled?.detail).toMatchObject({ sessionId, estimatedSeconds: 200, reportedSeconds: 250, deltaSeconds: 50 });

    await close();
    await app.close();
  });

  it("never credits the ticket back when the reported duration is smaller than the server estimate", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_nocredit_${randomUUID()}`;
    const ticketId = await insertTicket(db, { consumedSeconds: 200 });
    const startedAt = new Date(Date.now() - 200_000);
    const endedAt = new Date();
    await insertSession(db, { conversationId, ticketId, state: "ended", startedAt, endedAt, reservedUntil: new Date(startedAt.getTime() + 900_000) });

    // Gemeldete Dauer (150s) liegt unter der serverseitigen Schätzung (~200s) - Konzept §5:
    // nie gutschreiben, consumedSeconds bleibt unverändert.
    const response = await postWebhook(app, transcriptionPayload(conversationId, 150), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ processed: true, deltaSeconds: 0 });

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.consumedSeconds).toBe(200);

    await close();
    await app.close();
  });

  it("responds 200 with sessionMatched:false when no session references the conversation_id, and relays to the sibling instance", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_unmatched_${randomUUID()}`;

    const relayFetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("http://127.0.0.1:3100/api/webhooks/elevenlabs");
      expect(init.headers).toMatchObject({ "x-simeas-relayed": "1" });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", relayFetch);

    const response = await postWebhook(app, transcriptionPayload(conversationId, 60), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: true, sessionMatched: false, relayed: true });
    expect(relayFetch).toHaveBeenCalledTimes(1);

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId)).limit(1);
    expect(report).toBeDefined();
    // Auftrag E7-06 §2: auch ohne Sitzungstreffer (sessionId bleibt null) bekommt die Zeile
    // eine Löschfrist - sonst würde sie nie vom Fristenlauf erfasst (siehe lib/retention.ts
    // expireRetainedData, direkter Zweig für sessionId:null).
    expect(report.sessionId).toBeNull();
    expect(report.deleteAfter).toBeInstanceOf(Date);

    await close();
    await app.close();
  });

  // Auftrag E12-04b §3: Schleifenschutz - eine bereits von der Gegenstelle weitergeleitete
  // Anfrage (`x-simeas-relayed: 1`) wird nie ein zweites Mal weitergeleitet, auch wenn auch
  // diese Instanz die conversation_id nicht kennt.
  it("does not relay an already-relayed request a second time, even when the conversation_id is unknown here too", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_relay_loop_${randomUUID()}`;

    const relayFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", relayFetch);

    const payload = transcriptionPayload(conversationId, 60);
    const response = await app.inject({
      method: "POST",
      url: "/api/webhooks/elevenlabs",
      payload,
      headers: {
        "content-type": "application/json",
        "elevenlabs-signature": signElevenLabsWebhook(payload, cfg.ELEVENLABS_WEBHOOK_SECRET!),
        "x-simeas-relayed": "1",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, processed: true, sessionMatched: false, relayed: false });
    expect(relayFetch).not.toHaveBeenCalled();

    await close();
    await app.close();
  });

  // Auftrag E12-04b §3: "Weiterleitung nur nach erfolgreicher Signaturprüfung in der
  // Empfangsinstanz" - eine ungültige Signatur führt nie zu einem Weiterleitungsversuch.
  it("never relays a request with an invalid signature", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const relayFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", relayFetch);

    const response = await postWebhook(app, transcriptionPayload(`conv_badsig_${randomUUID()}`, 60), "the-wrong-secret");

    expect(response.statusCode).toBe(401);
    expect(relayFetch).not.toHaveBeenCalled();

    await app.close();
  });

  // Auftrag E12-04b §3: eine bekannte conversation_id wird wie bisher lokal verarbeitet - kein
  // Weiterleitungsversuch, kein Netzwerkaufruf.
  it("does not relay when the conversation_id is known locally", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_known_${randomUUID()}`;
    const ticketId = await insertTicket(db);
    await insertSession(db, { conversationId, ticketId, startedAt: new Date(Date.now() - 5_000), reservedUntil: new Date(Date.now() + 900_000) });

    const relayFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", relayFetch);

    const response = await postWebhook(app, transcriptionPayload(conversationId, 60), cfg.ELEVENLABS_WEBHOOK_SECRET!);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ sessionMatched: true });
    expect(relayFetch).not.toHaveBeenCalled();

    await close();
    await app.close();
  });

  it("a webhook for a conversation discarded via reconnect (Auftrag E8-14 §2) never touches the still-live session, regardless of arrival order", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);

    // Die Sitzung läuft inzwischen mit einer NEUEN Konversation weiter (Neuaufbau bereits
    // durchgeführt) - `elevenlabsConversationId` zeigt nicht mehr auf die verworfene Konversation.
    const discardedConversationId = `conv_discarded_${randomUUID()}`;
    const currentConversationId = `conv_current_${randomUUID()}`;
    const sessionId = await insertSession(db, { conversationId: currentConversationId, state: "active" });
    await db.insert(sessionReconnectHistory).values({
      sessionId,
      previousConversationId: discardedConversationId,
      newConversationId: currentConversationId,
      deleteAfter: new Date(Date.now() + 86_400_000),
    });

    // Fall 1: das Webhook der verworfenen Konversation trifft ZUERST ein. `sessions.elevenlabsConversationId`
    // zeigt bereits auf die neue Konversation - diese Instanz "kennt" `discardedConversationId` nicht mehr,
    // leitet also weiter (Auftrag E12-04b §3); hier nur die Schleifenschutz-unabhängige Pfadwahl relevant,
    // `fetch` wird deshalb neutral gestubbt.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const discardedResponse = await postWebhook(app, transcriptionPayload(discardedConversationId, 45), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(discardedResponse.statusCode).toBe(200);
    expect(discardedResponse.json()).toMatchObject({ sessionMatched: false, reconnectedAwayFrom: sessionId });

    const [untouched] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(untouched?.state).toBe("active");
    expect(untouched?.endedAt).toBeNull();
    expect(untouched?.elevenlabsDurationSecs).toBeNull();

    // Fall 2: DANACH trifft das Webhook der aktuellen Konversation ein - bebucht wie gewohnt.
    const currentResponse = await postWebhook(app, transcriptionPayload(currentConversationId, 120), cfg.ELEVENLABS_WEBHOOK_SECRET!);
    expect(currentResponse.statusCode).toBe(200);
    expect(currentResponse.json()).toMatchObject({ sessionMatched: true, sessionId, sessionEndedNow: true });

    const [ended] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(ended?.state).toBe("ended");
    expect(ended?.elevenlabsDurationSecs).toBe(120);

    await close();
    await app.close();
  });
});
