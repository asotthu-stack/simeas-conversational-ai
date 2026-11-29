import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoles, sessionEvents, sessions } from "../src/db/schema.js";
import { selectRoleForSession } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Technik-Sitzungsrouten-Tests (Auftrag E8-05 §4) werden übersprungen.");
}

type TestDb = ReturnType<typeof createDbClient>["db"];

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
}

async function insertRole(db: TestDb, devices: unknown): Promise<string> {
  const id = `TS-VITEST-${randomUUID()}`;
  await db.insert(demoRoles).values({ id, scenario: "techsupport", displayName: "Test-Rolle", summary: "Testfall", contact: "vitest@example.com", seed: { visibleIds: [id], contractRef: "TS-KVITEST", devices } });
  return id;
}

async function insertSession(db: TestDb, overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<{ id: string; token: string }> {
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "techsupport",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
      t0Date: "2026-01-05",
      ...overrides,
    })
    .returning({ id: sessions.id });
  return { id: row.id, token };
}

describe.skipIf(!realDatabaseUrl)("POST /api/session/:id/techsupport/relocate-node (Auftrag E8-05 §4)", () => {
  it("relocates the node with SIM-W01 and records a visitor-actor WorkflowEvent, not a tool success", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const roleId = await insertRole(db, [{ deviceId: "N1-RELOC1", kind: "node_n1", status: "online", location: "Arbeitszimmer", signalLevel: 18, knownIssue: "SIM-W01" }]);
    const session = await insertSession(db);
    const roleResult = await selectRoleForSession(db, session.id, "techsupport", roleId);
    if (!roleResult.ok) throw new Error("Rollenwahl fehlgeschlagen");

    const response = await app.inject({ method: "POST", url: `/api/session/${session.id}/techsupport/relocate-node`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { ok: boolean; device: { signalLevel: number } };
    expect(body.ok).toBe(true);
    expect(body.device.signalLevel).toBe(72);

    const events = await db.select().from(sessionEvents).where(and(eq(sessionEvents.sessionId, session.id), eq(sessionEvents.stepId, "tech_visitor_relocate")));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("succeeded");
    expect(events[0].display).toMatchObject({ actor: "visitor" });

    await app.close();
    await close();
  });

  it("answers 409 not_applicable when no device currently shows SIM-W01", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const roleId = await insertRole(db, [{ deviceId: "N1-RELOC2", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const session = await insertSession(db);
    const roleResult = await selectRoleForSession(db, session.id, "techsupport", roleId);
    if (!roleResult.ok) throw new Error("Rollenwahl fehlgeschlagen");

    const response = await app.inject({ method: "POST", url: `/api/session/${session.id}/techsupport/relocate-node`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(409);

    await app.close();
    await close();
  });

  it("requires an active session (rejects an already-ended session with 401)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db, { state: "ended", endedAt: new Date() });

    const response = await app.inject({ method: "POST", url: `/api/session/${session.id}/techsupport/relocate-node`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(401);

    await app.close();
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("GET /api/session/:id/techsupport/state (Auftrag E8-05 §4)", () => {
  it("returns an empty state before a role is selected", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/techsupport/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ role: null, devices: [], diagnosisState: "unexamined" });

    await app.close();
    await close();
  });

  it("stays readable after the session has ended (Auftrag E8-05 §4: im Nachgespräch weiterhin lesbar)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const roleId = await insertRole(db, [{ deviceId: "H1-STATE1", kind: "hub_h1", status: "online" }]);
    const session = await insertSession(db);
    const roleResult = await selectRoleForSession(db, session.id, "techsupport", roleId);
    if (!roleResult.ok) throw new Error("Rollenwahl fehlgeschlagen");

    await db.update(sessions).set({ state: "ended", endedAt: new Date() }).where(eq(sessions.id, session.id));

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/techsupport/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { devices: Array<{ deviceId: string }> };
    expect(body.devices).toHaveLength(1);

    await app.close();
    await close();
  });

  it("rejects an unknown or mismatched token with 401", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const session = await insertSession(db);

    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/techsupport/state`, headers: { authorization: "Bearer wrong-token" } });
    expect(response.statusCode).toBe(401);

    await app.close();
    await close();
  });
});
