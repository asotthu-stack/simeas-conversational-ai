import { randomUUID } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, sessions, ticketRedeemFailures, tickets } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { APPLICATION_TICKET_EMAIL_PLACEHOLDER, requestTicket, TEST_TICKET_EMAIL_PLACEHOLDER } from "../src/lib/tickets.js";
import { adminLogin, createTestAdmin, randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ticket-Einlösungs-Tests (Auftrag E6-01 §4/§7, E8-10d §1) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, TICKET_PEPPER: `pepper-${randomUUID()}`, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

function uniqueEmail(): string {
  return `visitor-${randomUUID()}@example.org`;
}

/** Stellt ein Testticket über den Owner-Weg aus (Auftrag E8-10b §2 / E8-10d §1). */
async function issueTestTicketViaAdmin(
  app: Awaited<ReturnType<typeof buildServer>>,
  db: ReturnType<typeof createDbClient>["db"],
  cfg: ReturnType<typeof config>,
) {
  const admin = await createTestAdmin(db, cfg);
  const { headers } = await adminLogin(app, admin);
  const res = await app.inject({
    method: "POST",
    url: "/api/admin/tickets/test",
    payload: { label: "E8-10d-Test", budgetMinutes: 30, validDays: 1, reason: "Auftrag E8-10d §1 - Redeem-Test" },
    headers,
  });
  if (res.statusCode !== 201) throw new Error(`issueTestTicketViaAdmin: unerwarteter Status ${res.statusCode}: ${res.body}`);
  return res.json() as { ticketId: string; code: string; expiresAt: string; budgetSeconds: number };
}

/** Stellt einen Bewerbercode über den Owner-Weg aus (Auftrag E9-04 §A2). */
async function issueApplicationTicketViaAdmin(
  app: Awaited<ReturnType<typeof buildServer>>,
  db: ReturnType<typeof createDbClient>["db"],
  cfg: ReturnType<typeof config>,
) {
  const admin = await createTestAdmin(db, cfg);
  const { headers } = await adminLogin(app, admin);
  const res = await app.inject({
    method: "POST",
    url: "/api/admin/tickets/application",
    payload: { label: "E9-04-Test – AI & Automation Manager", budgetMinutes: 30, validDays: 14, reason: "Auftrag E9-04 §A - Redeem-Test" },
    headers,
  });
  if (res.statusCode !== 201) throw new Error(`issueApplicationTicketViaAdmin: unerwarteter Status ${res.statusCode}: ${res.body}`);
  return res.json() as { ticketId: string; code: string; link: string; expiresAt: string; budgetSeconds: number };
}

describe.skipIf(!realDatabaseUrl)("POST /api/ticket/redeem (Auftrag E6-01 §4)", () => {
  it("rejects a wrong code with 401 and increments attempts_failed", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");

    const response = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: "WRONGCOD" } });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_code");

    if (requested.kind === "issued") {
      const [ticket] = await db.select().from(tickets).where(eq(tickets.id, requested.ticketId)).limit(1);
      expect(ticket?.attemptsFailed).toBe(1);
    }
    await close();
    await app.close();
  });

  it("accepts the correct code, returns a ticketToken and the remaining budget", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900 });
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");

    const response = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.budgetRemainingSeconds).toBe(900);
    expect(typeof body.ticketToken).toBe("string");
    expect(body.ticketToken.length).toBeGreaterThanOrEqual(32);

    await close();
    await app.close();
  });

  it("responds 410 for a code that matches an already-expired ticket", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");

    await db.update(tickets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tickets.id, requested.ticketId));

    const response = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(response.statusCode).toBe(410);
    expect(response.json().error.code).toBe("ticket_expired");

    await close();
    await app.close();
  });

  it("blocks the ticket after CODE_ATTEMPTS_PER_TICKET wrong attempts and then responds 429", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ CODE_ATTEMPTS_PER_TICKET: 3 });
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");

    let last;
    for (let i = 0; i < 3; i++) {
      last = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: "WRONGCOD" } });
    }
    expect(last!.statusCode).toBe(429);
    expect(last!.json().error.code).toBe("too_many_attempts");

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, requested.ticketId)).limit(1);
    expect(ticket?.state).toBe("blocked");

    // Selbst der richtige Code hilft jetzt nicht mehr.
    const correctAttempt = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(correctAttempt.statusCode).toBe(429);

    await close();
    await app.close();
  });

  it("redeems a test ticket without an email, code-only (Auftrag E8-10d §1)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueTestTicketViaAdmin(app, db, cfg);

    const response = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(typeof body.ticketToken).toBe("string");
    expect(body.budgetRemainingSeconds).toBe(issued.budgetSeconds);

    await close();
    await app.close();
  });

  it("rejects a wrong code on the code-only test-ticket path with invalid_code (Auftrag E8-10d §1)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    await issueTestTicketViaAdmin(app, db, cfg);

    const response = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: "WRONGCOD" } });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_code");

    await close();
    await app.close();
  });

  it("does not redeem an email ticket via the code-only path (Auftrag E8-10d §1)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");

    const withoutEmail = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: requested.code } });
    expect(withoutEmail.statusCode).toBe(401);
    expect(withoutEmail.json().error.code).toBe("invalid_code");

    // Derselbe Code funktioniert unverändert über den regulären Weg mit E-Mail.
    const withEmail = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { email, code: requested.code } });
    expect(withEmail.statusCode).toBe(200);

    await close();
    await app.close();
  });

  it("rejects the test-ticket placeholder address even with the correct code (Auftrag E8-10d §1)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueTestTicketViaAdmin(app, db, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/redeem",
      payload: { email: TEST_TICKET_EMAIL_PLACEHOLDER, code: issued.code },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_code");

    await close();
    await app.close();
  });

  it("starts a session with a code-only redeemed test ticket; the session's ticket has kind 'test' (Auftrag E8-10d §1)", async () => {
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
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueTestTicketViaAdmin(app, db, cfg);

    const redeemRes = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code } });
    expect(redeemRes.statusCode).toBe(200);
    const { ticketToken } = redeemRes.json() as { ticketToken: string };

    const startRes = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(startRes.statusCode).toBe(201);
    const body = startRes.json() as { sessionId: string; sessionToken: string };

    const [row] = await db
      .select({ kind: tickets.kind })
      .from(sessions)
      .innerJoin(tickets, eq(sessions.ticketId, tickets.id))
      .where(eq(sessions.id, body.sessionId))
      .limit(1);
    expect(row?.kind).toBe("test");

    await app.inject({ method: "POST", url: `/api/session/${body.sessionId}/end`, headers: { authorization: `Bearer ${body.sessionToken}` } });

    vi.unstubAllGlobals();
    await close();
    await app.close();
  });

  it("redeems an application ticket code-only, repeatedly, without consuming any extra quota or invalidating the code (Auftrag E9-04 §A3)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueApplicationTicketViaAdmin(app, db, cfg);
    expect(issued.link).toContain(`#code=${issued.code}`);

    const first = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code } });
    expect(first.statusCode).toBe(200);
    const [afterFirst] = await db.select({ firstRedeemedAt: tickets.firstRedeemedAt }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(afterFirst?.firstRedeemedAt).not.toBeNull();

    // Beliebig oft einlösbar, "aus verschiedenen Browsern" (Auftrag §A3) - derselbe Code bleibt gültig.
    const second = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code } });
    expect(second.statusCode).toBe(200);
    const [afterSecond] = await db.select({ firstRedeemedAt: tickets.firstRedeemedAt }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    // "erste Nutzung" bleibt beim ersten Zeitpunkt (wird bei weiteren Einlösungen nicht überschrieben).
    expect(afterSecond?.firstRedeemedAt?.getTime()).toBe(afterFirst?.firstRedeemedAt?.getTime());

    await close();
    await app.close();
  });

  it("rejects the application-ticket placeholder address even with the correct code (Auftrag E9-04 §A3)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueApplicationTicketViaAdmin(app, db, cfg);

    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/redeem",
      payload: { email: APPLICATION_TICKET_EMAIL_PLACEHOLDER, code: issued.code },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("invalid_code");

    await close();
    await app.close();
  });

  // Auftrag E9-04c §A1/§A2 (PM-Befund 02.10.2026): der Code-only-Weg darf einen falschen Versuch
  // nicht mehr auf ALLEN lebenden Test-/Bewerbercodes gemeinsam als Fehlversuch verbuchen -
  // stattdessen Drosselung je IP-Hash, siehe lib/tickets.ts.
  it("throttles the code-only path per IP after CODE_ONLY_FAILS_PER_IP_PER_HOUR wrong attempts, blocking even the correct code, without touching attempts_failed/state on any ticket (Auftrag E9-04c §A1/§A2)", async () => {
    const cfg = config({ CODE_ONLY_FAILS_PER_IP_PER_HOUR: 3 });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const issued = await issueApplicationTicketViaAdmin(app, db, cfg);
    const ipA = randomTestIp();

    for (let i = 0; i < 3; i++) {
      const wrong = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: "WRONGCOD" }, remoteAddress: ipA });
      expect(wrong.statusCode).toBe(401);
    }

    // 4. Versuch von IP A, diesmal mit dem richtigen Code - trotzdem 429, VOR jedem Codevergleich.
    const fourth = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code }, remoteAddress: ipA });
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json().error.code).toBe("too_many_attempts");

    const [ticketRow] = await db.select().from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(ticketRow?.attemptsFailed).toBe(0);
    expect(ticketRow?.state).not.toBe("blocked");

    // Unmittelbar danach: IP B löst denselben Bewerbercode erfolgreich ein - von A's
    // Drosselung unberührt (eigener IP-Hash).
    const ipB = randomTestIp();
    const fromB = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code }, remoteAddress: ipB });
    expect(fromB.statusCode).toBe(200);

    await close();
    await app.close();
  });

  it("throttles the code-only path globally once CODE_ONLY_FAILS_GLOBAL_PER_HOUR failures accumulate across different IPs (Auftrag E9-04c §A3)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Basiswert + Marge (analog test/global-setup.ts MAX_MINUTES_PER_MONTH): Dateien laufen laut
    // vitest.config.ts sequenziell (fileParallelism:false), der Basiswert ist deshalb stabil.
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const [{ count: baseline }] = await db.select({ count: sql<number>`count(*)` }).from(ticketRedeemFailures).where(gte(ticketRedeemFailures.createdAt, hourAgo));
    const globalLimit = Number(baseline) + 2;
    const cfg = config({ CODE_ONLY_FAILS_GLOBAL_PER_HOUR: globalLimit, CODE_ONLY_FAILS_PER_IP_PER_HOUR: 1000 });
    const app = await buildServer(cfg);
    const issued = await issueApplicationTicketViaAdmin(app, db, cfg);

    for (let i = 0; i < 2; i++) {
      const wrong = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: "WRONGCOD" }, remoteAddress: randomTestIp() });
      expect(wrong.statusCode).toBe(401);
    }

    // Grenzwert erreicht - ein weiterer Versuch (mit dem richtigen Code, von einer dritten IP) wird
    // für ALLE gesperrt, nicht nur für eine einzelne IP.
    const blocked = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code }, remoteAddress: randomTestIp() });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe("too_many_attempts");

    // Auftrag E9-04c §A3: die globale Bremse protokolliert ein Ereignis (admin_audit) - sichtbar
    // in GET /api/admin/overview (errorsLast24h) als Warnung, kein neuer Mechanismus.
    const [{ count: auditCount }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(adminAudit)
      .where(and(eq(adminAudit.action, "ticket.code_only_global_throttle"), gte(adminAudit.createdAt, hourAgo)));
    expect(Number(auditCount)).toBeGreaterThanOrEqual(1);

    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const overviewRes = await app.inject({ method: "GET", url: "/api/admin/overview", headers });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json();
    expect(overview.errorsLast24h.codeOnlyGlobalThrottled).toBeGreaterThanOrEqual(1);
    expect(overview.errorsLast24h.total).toBeGreaterThanOrEqual(overview.errorsLast24h.codeOnlyGlobalThrottled);

    await close();
    await app.close();
  });
});
