import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoleInstances, demoRoles, sessions } from "../src/db/schema.js";
import { expireRetainedData } from "../src/lib/retention.js";
import { expireRoleInstances, selectRoleForSession, tightenRoleInstanceRetention } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Rolleninstanz-Fristen-Tests (Auftrag E8-01 §3) werden übersprungen.");
}

async function insertRole(db: ReturnType<typeof createDbClient>["db"]): Promise<string> {
  const id = `SV-RETENTION-${randomUUID().slice(0, 8)}`;
  await db.insert(demoRoles).values({ id, scenario: "support", displayName: "Testrolle", summary: "Kurzanliegen", contact: "lea.sommer@example.com", seed: { fixture: true } });
  return id;
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], reservedUntil: Date): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "support",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil,
      t0Date: "2026-01-05",
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("Rolleninstanz-Bereinigung (Auftrag E8-01 §3)", () => {
  it("sets delete_after to reservedUntil + 24h when a role is selected", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const reservedUntil = new Date(Date.now() + 900_000);
    const sessionId = await insertSession(db, reservedUntil);

    const result = await selectRoleForSession(db, sessionId, "support", roleId);
    expect(result.ok).toBe(true);

    const [instance] = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    const expected = new Date(reservedUntil.getTime() + 24 * 60 * 60 * 1000);
    expect(Math.abs(instance.deleteAfter.getTime() - expected.getTime())).toBeLessThan(1000);

    await close();
  });

  it("tightenRoleInstanceRetention shortens delete_after to the actual end time + 24h, never lengthens it", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const reservedUntil = new Date(Date.now() + 900_000);
    const sessionId = await insertSession(db, reservedUntil);
    await selectRoleForSession(db, sessionId, "support", roleId);

    const endedAt = new Date();
    await tightenRoleInstanceRetention(db, sessionId, endedAt);

    const [instance] = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    const expected = new Date(endedAt.getTime() + 24 * 60 * 60 * 1000);
    expect(Math.abs(instance.deleteAfter.getTime() - expected.getTime())).toBeLessThan(1000);
    expect(instance.deleteAfter.getTime()).toBeLessThan(reservedUntil.getTime() + 24 * 60 * 60 * 1000);

    // Ein zweiter Aufruf mit einem SPÄTEREN Zeitpunkt darf die bereits verkürzte Frist nicht
    // wieder verlängern (nur Verkürzung, nie Verlängerung).
    await tightenRoleInstanceRetention(db, sessionId, new Date(endedAt.getTime() + 60_000));
    const [instanceAfter] = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    expect(instanceAfter.deleteAfter.getTime()).toBe(instance.deleteAfter.getTime());

    await close();
  });

  it("expireRoleInstances deletes rows whose delete_after has passed, and leaves fresh ones alone", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const expiredSession = await insertSession(db, new Date(Date.now() + 900_000));
    const freshSession = await insertSession(db, new Date(Date.now() + 900_000));
    await selectRoleForSession(db, expiredSession, "support", roleId);
    await selectRoleForSession(db, freshSession, "support", roleId);
    await db.update(demoRoleInstances).set({ deleteAfter: new Date(Date.now() - 1000) }).where(eq(demoRoleInstances.sessionId, expiredSession));

    const count = await expireRoleInstances(db);
    expect(count).toBeGreaterThanOrEqual(1);

    const remainingExpired = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, expiredSession));
    const remainingFresh = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, freshSession));
    expect(remainingExpired).toHaveLength(0);
    expect(remainingFresh).toHaveLength(1);

    await close();
  });

  it("is wired into the shared retention reaper (expireRetainedData) and reported with a count", async () => {
    const cfg = testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const sessionId = await insertSession(db, new Date(Date.now() + 900_000));
    await selectRoleForSession(db, sessionId, "support", roleId);
    await db.update(demoRoleInstances).set({ deleteAfter: new Date(Date.now() - 1000) }).where(eq(demoRoleInstances.sessionId, sessionId));

    const result = await expireRetainedData(db, cfg);
    expect(result.roleInstancesPurged).toBeGreaterThanOrEqual(1);

    const remaining = await db.select().from(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    expect(remaining).toHaveLength(0);

    await close();
  });
});
