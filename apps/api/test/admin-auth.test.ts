import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminSessions, adminUsers } from "../src/db/schema.js";
import { unlockAdminAccount } from "../src/lib/admin/accounts.js";
import { generateTotpCode } from "../src/lib/admin/totp.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Login-Tests (Auftrag E7-01 §1) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

describe.skipIf(!realDatabaseUrl)("Admin-Login-Kette (Auftrag E7-01 §1)", () => {
  it("responds 503 not_configured when ADMIN_TOTP_KEY is missing", async () => {
    const app = await buildServer(config({ ADMIN_TOTP_KEY: undefined }));
    const response = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: "x", password: "y" }, headers: { origin: "http://localhost:5173" } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("not_configured");
    await app.close();
  });

  it("rejects a wrong password with a generic error (no user-existence hint)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);

    const wrongPasswordRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: "totally-wrong" }, headers: { origin: "http://localhost:5173" } });
    const unknownUserRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: "does-not-exist", password: "whatever" }, headers: { origin: "http://localhost:5173" } });

    expect(wrongPasswordRes.statusCode).toBe(401);
    expect(unknownUserRes.statusCode).toBe(401);
    expect(wrongPasswordRes.json().error.code).toBe(unknownUserRes.json().error.code);
    expect(wrongPasswordRes.json().error.message).toBe(unknownUserRes.json().error.message);

    await app.close();
    await close();
  });

  it("rejects a wrong TOTP code", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);

    const loginRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
    const { pendingToken } = loginRes.json() as { pendingToken: string };
    const totpRes = await app.inject({ method: "POST", url: "/api/admin/login/totp", payload: { pendingToken, code: "000000" }, headers: { origin: "http://localhost:5173" } });

    expect(totpRes.statusCode).toBe(401);
    expect(totpRes.json().error.code).toBe("invalid_credentials");

    await app.close();
    await close();
  });

  it("rejects reusing the same TOTP code twice (RFC 6238 replay protection)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);

    const login1 = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
    const pending1 = (login1.json() as { pendingToken: string }).pendingToken;
    const code = generateTotpCode(admin.totpSecret);
    const first = await app.inject({ method: "POST", url: "/api/admin/login/totp", payload: { pendingToken: pending1, code }, headers: { origin: "http://localhost:5173" } });
    expect(first.statusCode).toBe(200);

    const login2 = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
    const pending2 = (login2.json() as { pendingToken: string }).pendingToken;
    const second = await app.inject({ method: "POST", url: "/api/admin/login/totp", payload: { pendingToken: pending2, code }, headers: { origin: "http://localhost:5173" } });
    expect(second.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("accepts a recovery code exactly once", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const recoveryCode = admin.recoveryCodes[0];

    async function attemptRecoveryLogin() {
      const loginRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
      const { pendingToken } = loginRes.json() as { pendingToken: string };
      return app.inject({ method: "POST", url: "/api/admin/login/totp", payload: { pendingToken, recoveryCode }, headers: { origin: "http://localhost:5173" } });
    }

    const first = await attemptRecoveryLogin();
    expect(first.statusCode).toBe(200);
    const second = await attemptRecoveryLogin();
    expect(second.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("locks the account after 5 failed attempts for 15 minutes, and admin:unlock lifts it", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);

    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: "wrong" }, headers: { origin: "http://localhost:5173" } });
      expect(res.statusCode).toBe(401);
    }

    // Sixth attempt with the CORRECT password still fails (locked).
    const stillLocked = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
    expect(stillLocked.statusCode).toBe(401);

    const [row] = await db.select({ lockedUntil: adminUsers.lockedUntil }).from(adminUsers).where(eq(adminUsers.id, admin.adminUserId)).limit(1);
    expect(row?.lockedUntil).not.toBeNull();

    await unlockAdminAccount(db, admin.adminUserId);
    const afterUnlock = await adminLogin(app, admin);
    expect(afterUnlock.sessionCookie).toBeTruthy();

    await app.close();
    await close();
  });

  it("rejects an expired admin session (absolute 12h TTL)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { sessionCookie, headers } = await adminLogin(app, admin);
    const { hashAdminToken } = await import("../src/lib/admin/session.js");

    await db.update(adminSessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(adminSessions.tokenHash, hashAdminToken(sessionCookie)));

    const meRes = await app.inject({ method: "GET", url: "/api/admin/me", headers });
    expect(meRes.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("rejects an idle admin session (30min without activity)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { sessionCookie, headers } = await adminLogin(app, admin);
    const { hashAdminToken } = await import("../src/lib/admin/session.js");

    await db.update(adminSessions).set({ lastSeenAt: new Date(Date.now() - 31 * 60 * 1000) }).where(eq(adminSessions.tokenHash, hashAdminToken(sessionCookie)));

    const meRes = await app.inject({ method: "GET", url: "/api/admin/me", headers });
    expect(meRes.statusCode).toBe(401);

    await app.close();
    await close();
  });

  it("a valid login sets both the session cookie and the CSRF cookie with the expected flags", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);

    const loginRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin: "http://localhost:5173" } });
    const { pendingToken } = loginRes.json() as { pendingToken: string };
    const totpRes = await app.inject({ method: "POST", url: "/api/admin/login/totp", payload: { pendingToken, code: generateTotpCode(admin.totpSecret) }, headers: { origin: "http://localhost:5173" } });

    const sessionCookie = totpRes.cookies.find((c) => c.name === "simeas_admin");
    const csrfCookie = totpRes.cookies.find((c) => c.name === "simeas_admin_csrf");
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Strict");
    expect(sessionCookie?.path).toBe("/api/admin");
    expect(csrfCookie?.httpOnly).toBeFalsy();
    expect(csrfCookie?.sameSite).toBe("Strict");
    // Auftrag E7-02 Befund: Path=/ (nicht /api/admin), sonst wäre das Cookie für die
    // SPA unter /admin nie über document.cookie lesbar (browserseitig empirisch geprüft).
    expect(csrfCookie?.path).toBe("/");

    await app.close();
    await close();
  });
});
