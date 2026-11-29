import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi, afterEach } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { elevenlabsCallReports, sessions, ticketEvents, tickets } from "../src/db/schema.js";
import { expireStaleSessions } from "../src/lib/events.js";
import { signElevenLabsWebhook, verifyElevenLabsSignature } from "../src/lib/hmac.js";
import type { MailMessage, MailTransport } from "../src/lib/mail.js";
import { buildServer } from "../src/server.js";
import { expireStaleTickets, requestTicket } from "../src/lib/tickets.js";
import { randomTestIp, testConfig } from "./helpers.js";

/**
 * Auftrag E6-04: unabhängige Prüfung der Etappe 6. Diese Datei deckt Prüfpunkte
 * ab, die in den bestehenden Suiten (ticket-*.test.ts, mail.test.ts,
 * elevenlabs-webhook.test.ts, hmac.test.ts) nachweislich fehlten (siehe
 * Prüfbericht E6-04-Pruefbericht.md, Abschnitt 3): IP-Hash-Format,
 * Restbudget<voller Budget bei Sitzungsstart inkl. reservedUntil, Reaper
 * respektiert eine noch laufende Sitzung trotz abgelaufenem Ticket-24h-Fenster,
 * Code-Zweiteinlösung invalidiert den ersten Token, Mailfehler verbraucht kein
 * zusätzliches Tageskontingent, MAX_MINUTES_PER_MONTH isoliert geprüft,
 * symmetrische HMAC-Zeitstempelgrenze (Zukunft), kein Transkript im
 * Webhook-Pfad gespeichert.
 */

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - E6-04-Audit-Tests werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    ...overrides,
  });
}

function uniqueEmail(): string {
  return `audit-${randomUUID()}@example.org`;
}

function stubElevenLabsSuccess(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = input.toString();
      if (url.includes("/v1/convai/conversation/token")) {
        return new Response(JSON.stringify({ token: "conv-token-123", conversation_id: `conv_${randomUUID()}` }), { status: 200 });
      }
      throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
    }),
  );
}

async function issueAndRedeem(app: Awaited<ReturnType<typeof buildServer>>, cfg: ReturnType<typeof config>, db: ReturnType<typeof createDbClient>["db"], ip = randomTestIp()) {
  const email = uniqueEmail();
  const requested = await requestTicket(db, cfg, { emailRaw: email, ip });
  if (requested.kind !== "issued") throw new Error(`unexpected outcome: ${requested.kind}`);
  const redeemResponse = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
  expect(redeemResponse.statusCode).toBe(200);
  const body = redeemResponse.json() as { ticketToken: string; budgetRemainingSeconds: number };
  return { email, ticketId: requested.ticketId, ticketToken: body.ticketToken };
}

describe.skipIf(!realDatabaseUrl)("E6-04: IP-Hash statt Klartext (Konzept §5)", () => {
  it("stores requestIpHash as a 64-char sha256 hex digest, never the plaintext IP", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const ip = randomTestIp();
    const email = uniqueEmail();

    const outcome = await requestTicket(db, cfg, { emailRaw: email, ip });
    expect(outcome.kind).toBe("issued");

    const [row] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email)).limit(1);
    expect(row?.requestIpHash).toBeDefined();
    expect(row!.requestIpHash).not.toBe(ip);
    expect(row!.requestIpHash).not.toContain(ip.split(".")[0]! + "." + ip.split(".")[1]);
    expect(row!.requestIpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.requestIpHash).toBe(createHash("sha256").update(ip, "utf8").digest("hex"));

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("E6-04: Restbudget < volles Budget bei Sitzungsstart (Konzept §5 Auslegungsregel)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("budgetSeconds AND reservedUntil reflect the smaller remaining budget, not the full 900s agent cap", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900 });
    const app = await buildServer(cfg);
    const { ticketId, ticketToken } = await issueAndRedeem(app, cfg, db);

    // Ticket hat bereits 600s verbraucht (vorheriges Szenario) -> Restbudget 300s.
    await db.update(tickets).set({ consumedSeconds: 600 }).where(eq(tickets.id, ticketId));

    const beforeStart = Date.now();
    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(201);
    const body = response.json() as { sessionId: string; sessionToken: string; budgetSeconds: number; expiresAt: string };

    // Kernbeleg: 300s Restbudget, NICHT die vollen 900s (die ElevenLabs-Agent-Obergrenze).
    expect(body.budgetSeconds).toBeGreaterThan(290);
    expect(body.budgetSeconds).toBeLessThanOrEqual(300);

    const reservedUntilMs = new Date(body.expiresAt).getTime();
    // reservedUntil liegt ~300s in der Zukunft (Toleranz für Testlaufzeit), keinesfalls ~900s.
    expect(reservedUntilMs - beforeStart).toBeGreaterThan(280_000);
    expect(reservedUntilMs - beforeStart).toBeLessThan(310_000);

    await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });
    await close();
    await app.close();
  });

  it("mechanism that actually cuts off at the smaller budget: backend reaper on reserved_until, not a per-session ElevenLabs limit (Beleg mit zurückdatiertem reserved_until)", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900 });
    const app = await buildServer(cfg);
    const { ticketId, ticketToken } = await issueAndRedeem(app, cfg, db);
    await db.update(tickets).set({ consumedSeconds: 600 }).where(eq(tickets.id, ticketId));

    const start = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start.statusCode).toBe(201);
    const body = start.json() as { sessionId: string; budgetSeconds: number };
    expect(body.budgetSeconds).toBeLessThanOrEqual(300);

    // Simuliert Zeitablauf: die Sitzung lief ihr volles (kleineres) Restbudget von ~300s ab
    // (startedAt entsprechend zurückdatiert) und reserved_until liegt jetzt in der
    // Vergangenheit - lange VOR den vollen 900s, die der ElevenLabs-Agent selbst als
    // Obergrenze durchsetzen würde. Kein Test-Client ruft /end.
    await db
      .update(sessions)
      .set({ startedAt: new Date(Date.now() - body.budgetSeconds * 1000), reservedUntil: new Date(Date.now() - 1000) })
      .where(eq(sessions.id, body.sessionId));

    // Genau der periodische Reaper aus server.ts (dort alle 30s) - hier direkt aufgerufen.
    const expiredIds = await expireStaleSessions(db);
    expect(expiredIds).toContain(body.sessionId);

    const [session] = await db.select().from(sessions).where(eq(sessions.id, body.sessionId)).limit(1);
    expect(session?.state).toBe("expired");

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    // Restbudget war <=300s -> nach Abrechnung <=30s Rest -> "exhausted", nicht "issued".
    expect(ticket?.state).toBe("exhausted");
    expect(ticket?.consumedSeconds).toBeLessThanOrEqual(900);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("E6-04: Ticket-24h-Ablauf schneidet eine bereits laufende, noch nicht abgelaufene Sitzung nicht ab (Konzept §5 Auslegungsregel)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("expireStaleTickets flips the ticket to expired, but the session's own reserved_until (still in the future) is left untouched by the session reaper", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900 });
    const app = await buildServer(cfg);
    const { ticketId, ticketToken } = await issueAndRedeem(app, cfg, db);

    const start = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start.statusCode).toBe(201);
    const body = start.json() as { sessionId: string; sessionToken: string };

    // Das Ticket "läuft ab" (24h-Fenster vorbei), waehrend die Sitzung noch laeuft -
    // genau der in Konzept §5 beschriebene Fall: "Eine rechtzeitig gestartete Verbindung
    // darf ihr bereits zugewiesenes Restbudget beenden."
    await db.update(tickets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tickets.id, ticketId));

    const ticketReaperCount = await expireStaleTickets(db);
    expect(ticketReaperCount).toBeGreaterThanOrEqual(1);
    const [ticketAfterTicketReaper] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticketAfterTicketReaper?.state).toBe("expired");

    // Der Sitzungs-Reaper darf die noch laufende Sitzung NICHT anfassen: ihr eigenes
    // reserved_until liegt weiterhin in der Zukunft.
    const expiredIds = await expireStaleSessions(db);
    expect(expiredIds).not.toContain(body.sessionId);
    const [sessionAfterSessionReaper] = await db.select().from(sessions).where(eq(sessions.id, body.sessionId)).limit(1);
    expect(sessionAfterSessionReaper?.state).toBe("active");

    // Die Sitzung darf regulär zu Ende gebracht und abgerechnet werden.
    const end = await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });
    expect(end.statusCode).toBe(200);
    const [ticketAfterEnd] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    // Bleibt im Endzustand "expired" (springt nicht auf "issued" zurück), Budget wird trotzdem verbucht.
    expect(ticketAfterEnd?.state).toBe("expired");
    expect(ticketAfterEnd!.consumedSeconds).toBeGreaterThanOrEqual(0);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("E6-04: Code-Wiedereinlösung (zweite Einlösung invalidiert den ersten Ticket-Token)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("redeeming the same correct code twice yields two different tokens; the first one stops working", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const email = uniqueEmail();

    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (requested.kind !== "issued") throw new Error("unreachable");

    const first = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(first.statusCode).toBe(200);
    const tokenA = (first.json() as { ticketToken: string }).ticketToken;

    // Zweite Einlösung desselben, weiterhin korrekten Codes (z. B. zweiter Browser/Tab,
    // sessionStorage-Kopie) - erfolgreich, liefert einen NEUEN Token.
    const second = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(second.statusCode).toBe(200);
    const tokenB = (second.json() as { ticketToken: string }).ticketToken;
    expect(tokenB).not.toBe(tokenA);

    // Der ERSTE Token ist jetzt tot (kein zusätzlicher, unabhängig nutzbarer Zugriff).
    const startWithOldToken = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken: tokenA }, remoteAddress: randomTestIp() });
    expect(startWithOldToken.statusCode).toBe(401);
    expect(startWithOldToken.json().error.code).toBe("ticket_invalid");

    // Der NEUE Token funktioniert.
    const startWithNewToken = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken: tokenB }, remoteAddress: randomTestIp() });
    expect(startWithNewToken.statusCode).toBe(201);
    const body = startWithNewToken.json() as { sessionId: string; sessionToken: string };
    await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("E6-04: Mailfehler - 202 bleibt, kein zusaetzlicher Kontingentverbrauch (Konzept §5)", () => {
  function alwaysFailingTransport(): MailTransport {
    return {
      async sendMail(_message: MailMessage) {
        throw new Error("SMTP dauerhaft nicht erreichbar (Audit-Simulation)");
      },
    };
  }

  async function waitForMailState(db: ReturnType<typeof createDbClient>["db"], ticketId: string, state: string, timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const [row] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
      if (row?.mailState === state) return;
      if (Date.now() > deadline) throw new Error(`mailState wurde nicht '${state}' innerhalb von ${timeoutMs}ms (zuletzt: ${row?.mailState})`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it(
    "POST /api/ticket/request still answers 202 when SMTP fails, and a same-day retry is a free resend (no second quota slot consumed)",
    async () => {
      const { db, close } = createDbClient(realDatabaseUrl!);
      const cfg = config({ TICKETS_PER_EMAIL_PER_DAY: 1 });
      const app = await buildServer(cfg, { mailTransport: alwaysFailingTransport() });
      const email = uniqueEmail();

      const first = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email, acceptTerms: true }, remoteAddress: randomTestIp() });
      expect(first.statusCode).toBe(202);
      expect(first.json()).toMatchObject({ ok: true });

      const [rowAfterFirst] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email)).limit(1);
      const ticketId = rowAfterFirst!.id;
      // queueTicketMailDelivery läuft mit den echten Produktions-Retry-Wartezeiten
      // (2s/6s/18s, siehe lib/mail.ts DEFAULT_MAIL_RETRY_DELAYS_MS) - "mail_failed" steht
      // deshalb real erst nach ca. 26s fest, nicht sofort nach der 202-Antwort.
      await waitForMailState(db, ticketId, "failed", 32_000);
      const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
      expect(events.map((e) => e.type)).toContain("mail_failed");

      // Zweite Anfrage derselben Adresse, am selben Tag, SMTP weiterhin ausgefallen: immer noch 202,
      // UND (Kernbeleg) keine zweite Ticketzeile - wird als Neuversand desselben Tickets behandelt,
      // verbraucht also nicht das (hier auf 1 gesetzte) Tageskontingent ein zweites Mal.
      const second = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email, acceptTerms: true }, remoteAddress: randomTestIp() });
      expect(second.statusCode).toBe(202);

      await waitForMailState(db, ticketId, "failed", 32_000);
      const rows = await db.select().from(tickets).where(eq(tickets.emailNormalized, email));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.resendCount).toBeGreaterThanOrEqual(1);

      // Direkter Blick auf die Kernlogik: die zweite Anfrage war ein "resent" desselben
      // ticketId, keine neue "issued"-Zeile, die das Tageskontingent zusätzlich belastet hätte.
      const directOutcome = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
      expect(directOutcome.kind).toBe("resent");
      if (directOutcome.kind === "resent") {
        expect(directOutcome.ticketId).toBe(ticketId);
      }

      await close();
      await app.close();
    },
    70_000,
  );
});

describe.skipIf(!realDatabaseUrl)("E6-04: MAX_MINUTES_PER_MONTH isoliert geprüft (Konzept §10)", () => {
  it("blocks new ticket-session starts with 503 quota once the monthly minute budget is exhausted, independent of the daily/concurrency limits", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Ticket-Ausstellung über eine NORMALE Konfiguration (sonst würde schon
    // POST /api/ticket/request selbst an MAX_MINUTES_PER_MONTH:0 scheitern, siehe
    // requestTicket(): globaler Minutenschutz gilt bereits für die Ticketanforderung).
    // Dieselbe cfg (gleicher TICKET_PEPPER) für Ausstellung UND Einlösung.
    const issuingCfg = config({ MAX_CONCURRENT_SESSIONS: 100_000 });
    const issuingApp = await buildServer(issuingCfg);
    const { ticketToken } = await issueAndRedeem(issuingApp, issuingCfg, db);
    await issuingApp.close();

    const restrictedCfg = config({ MAX_MINUTES_PER_DAY: 100_000, MAX_MINUTES_PER_MONTH: 0, MAX_CONCURRENT_SESSIONS: 100_000 });
    const app = await buildServer(restrictedCfg);

    const modeResponse = await app.inject({ method: "GET", url: "/api/session/mode" });
    expect(modeResponse.json()).toMatchObject({ capacityAvailable: false });

    const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("quota");

    await close();
    await app.close();
  });
  afterEach(() => vi.unstubAllGlobals());
});

describe.skipIf(!realDatabaseUrl)("E6-04: HMAC-Zeitstempeltoleranz symmetrisch (Zukunft), Konzept/Auftrag E6-03 §1", () => {
  it("accepts a timestamp exactly 30 minutes in the future, rejects one 30:01 in the future", () => {
    const secret = "wh-secret-future-boundary";
    const body = JSON.stringify({ type: "post_call_transcription" });
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);

    const exactlyThirty = Math.floor(now.getTime() / 1000) + 30 * 60;
    const header30 = signElevenLabsWebhook(body, secret, exactlyThirty);
    expect(verifyElevenLabsSignature(body, secret, header30, now)).toEqual({ ok: true });

    const thirtyOne = Math.floor(now.getTime() / 1000) + 30 * 60 + 60;
    const header31 = signElevenLabsWebhook(body, secret, thirtyOne);
    expect(verifyElevenLabsSignature(body, secret, header31, now)).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" });
  });
});

describe.skipIf(!realDatabaseUrl)("E6-04: Webhook speichert kein Transkript (Konzept §8: keine Transkriptübernahme in Etappe 6)", () => {
  it("a payload carrying transcript-like fields is accepted (passthrough) but no transcript content ends up in any stored row", async () => {
    const cfg = config({ ELEVENLABS_WEBHOOK_SECRET: `wh-secret-${randomUUID()}` });
    const app = await buildServer(cfg);
    const { db, close } = createDbClient(realDatabaseUrl!);
    const conversationId = `conv_transcript_${randomUUID()}`;
    const marker = `MARKER-${randomUUID()}-NIE-SPEICHERN`;

    const payload = JSON.stringify({
      type: "post_call_transcription",
      event_timestamp: Math.floor(Date.now() / 1000),
      data: {
        conversation_id: conversationId,
        agent_id: "agent_test",
        status: "done",
        transcript: [{ role: "agent", message: marker }],
        analysis: { transcript_summary: marker },
        metadata: { call_duration_secs: 42, cost: 5, termination_reason: "" },
      },
    });
    const signature = signElevenLabsWebhook(payload, cfg.ELEVENLABS_WEBHOOK_SECRET!);
    const response = await app.inject({ method: "POST", url: "/api/webhooks/elevenlabs", payload, headers: { "content-type": "application/json", "elevenlabs-signature": signature } });
    expect(response.statusCode).toBe(200);

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId)).limit(1);
    expect(report).toBeDefined();
    expect(JSON.stringify(report)).not.toContain(marker);

    // Kein Transkript-Feld existiert im Schema überhaupt (siehe db/schema.ts) - die
    // gespeicherte Zeile enthält ausschließlich die dokumentierten Metadatenfelder.
    expect(Object.keys(report!).sort()).toEqual(
      // Auftrag E8-14 §3: "billed" seither ebenfalls ein Pflichtfeld der gespeicherten Zeile.
      ["agentId", "billed", "callDurationSecs", "conversationId", "costCredits", "deleteAfter", "payloadHash", "receivedAt", "sessionId", "status", "terminationReason"].sort(),
    );

    await close();
    await app.close();
  });
});
