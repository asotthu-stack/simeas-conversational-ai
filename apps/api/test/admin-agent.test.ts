import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, adminUsers } from "../src/db/schema.js";
import { hashAdminToken } from "../src/lib/admin/session.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Agentenzugang-Tests (Auftrag E7-01e) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

/** drizzle/postgres-js betten den Postgres-Fehlercode in `error.cause` ein, wie `lib/events.ts` `pgErrorCode`. */
function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const withCode = error as { code?: string; cause?: unknown };
  return withCode.code ?? pgErrorCode(withCode.cause);
}

describe.skipIf(!realDatabaseUrl)("Agentenzugang: Anmeldung (Auftrag E7-01e §3)", () => {
  it("accepts a valid token from loopback", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    const response = await app.inject({ method: "GET", url: "/api/admin/overview", headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });

  it("rejects an invalid token with a generic 401", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    await createTestAgent(db);

    const response = await app.inject({ method: "GET", url: "/api/admin/overview", headers: { "x-simeas-admin-token": "wrong-token-value" } });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Admin-Anmeldung erforderlich." } });

    await app.close();
    await close();
  });

  it("rejects a missing token/cookie with the same generic 401 as before", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/admin/overview" });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
    await app.close();
  });

  it("rejects a forged X-Forwarded-For claiming loopback when the real socket address is not loopback (401, no details)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    // trustProxy:true (server.ts) lässt request.ip dem gefälschten Header glauben - der Guard
    // muss trotzdem ablehnen, weil er die echte Socket-Adresse prüft (request.socket.remoteAddress).
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/overview",
      headers: { ...adminAgentHeaders(agent), "x-forwarded-for": "127.0.0.1" },
      remoteAddress: "203.0.113.5",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Admin-Anmeldung erforderlich." } });

    await app.close();
    await close();
  });

  it("rejects a valid token from a loopback socket if ANY forwarding header is present (Auftrag E7-02 Punkt 0: second line of defense independent of nginx)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    for (const header of ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip"]) {
      const response = await app.inject({
        method: "GET",
        url: "/api/admin/overview",
        headers: { ...adminAgentHeaders(agent), [header]: "203.0.113.9" },
        remoteAddress: "127.0.0.1",
      });
      expect(response.statusCode, `header ${header} should be rejected`).toBe(401);
      expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Admin-Anmeldung erforderlich." } });
    }

    await app.close();
    await close();
  });

  it("does not require Origin/CSRF for a mutating request with a valid agent token (no browser path, Auftrag E7-01e §3)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "agent test", reason: "agent csrf-free test" },
      headers: adminAgentHeaders(agent),
    });

    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Agentenzugang: Rechte (Auftrag E7-01e §4)", () => {
  it("masks the ticket email for the agent and writes no ticket.view_email audit entry", async () => {
    const cfg = config({ TICKET_PEPPER: `pepper-${randomUUID()}` });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const { requestTicket } = await import("../src/lib/tickets.js");
    const { randomTestIp } = await import("./helpers.js");
    const email = `agent-mask-${randomUUID()}@example.org`;
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (requested.kind !== "issued") throw new Error("unexpected outcome");

    const before = await db.select({ id: adminAudit.id }).from(adminAudit).where(eq(adminAudit.action, "ticket.view_email"));

    const response = await app.inject({ method: "GET", url: `/api/admin/tickets/${requested.ticketId}`, headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(200);
    expect(response.json().email).not.toBe(email);
    expect(response.json().email as string).toMatch(/^.\*+@/);

    const after = await db.select({ id: adminAudit.id }).from(adminAudit).where(eq(adminAudit.action, "ticket.view_email"));
    expect(after.length).toBe(before.length);

    await app.close();
    await close();
  });

  it("has no HTTP route to create, lock, unlock, or delete the owner account - the protected route inventory has no owner-account route", async () => {
    const app = await buildServer(config());
    const suspicious = app.adminProtectedRoutes.filter((route) => /owner|totp|password|unlock|reset/i.test(route.url));
    expect(suspicious).toEqual([]);
    await app.close();
  });

  it("can perform operational actions (settings, maintenance, emergency stop/release, ticket actions)", async () => {
    const cfg = config({ TICKET_PEPPER: `pepper-${randomUUID()}` });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const headers = adminAgentHeaders(agent);
    const { requestTicket } = await import("../src/lib/tickets.js");
    const { randomTestIp } = await import("./helpers.js");
    const email = `agent-ops-${randomUUID()}@example.org`;
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (requested.kind !== "issued") throw new Error("unexpected outcome");

    const block = await app.inject({ method: "POST", url: `/api/admin/tickets/${requested.ticketId}/block`, payload: { reason: "agent ops test" }, headers });
    expect(block.statusCode).toBe(200);
    const unblock = await app.inject({ method: "POST", url: `/api/admin/tickets/${requested.ticketId}/unblock`, payload: { reason: "agent ops test" }, headers });
    expect(unblock.statusCode).toBe(200);

    const stop = await app.inject({ method: "POST", url: "/api/admin/emergency-stop", payload: { reason: "agent ops test" }, headers });
    expect(stop.statusCode).toBe(200);
    const release = await app.inject({ method: "POST", url: "/api/admin/emergency-stop/release", payload: { reason: "agent ops test" }, headers });
    expect(release.statusCode).toBe(200);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Owner und Agent nebeneinander (Auftrag E7-01e §2/§9)", () => {
  it("owner login still works unchanged next to an existing agent", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    await createTestAgent(db);
    const admin = await createTestAdmin(db, cfg);

    const { sessionCookie } = await adminLogin(app, admin);
    expect(sessionCookie).toBeTruthy();

    await app.close();
    await close();
  });

  it("audit entries carry the correct actor role for owner and agent actions", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const ownerReason = `owner actor role test ${randomUUID()}`;
    const agentReason = `agent actor role test ${randomUUID()}`;
    await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAINTENANCE_MESSAGE", value: "owner", reason: ownerReason }, headers });
    await app.inject({ method: "PATCH", url: "/api/admin/settings", payload: { key: "MAINTENANCE_MESSAGE", value: "agent", reason: agentReason }, headers: adminAgentHeaders(agent) });

    const auditRes = await app.inject({ method: "GET", url: "/api/admin/audit?limit=200", headers });
    const entries = auditRes.json().entries as Array<{ reason: string; actorRole: string; adminUserId: string }>;
    const ownerEntry = entries.find((e) => e.reason === ownerReason);
    const agentEntry = entries.find((e) => e.reason === agentReason);
    expect(ownerEntry?.actorRole).toBe("owner");
    expect(ownerEntry?.adminUserId).toBe(admin.adminUserId);
    expect(agentEntry?.actorRole).toBe("agent");
    expect(agentEntry?.adminUserId).toBe(agent.adminUserId);

    await app.close();
    await close();
  });

  it("the partial unique indexes reject a second owner or a second agent at the database level (not just application logic)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    await createTestAdmin(db, cfg);
    await createTestAgent(db);

    const secondOwner = await db
      .insert(adminUsers)
      .values({
        username: `admin-test-second-owner-${randomUUID()}`,
        role: "owner",
        authKind: "password_totp",
        passwordHash: "irrelevant-hash",
        totpSecretEncrypted: "irrelevant-secret",
      })
      .catch((error: unknown) => error);
    expect(pgErrorCode(secondOwner)).toBe("23505"); // unique_violation

    const secondAgent = await db
      .insert(adminUsers)
      .values({
        username: `admin-test-agent-second-${randomUUID()}`,
        role: "agent",
        authKind: "token",
        agentTokenHash: hashAdminToken(`second-agent-token-${randomUUID()}`),
      })
      .catch((error: unknown) => error);
    expect(pgErrorCode(secondAgent)).toBe("23505"); // unique_violation

    await close();
  });

  it("the role/auth_kind check constraint rejects an inconsistent row (e.g. owner without a password hash)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Kein bestehender owner darf im Weg stehen, sonst würde der partielle Unique-Index
    // (statt des hier zu prüfenden CHECK-Constraints) den Insert zuerst ablehnen - eigenes,
    // eindeutig als Test erkennbares Präfix, kein pauschales admin_users-Löschen.
    await db.delete(adminUsers).where(eq(adminUsers.username, "admin-test-inconsistent"));
    await db.delete(adminUsers).where(and(eq(adminUsers.role, "owner"), like(adminUsers.username, "admin-test-%")));

    const inconsistent = await db
      .insert(adminUsers)
      .values({
        username: "admin-test-inconsistent",
        role: "owner",
        authKind: "password_totp",
        passwordHash: null,
        totpSecretEncrypted: "irrelevant-secret",
      })
      .catch((error: unknown) => error);
    expect(pgErrorCode(inconsistent)).toBe("23514"); // check_violation

    await close();
  });
});
