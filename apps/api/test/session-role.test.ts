import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoleInstances, demoRoles, sessions } from "../src/db/schema.js";
import { markSessionWriteAction } from "../src/lib/roles.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, setScenariosEnabled, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Rollenwahl-Tests (Auftrag E8-01 §2) werden übersprungen.");
}

function config() {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    TEST_ACCESS_CODE: `code-${randomUUID()}`,
    ELEVENLABS_API_KEY: "xi-test-key",
    ELEVENLABS_AGENT_ID_SUPPORT: "agent_support_test",
    ELEVENLABS_AGENT_ID_HOTEL: "agent_hotel_test",
  });
}

async function insertRole(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof demoRoles.$inferInsert> = {}): Promise<string> {
  const id = overrides.id ?? `SV-TEST-${randomUUID().slice(0, 8)}`;
  await db.insert(demoRoles).values({
    id,
    scenario: "support",
    displayName: "Testrolle",
    summary: "Kurzanliegen für die Startkarte",
    contact: "lea.sommer@example.com",
    seed: { orders: [{ ref: "SV-O101", status: "confirmed" }] },
    ...overrides,
  });
  return id;
}

async function startSession(app: Awaited<ReturnType<typeof buildServer>>, db: ReturnType<typeof createDbClient>["db"], cfg: ReturnType<typeof config>) {
  // Auftrag E8-01 §1: SCENARIOS_ENABLED schaltet "support" nicht standardmäßig frei.
  await setScenariosEnabled(db, { support: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ token: "conv-token", conversation_id: `conv_${randomUUID()}` }), { status: 200 })),
  );
  const response = await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "support", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: randomTestIp() });
  const body = response.json() as { sessionId: string; sessionToken: string };
  vi.unstubAllGlobals();
  return body;
}

describe.skipIf(!realDatabaseUrl)("POST/GET /api/session/:id/role (Auftrag E8-01 §2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("selects a role belonging to the session's scenario and instantiates a role instance copy of its seed", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const app = await buildServer(cfg);
    const { sessionId, sessionToken } = await startSession(app, db, cfg);

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/role`, payload: { roleId }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, role: { id: roleId, scenario: "support", displayName: "Testrolle", contact: "lea.sommer@example.com" } });

    const getResponse = await app.inject({ method: "GET", url: `/api/session/${sessionId}/role`, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(getResponse.json()).toEqual({ role: { id: roleId, scenario: "support", displayName: "Testrolle", summary: "Kurzanliegen für die Startkarte", contact: "lea.sommer@example.com" }, locked: false });

    const [instance] = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    expect(instance).toBeDefined();
    expect(instance.roleId).toBe(roleId);
    expect(instance.data).toEqual({ orders: [{ ref: "SV-O101", status: "confirmed" }] });

    await app.close();
    await close();
  });

  it("rejects a role belonging to a different scenario with 404 role_not_found (no data disclosure)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const hotelRoleId = await insertRole(db, { id: `HT-TEST-${randomUUID().slice(0, 8)}`, scenario: "hotel" });
    const app = await buildServer(cfg);
    const { sessionId, sessionToken } = await startSession(app, db, cfg);

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/role`, payload: { roleId: hotelRoleId }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("role_not_found");

    await app.close();
    await close();
  });

  it("rejects an unknown roleId with 404 role_not_found", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const { sessionId, sessionToken } = await startSession(app, db, cfg);

    const response = await app.inject({ method: "POST", url: `/api/session/${sessionId}/role`, payload: { roleId: "does-not-exist" }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(response.statusCode).toBe(404);

    await app.close();
    await close();
  });

  it("rejects a role change after the session's first write action with 409 role_locked", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleA = await insertRole(db);
    const roleB = await insertRole(db);
    const app = await buildServer(cfg);
    const { sessionId, sessionToken } = await startSession(app, db, cfg);

    const first = await app.inject({ method: "POST", url: `/api/session/${sessionId}/role`, payload: { roleId: roleA }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(first.statusCode).toBe(200);

    // Simuliert die erste Schreibaktion der Sitzung (in der Praxis z. B. commitAppointment).
    await markSessionWriteAction(db, sessionId);

    const second = await app.inject({ method: "POST", url: `/api/session/${sessionId}/role`, payload: { roleId: roleB }, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("role_locked");

    const getResponse = await app.inject({ method: "GET", url: `/api/session/${sessionId}/role`, headers: { authorization: `Bearer ${sessionToken}` } });
    expect(getResponse.json()).toMatchObject({ locked: true, role: { id: roleA } });

    await app.close();
    await close();
  });

  it("rejects a missing/invalid session token with 401", async () => {
    const cfg = config();
    const app = await buildServer(cfg);
    const response = await app.inject({ method: "POST", url: `/api/session/${randomUUID()}/role`, payload: { roleId: "whatever" } });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("markSessionWriteAction is idempotent - a second call does not move an already-set lock timestamp", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const [row] = await db
      .insert(sessions)
      .values({
        env: "test",
        scenario: "support",
        mode: "dry",
        state: "active",
        sessionTokenHash: "x".repeat(64),
        budgetSeconds: 900,
        reservedUntil: new Date(Date.now() + 900_000),
      })
      .returning({ id: sessions.id });

    await markSessionWriteAction(db, row.id);
    const [after1] = await db.select({ roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, row.id));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await markSessionWriteAction(db, row.id);
    const [after2] = await db.select({ roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, row.id));

    expect(after1.roleLockedAt).not.toBeNull();
    expect(after2.roleLockedAt?.getTime()).toBe(after1.roleLockedAt?.getTime());

    await close();
  });
});
