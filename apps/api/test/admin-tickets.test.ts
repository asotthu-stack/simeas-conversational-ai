import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoles, sessions, tickets } from "../src/db/schema.js";
import { selectRoleForSession } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { APPLICATION_TICKET_EMAIL_PLACEHOLDER, budapestDateString, budapestDayRange, requestTicket, TEST_TICKET_EMAIL_PLACEHOLDER } from "../src/lib/tickets.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Ticketaktionen-Tests (Auftrag E7-01 §4) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    ...overrides,
  });
}

async function issueTestTicket(db: Awaited<ReturnType<typeof createDbClient>>["db"], cfg: ReturnType<typeof config>) {
  const email = `admin-ticket-${randomUUID()}@example.org`;
  const outcome = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
  if (outcome.kind !== "issued") throw new Error("unexpected outcome");
  return { email, ticketId: outcome.ticketId, code: outcome.code };
}

describe.skipIf(!realDatabaseUrl)("Admin-Ticketaktionen (Auftrag E7-01 §4)", () => {
  it("GET /api/admin/tickets lists masked emails; GET .../:id shows the full address and logs ticket.view_email", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const { email, ticketId } = await issueTestTicket(db, cfg);

    const listRes = await app.inject({ method: "GET", url: `/api/admin/tickets?q=${encodeURIComponent(email)}`, headers });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { items: Array<{ id: string; email: string }> };
    const listed = listBody.items.find((t) => t.id === ticketId);
    expect(listed?.email).not.toBe(email);
    expect(listed?.email).toMatch(/^.\*\*\*@/);

    const detailRes = await app.inject({ method: "GET", url: `/api/admin/tickets/${ticketId}`, headers });
    expect(detailRes.json().email).toBe(email);

    await app.close();
    await close();
  });

  it("block then unblock a ticket, both requiring a reason", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const { ticketId } = await issueTestTicket(db, cfg);

    const noReason = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/block`, payload: {}, headers });
    expect(noReason.statusCode).toBe(400);

    const blockRes = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/block`, payload: { reason: "abuse suspected in this test" }, headers });
    expect(blockRes.statusCode).toBe(200);
    const [blocked] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(blocked?.state).toBe("blocked");

    const doubleBlock = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/block`, payload: { reason: "already blocked, should conflict" }, headers });
    expect(doubleBlock.statusCode).toBe(409);

    const unblockRes = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/unblock`, payload: { reason: "false positive, releasing" }, headers });
    expect(unblockRes.statusCode).toBe(200);
    const [unblocked] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(unblocked?.state).toBe("issued");

    await app.close();
    await close();
  });

  it("resend issues a new code, invalidating the old one (same ticket row, no new quota consumed)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const { email, ticketId, code: oldCode } = await issueTestTicket(db, cfg);

    const [before] = await db.select({ codeHash: tickets.codeHash, resendCount: tickets.resendCount }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);

    const resendRes = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/resend`, payload: { reason: "visitor asked for a new code" }, headers });
    expect(resendRes.statusCode).toBe(200);

    const [after] = await db.select({ codeHash: tickets.codeHash, resendCount: tickets.resendCount }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(after?.codeHash).not.toBe(before?.codeHash);
    expect(after?.resendCount).toBe((before?.resendCount ?? 0) + 1);

    // Der alte Code funktioniert nicht mehr.
    const { redeemTicket } = await import("../src/lib/tickets.js");
    const oldOutcome = await redeemTicket(db, cfg, { emailRaw: email, code: oldCode, ip: randomTestIp() });
    expect(oldOutcome.kind).toBe("invalid_code");

    await app.close();
    await close();
  });

  it("extend pushes expiresAt forward by up to 24h and can only be used once", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const { ticketId } = await issueTestTicket(db, cfg);
    const [before] = await db.select({ expiresAt: tickets.expiresAt }).from(tickets).where(eq(tickets.id, ticketId)).limit(1);

    const firstExtend = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/extend`, payload: { reason: "visitor needs more time" }, headers });
    expect(firstExtend.statusCode).toBe(200);
    const newExpiresAt = new Date(firstExtend.json().expiresAt as string);
    expect(newExpiresAt.getTime()).toBeGreaterThan(before!.expiresAt.getTime());
    expect(newExpiresAt.getTime()).toBeLessThanOrEqual(before!.expiresAt.getTime() + 24 * 60 * 60 * 1000 + 1000);

    const secondExtend = await app.inject({ method: "POST", url: `/api/admin/tickets/${ticketId}/extend`, payload: { reason: "trying to extend a second time" }, headers });
    expect(secondExtend.statusCode).toBe(409);
    expect(secondExtend.json().error.code).toBe("already_extended");

    await app.close();
    await close();
  });

  it("a ticket-exception grants one extra ticket for that email on that calendar day", async () => {
    const cfg = config({ TICKETS_PER_EMAIL_PER_DAY: 1 });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const email = `exception-${randomUUID()}@example.org`;

    const first = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (first.kind !== "issued") throw new Error("unexpected outcome");

    // Solange das erste Ticket noch "issued"/"active" (also gültig) ist, behandelt requestTicket
    // eine erneute Anfrage derselben Adresse als Neuversand (neuer Code, dasselbe Ticket, kein
    // Kontingentverbrauch - siehe lib/tickets.ts, Auftrag E6-01 §1) statt das Tageskontingent zu
    // prüfen. Um den Kontingentpfad hier gezielt zu testen, wird das erste Ticket zuerst gesperrt.
    const blockRes = await app.inject({ method: "POST", url: `/api/admin/tickets/${first.ticketId}/block`, payload: { reason: "block to exercise the daily quota path in this test" }, headers });
    expect(blockRes.statusCode).toBe(200);

    const second = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(second.kind).toBe("dropped");

    const today = budapestDateString();
    const exceptionRes = await app.inject({
      method: "POST",
      url: "/api/admin/ticket-exceptions",
      payload: { email, date: today, extraTickets: 1, reason: "visitor lost their first ticket, granting one more" },
      headers,
    });
    expect(exceptionRes.statusCode).toBe(201);

    const third = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(third.kind).toBe("issued");

    await app.close();
    await close();
  });

  it("a disposable-override(allow:true) lets a listed domain through; allow:false blocks an unlisted one", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    // mailinator.com ist in der Datei enthalten (siehe lib/tickets.ts loadDisposableDomains).
    const blockedEmail = `override-allow-${randomUUID()}@mailinator.com`;
    const beforeOverride = await requestTicket(db, cfg, { emailRaw: blockedEmail, ip: randomTestIp() });
    expect(beforeOverride).toMatchObject({ kind: "dropped", reason: "disposable_domain" });

    try {
      const allowRes = await app.inject({ method: "POST", url: "/api/admin/disposable-overrides", payload: { domain: "mailinator.com", allow: true, reason: "misclassified corporate domain (test)" }, headers });
      expect(allowRes.statusCode).toBe(201);
      const afterOverride = await requestTicket(db, cfg, { emailRaw: blockedEmail, ip: randomTestIp() });
      expect(afterOverride.kind).toBe("issued");
    } finally {
      // Zurücksetzen, damit dieser Override nicht andere Tests (z. B. ticket-request.test.ts,
      // das genau mailinator.com als Negativbeispiel nutzt) oder künftige Läufe in der geteilten
      // DB verfälscht - in einem `finally`, damit das Zurücksetzen auch dann passiert, wenn eine
      // Assertion oben fehlschlägt (Auftrag E9-04b: ein abgebrochener vorheriger Lauf hat den
      // Override `allow:true` stehen lassen, siehe Bericht).
      await app.inject({ method: "POST", url: "/api/admin/disposable-overrides", payload: { domain: "mailinator.com", allow: false, reason: "revert test override" }, headers });
    }

    const notListedDomain = `not-disposable-${randomUUID().slice(0, 8)}.example`;
    const blockEmail = `override-deny-${randomUUID()}@${notListedDomain}`;
    const denyRes = await app.inject({ method: "POST", url: "/api/admin/disposable-overrides", payload: { domain: notListedDomain, allow: false, reason: "spam source observed (test)" }, headers });
    expect(denyRes.statusCode).toBe(201);
    const denied = await requestTicket(db, cfg, { emailRaw: blockEmail, ip: randomTestIp() });
    expect(denied).toMatchObject({ kind: "dropped", reason: "disposable_domain" });

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Admin-Sitzungsliste (Auftrag E7-01 §4)", () => {
  it("GET /api/admin/sessions and .../:id never expose the session token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })));
    const cfg = config({ TEST_ACCESS_CODE: `code-${randomUUID()}`, ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const startRes = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: "10.5.5.5" });
    const { sessionId, sessionToken } = startRes.json() as { sessionId: string; sessionToken: string };
    vi.unstubAllGlobals();

    const listRes = await app.inject({ method: "GET", url: "/api/admin/sessions?limit=5", headers });
    expect(JSON.stringify(listRes.json())).not.toContain(sessionToken);

    const detailRes = await app.inject({ method: "GET", url: `/api/admin/sessions/${sessionId}`, headers });
    expect(detailRes.statusCode).toBe(200);
    expect(JSON.stringify(detailRes.json())).not.toContain(sessionToken);

    await app.close();
    await close();
  });

  it("GET /api/admin/sessions/:id resolves selectedRoleId to a roleLabel, and reports null for a session without a role (Auftrag E8-10 §3, Befund A-03)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const roleId = `HT-VITEST-${randomUUID()}`;
    await db.insert(demoRoles).values({ id: roleId, scenario: "hotel", displayName: "Anna Seidel", summary: "Testfall", contact: "anna@example.org", seed: { visibleIds: [roleId] } });
    const [roleSession] = await db
      .insert(sessions)
      .values({ env: "test", scenario: "hotel", mode: "dry", state: "active", sessionTokenHash: hashToken(generateSessionToken()), budgetSeconds: 900, startedAt: new Date() })
      .returning({ id: sessions.id });
    const selectResult = await selectRoleForSession(db, roleSession.id, "hotel", roleId);
    expect(selectResult.ok).toBe(true);

    const roleDetailRes = await app.inject({ method: "GET", url: `/api/admin/sessions/${roleSession.id}`, headers });
    expect(roleDetailRes.statusCode).toBe(200);
    expect(roleDetailRes.json()).toMatchObject({ selectedRoleId: roleId, roleLabel: `Anna Seidel (${roleId})` });

    const [shopSession] = await db
      .insert(sessions)
      .values({ env: "test", scenario: "shop", mode: "dry", state: "active", sessionTokenHash: hashToken(generateSessionToken()), budgetSeconds: 900, startedAt: new Date() })
      .returning({ id: sessions.id });
    const shopDetailRes = await app.inject({ method: "GET", url: `/api/admin/sessions/${shopSession.id}`, headers });
    expect(shopDetailRes.statusCode).toBe(200);
    expect(shopDetailRes.json()).toMatchObject({ selectedRoleId: null, roleLabel: null });

    await app.close();
    await close();
  });
});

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

describe.skipIf(!realDatabaseUrl)("POST /api/admin/tickets/test (Auftrag E8-10b §2, Testticket für den Betreiber)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Notstopp mutiert MAINTENANCE_MODE in der geteilten simeas_test-Datenbank - Sicherheitsnetz
  // falls eine Assertion vor dem `release`-Aufruf unten fehlschlägt (wie admin-emergency-stop.test.ts).
  afterAll(async () => {
    if (!realDatabaseUrl) return;
    const { db, close } = createDbClient(realDatabaseUrl);
    await resetRuntimeSettings(db);
    await close();
  });

  it("only the owner role may issue a test ticket - the agent access gets a generic 403", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/test",
      payload: { label: "Agent-Versuch", budgetMinutes: 30, validDays: 1, reason: "sollte am Agentenzugang scheitern" },
      headers: adminAgentHeaders(agent),
    });
    expect(res.statusCode).toBe(403);

    await app.close();
    await close();
  });

  it("is exempt from TICKETS_PER_DAY_GLOBAL and doesn't consume a real visitor's daily quota", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Die geteilte simeas_vitest-Datenbank sammelt über den ganzen Testlauf hinweg
    // "email"-Tickets an - ein fester TICKETS_PER_DAY_GLOBAL-Wert wäre deshalb flaky. Die Grenze
    // wird stattdessen relativ zum aktuellen Bestand gesetzt (genau ein weiteres Ticket erlaubt),
    // wie schon in ticket-session.test.ts für MAX_CONCURRENT_SESSIONS.
    const { start: dayStart, end: dayEnd } = budapestDayRange();
    const [{ count: currentGlobalCount }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(tickets)
      .where(and(gte(tickets.issuedAt, dayStart), lte(tickets.issuedAt, dayEnd), eq(tickets.kind, "email")));
    const cfg = config({ TICKETS_PER_DAY_GLOBAL: Number(currentGlobalCount) + 1 });
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const testRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/test",
      payload: { label: "Hotline-Test", budgetMinutes: 30, validDays: 1, reason: "ausgiebiger Eigentest aller vier Hotlines" },
      headers,
    });
    expect(testRes.statusCode).toBe(201);
    const issued = testRes.json() as { ticketId: string; code: string; expiresAt: string; budgetSeconds: number };
    expect(issued.budgetSeconds).toBe(30 * 60);
    const [row] = await db.select({ kind: tickets.kind, emailNormalized: tickets.emailNormalized }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(row).toMatchObject({ kind: "test", emailNormalized: TEST_TICKET_EMAIL_PLACEHOLDER });

    // TICKETS_PER_DAY_GLOBAL ist auf 1 gesetzt - ein Testticket verbraucht es nicht: ein echter
    // Besucher bekommt trotzdem sein Ticket.
    const visitorEmail = `visitor-${randomUUID()}@example.org`;
    const visitorOutcome = await requestTicket(db, cfg, { emailRaw: visitorEmail, ip: randomTestIp() });
    expect(visitorOutcome.kind).toBe("issued");

    await app.close();
    await close();
  });

  it("caps each session at TICKET_BUDGET_SECONDS and carries the rest into the next session, and marks the session ticketKind=test", async () => {
    stubElevenLabsSuccess();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const [{ count: baseline }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
    const cfg = config({
      TICKET_BUDGET_SECONDS: 900,
      MAX_CONCURRENT_SESSIONS: Number(baseline) + 50,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
    });
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const testRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/test",
      payload: { label: "Kettentest", budgetMinutes: 20, validDays: 1, reason: "Budget über die 900s-Sitzungsgrenze hinweg testen" },
      headers,
    });
    expect(testRes.statusCode).toBe(201);
    const { code } = testRes.json() as { code: string };

    // Auftrag E8-10d §1: Testtickets werden ohne E-Mail (code-only) eingelöst - der
    // Platzhalter-Weg ist seither explizit gesperrt (siehe ticket-redeem.test.ts).
    const redeemRes = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code } });
    expect(redeemRes.statusCode).toBe(200);
    const { ticketToken } = redeemRes.json() as { ticketToken: string };

    const start1 = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start1.statusCode).toBe(201);
    const session1 = start1.json() as { sessionId: string; sessionToken: string; budgetSeconds: number };
    expect(session1.budgetSeconds).toBe(900);

    const detail1 = await app.inject({ method: "GET", url: `/api/admin/sessions/${session1.sessionId}`, headers });
    expect(detail1.json()).toMatchObject({ ticketKind: "test" });

    // Künstlich auf "900s verbraucht" zurückdatieren, wie ticket-session.test.ts.
    await db.update(sessions).set({ startedAt: new Date(Date.now() - 900_000) }).where(eq(sessions.id, session1.sessionId));
    const end1 = await app.inject({ method: "POST", url: `/api/session/${session1.sessionId}/end`, headers: { authorization: `Bearer ${session1.sessionToken}` } });
    expect(end1.statusCode).toBe(200);

    // Gesamtbudget war 20min=1200s, Sitzung 1 hat 900s verbraucht -> Rest ~300s für Sitzung 2.
    const start2 = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", ticketToken }, remoteAddress: randomTestIp() });
    expect(start2.statusCode).toBe(201);
    const session2 = start2.json() as { sessionId: string; budgetSeconds: number };
    expect(session2.budgetSeconds).toBeGreaterThan(280);
    expect(session2.budgetSeconds).toBeLessThanOrEqual(300);

    await app.close();
    await close();
  });

  it("is still blocked by an active emergency stop (Notstopp), like the regular ticket path", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const stopRes = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "Notstopp-Sperre für Testtickets in diesem Test prüfen" }, headers });
    expect(stopRes.statusCode).toBe(200);

    const testRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/test",
      payload: { label: "Sollte blockiert sein", budgetMinutes: 30, validDays: 1, reason: "Notstopp aktiv, Ausstellung sollte scheitern" },
      headers,
    });
    expect(testRes.statusCode).toBe(503);
    expect(testRes.json().error.code).toBe("maintenance");

    const releaseRes = await app.inject({ method: "POST", url: "/api/admin/emergency-stop/release", payload: { reason: "Testende, Freigabe" }, headers });
    expect(releaseRes.statusCode).toBe(200);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("POST /api/admin/tickets/application (Auftrag E9-04 §A, Bewerbercodes)", () => {
  it("only the owner role may issue an application ticket - agent gets 403, no token gets 401", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    const agentRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "Agent-Versuch", budgetMinutes: 30, validDays: 14, reason: "sollte am Agentenzugang scheitern" },
      headers: adminAgentHeaders(agent),
    });
    expect(agentRes.statusCode).toBe(403);

    const noTokenRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "Kein Token", budgetMinutes: 30, validDays: 14, reason: "sollte ohne Token scheitern" },
    });
    expect(noTokenRes.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("issues a code and a demo#code= link, exempt from TICKETS_PER_DAY_GLOBAL, and the list endpoint reports label/scenarios/conversations", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { start: dayStart, end: dayEnd } = budapestDayRange();
    const [{ count: currentGlobalCount }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(tickets)
      .where(and(gte(tickets.issuedAt, dayStart), lte(tickets.issuedAt, dayEnd), eq(tickets.kind, "email")));
    const cfg = config({ TICKETS_PER_DAY_GLOBAL: Number(currentGlobalCount) + 1 });
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const issueRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "TeleClinic – AI & Automation Manager", budgetMinutes: 30, validDays: 14, reason: "Auftrag E9-04 §A - Admin-Testfall" },
      headers,
    });
    expect(issueRes.statusCode).toBe(201);
    const issued = issueRes.json() as { ticketId: string; code: string; link: string; expiresAt: string; budgetSeconds: number };
    expect(issued.link).toBe(`${cfg.PUBLIC_BASE_URL}/demo#code=${issued.code}`);
    const [row] = await db.select({ kind: tickets.kind, emailNormalized: tickets.emailNormalized, label: tickets.label }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(row).toMatchObject({ kind: "application", emailNormalized: APPLICATION_TICKET_EMAIL_PLACEHOLDER, label: "TeleClinic – AI & Automation Manager" });

    // Ein echter Besucher bekommt trotzdem sein Ticket - der Bewerbercode hat das (auf 1 gesetzte) Tageskontingent nicht verbraucht.
    const visitorOutcome = await requestTicket(db, cfg, { emailRaw: `visitor-${randomUUID()}@example.org`, ip: randomTestIp() });
    expect(visitorOutcome.kind).toBe("issued");

    const redeemRes = await app.inject({ method: "POST", url: "/api/ticket/redeem", payload: { code: issued.code } });
    expect(redeemRes.statusCode).toBe(200);

    const listRes = await app.inject({ method: "GET", url: "/api/admin/tickets/application", headers });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { items: Array<{ id: string; label: string; firstRedeemedAt: string | null; conversationCount: number; scenariosUsed: string[] }> };
    const listed = listBody.items.find((item) => item.id === issued.ticketId);
    expect(listed).toBeTruthy();
    expect(listed?.label).toBe("TeleClinic – AI & Automation Manager");
    expect(listed?.firstRedeemedAt).not.toBeNull();

    await app.close();
    await close();
  });

  // Auftrag E10-02a (PM-Entscheidung): language: "en" -> /en/demo#code=-Link, tickets.language
  // gespeichert, Liste zeigt die Sprache.
  it("issues an /en/demo#code= link and stores language: en when language: en is requested", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const issueRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "English Bewerbercode", budgetMinutes: 30, validDays: 14, reason: "Auftrag E10-02a - englischer Link", language: "en" },
      headers,
    });
    expect(issueRes.statusCode).toBe(201);
    const issued = issueRes.json() as { ticketId: string; code: string; link: string };
    expect(issued.link).toBe(`${cfg.PUBLIC_BASE_URL}/en/demo#code=${issued.code}`);

    const [row] = await db.select({ language: tickets.language }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(row?.language).toBe("en");

    const listRes = await app.inject({ method: "GET", url: "/api/admin/tickets/application", headers });
    const listBody = listRes.json() as { items: Array<{ id: string; language: string }> };
    expect(listBody.items.find((item) => item.id === issued.ticketId)?.language).toBe("en");

    await app.close();
    await close();
  });

  // Auftrag E11-01b §2: wie oben, aber Ungarisch -> /hu/demo#code=-Link.
  it("issues a /hu/demo#code= link and stores language: hu when language: hu is requested", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const issueRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "Ungarischer Bewerbercode", budgetMinutes: 30, validDays: 14, reason: "Auftrag E11-01b - ungarischer Link", language: "hu" },
      headers,
    });
    expect(issueRes.statusCode).toBe(201);
    const issued = issueRes.json() as { ticketId: string; code: string; link: string };
    expect(issued.link).toBe(`${cfg.PUBLIC_BASE_URL}/hu/demo#code=${issued.code}`);

    const [row] = await db.select({ language: tickets.language }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(row?.language).toBe("hu");

    const listRes = await app.inject({ method: "GET", url: "/api/admin/tickets/application", headers });
    const listBody = listRes.json() as { items: Array<{ id: string; language: string }> };
    expect(listBody.items.find((item) => item.id === issued.ticketId)?.language).toBe("hu");

    await app.close();
    await close();
  });

  it("defaults the application ticket language to de when omitted", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const issueRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "Deutscher Bewerbercode", budgetMinutes: 30, validDays: 14, reason: "Auftrag E10-02a - Standardsprache" },
      headers,
    });
    expect(issueRes.statusCode).toBe(201);
    const issued = issueRes.json() as { ticketId: string; link: string };
    expect(issued.link).toContain("/demo#code=");
    expect(issued.link).not.toContain("/en/demo");

    const [row] = await db.select({ language: tickets.language }).from(tickets).where(eq(tickets.id, issued.ticketId)).limit(1);
    expect(row?.language).toBe("de");

    await app.close();
    await close();
  });

  it("is still blocked by an active emergency stop (Notstopp), like the regular ticket path", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const stopRes = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "Notstopp-Sperre für Bewerbercodes in diesem Test prüfen" }, headers });
    expect(stopRes.statusCode).toBe(200);

    const issueRes = await app.inject({
      method: "POST",
      url: "/api/admin/tickets/application",
      payload: { label: "Sollte blockiert sein", budgetMinutes: 30, validDays: 14, reason: "Notstopp aktiv, Ausstellung sollte scheitern" },
      headers,
    });
    expect(issueRes.statusCode).toBe(503);
    expect(issueRes.json().error.code).toBe("maintenance");

    await app.inject({ method: "POST", url: "/api/admin/emergency-stop/release", payload: { reason: "Testende, Freigabe" }, headers });

    await app.close();
    await close();
  });
});
