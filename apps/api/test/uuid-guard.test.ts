import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { isUuid } from "../src/lib/uuid-guard.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Teil der UUID-Guard-Tests (Auftrag E13-01 §1) wird übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

describe("isUuid", () => {
  it("accepts a syntactically valid UUID", () => {
    expect(isUuid(randomUUID())).toBe(true);
    expect(isUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
  });

  it("rejects non-UUID path segments (Auftrag E13-01 §1: Scanner-Pfade wie /api/session/properties)", () => {
    expect(isUuid("foobar")).toBe(false);
    expect(isUuid("properties")).toBe(false);
    expect(isUuid("active")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(isUuid("123e4567-e89b-12d3-a456-42661417400")).toBe(false); // zu kurz
  });
});

/**
 * Auftrag E13-01 §1: eine syntaktisch ungültige UUID in einem Sitzungs-Pfadparameter darf nie
 * eine Datenbankabfrage auslösen (sonst `DrizzleQueryError ... invalid input syntax for type
 * uuid` -> 500). Alle Routen hier laufen ohne echte Datenbank (der Guard greift, bevor irgendein
 * `db.select(...)` ausgeführt wird) - dieselbe Fehlerform wie bei einer gültigen, aber
 * unbekannten Sitzungs-UUID.
 */
describe("ungültige Session-UUID in Pfadparametern -> definierter Fehler statt 500 (kein DB-Zugriff nötig)", () => {
  it("GET /api/session/:id -> 404 not_found (wie eine unbekannte, aber gültige UUID)", async () => {
    const app = await buildServer(config({ DATABASE_URL: "postgres://invalid" }));
    for (const id of ["foobar", "properties"]) {
      const response = await app.inject({ method: "GET", url: `/api/session/${id}` });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: { code: "not_found", message: "Sitzung nicht gefunden." } });
    }
    await app.close();
  });

  it.each([
    ["POST", "/api/session/foobar/end"],
    ["POST", "/api/session/foobar/consent"],
    ["POST", "/api/session/foobar/client-events"],
    ["POST", "/api/session/foobar/reconnect"],
    ["GET", "/api/session/foobar/events?token=irrelevant"],
    ["POST", "/api/session/foobar/role"],
    ["GET", "/api/session/foobar/role"],
    ["POST", "/api/session/foobar/shop/customer"],
    ["GET", "/api/session/foobar/shop/state"],
    ["POST", "/api/session/foobar/shop/pay"],
    ["POST", "/api/session/foobar/shop/order/modify"],
    ["POST", "/api/session/foobar/shop/order/cancel"],
    ["GET", "/api/session/foobar/hotel/state"],
    ["GET", "/api/session/foobar/emotive/state"],
    ["POST", "/api/session/foobar/emotive/feedback"],
    ["GET", "/api/session/foobar/support/state"],
    ["POST", "/api/session/foobar/techsupport/relocate-node"],
    ["GET", "/api/session/foobar/techsupport/state"],
  ])("%s %s -> 401 unauthorized (wie eine unbekannte, aber gültige UUID)", async (method, url) => {
    const app = await buildServer(config({ DATABASE_URL: "postgres://invalid" }));
    const response = await app.inject({ method: method as "GET" | "POST", url, headers: { authorization: "Bearer irrelevant" } });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Sitzungstoken ungültig." } });
    await app.close();
  });

  it("GET /api/session/foobar/techsupport/state ohne Token bleibt unverändert bei 401 (kein 500) - jetzt mit \"ungültig\" statt \"fehlt\", da der UUID-Guard vor der Token-Prüfung greift", async () => {
    const app = await buildServer(config({ DATABASE_URL: "postgres://invalid" }));
    const response = await app.inject({ method: "GET", url: "/api/session/foobar/techsupport/state" });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("ungültige UUID in Admin-Pfadparametern -> 404 statt 500 (Auftrag E13-01 §1)", () => {
  it.each([
    ["GET /api/admin/sessions/active (Scanner-Pfad, landet unter /api/admin/sessions/:id)", "GET", "/api/admin/sessions/active", "Sitzung nicht gefunden."],
    ["GET /api/admin/sessions/:id/data", "GET", "/api/admin/sessions/foobar/data", "Sitzung nicht gefunden."],
    ["GET /api/admin/tickets/:id", "GET", "/api/admin/tickets/foobar", "Ticket nicht gefunden."],
    ["GET /api/admin/analysis/jobs/:id", "GET", "/api/admin/analysis/jobs/foobar", "Analyseauftrag nicht gefunden."],
    ["GET /api/admin/versions/:id", "GET", "/api/admin/versions/foobar", "Version nicht gefunden."],
    ["GET /api/admin/findings/:id", "GET", "/api/admin/findings/foobar", "Befund nicht gefunden."],
    ["GET /api/admin/sessions/:id/transcript", "GET", "/api/admin/sessions/foobar/transcript", "Sitzung nicht gefunden."],
  ] as const)("%s mit ungültiger UUID -> 404 %s", async (_label, method, url, message) => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const response = await app.inject({ method, url, headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: { code: "not_found", message } });
    await close();
    await app.close();
  });
});
