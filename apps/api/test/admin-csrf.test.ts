import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-CSRF-Tests (Auftrag E7-01 §1) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

describe.skipIf(!realDatabaseUrl)("CSRF-Schutz für zustandsändernde Admin-Routen (Auftrag E7-01 §1)", () => {
  it("rejects a settings PATCH with a valid session cookie but no x-simeas-csrf header (403)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { sessionCookie } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "x", reason: "csrf test missing header" },
      headers: { origin: "http://localhost:5173", cookie: `simeas_admin=${sessionCookie}` },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("forbidden");

    await app.close();
    await close();
  });

  it("rejects a settings PATCH from a foreign Origin, even with a valid session and CSRF token (403)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "x", reason: "csrf test foreign origin" },
      headers: { ...headers, origin: "https://evil.example.org" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("forbidden");

    await app.close();
    await close();
  });

  it("rejects a mismatched CSRF header value even if the cookie is present (403)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "x", reason: "csrf test wrong token" },
      headers: { ...headers, "x-simeas-csrf": "not-the-real-token" },
    });

    expect(response.statusCode).toBe(403);

    await app.close();
    await close();
  });

  it("rejects a login attempt from a foreign Origin (403, before any credential is checked)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/login",
      payload: { username: "irrelevant", password: "irrelevant" },
      headers: { origin: "https://evil.example.org" },
    });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it("rejects a login attempt with no Origin/Referer header at all (403)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/login",
      payload: { username: "irrelevant", password: "irrelevant" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("forbidden");
    await app.close();
  });

  // Nachbesserung E7-01c (Befund 1): PUBLIC_BASE_URL_TEST (config.ts) überschreibt
  // PUBLIC_BASE_URL zentral beim Konfigurationsladen - verifyOrigin liest weiterhin nur
  // config.PUBLIC_BASE_URL, hier direkt auf die Testadresse gesetzt (testConfig() ruft
  // loadConfig() nicht auf, siehe helpers.ts). Reproduziert den PM-Befund: Origin
  // "https://test.simeas.org" muss akzeptiert werden, falsche Zugangsdaten liefern dann
  // 401 (nicht mehr 403), ein fremder Origin bleibt weiterhin 403.
  it("accepts the configured test Origin (https://test.simeas.org) and reports 401 for wrong credentials, not 403", async () => {
    const app = await buildServer(config({ PUBLIC_BASE_URL: "https://test.simeas.org" }));
    const wrongCredentials = await app.inject({
      method: "POST",
      url: "/api/admin/login",
      payload: { username: "does-not-exist", password: "whatever" },
      headers: { origin: "https://test.simeas.org" },
    });
    expect(wrongCredentials.statusCode).toBe(401);
    expect(wrongCredentials.json().error.code).toBe("invalid_credentials");

    const foreignOrigin = await app.inject({
      method: "POST",
      url: "/api/admin/login",
      payload: { username: "does-not-exist", password: "whatever" },
      headers: { origin: "https://simeas.org" },
    });
    expect(foreignOrigin.statusCode).toBe(403);

    await app.close();
  });

  it("accepts a settings PATCH with a matching cookie, header, and correct Origin", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/admin/settings",
      payload: { key: "MAINTENANCE_MESSAGE", value: "ok", reason: "csrf test valid request" },
      headers,
    });

    expect(response.statusCode).toBe(200);

    await app.close();
    await close();
  });
});
