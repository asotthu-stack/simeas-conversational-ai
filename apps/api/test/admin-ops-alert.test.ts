import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { runtimeSettings } from "../src/db/schema.js";
import type { MailMessage, MailTransport } from "../src/lib/mail.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, createTestAgent, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ops-Alarm-Tests (Auftrag E12-04c §3) werden übersprungen.");
}

afterAll(async () => {
  if (!realDatabaseUrl) return;
  const { db, close } = createDbClient(realDatabaseUrl);
  await resetRuntimeSettings(db);
  await close();
});

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

function recordingTransport(): MailTransport & { messages: MailMessage[] } {
  const messages: MailMessage[] = [];
  return {
    messages,
    async sendMail(message: MailMessage) {
      messages.push(message);
      return { messageId: "test" };
    },
  };
}

describe.skipIf(!realDatabaseUrl)("POST /api/admin/ops/alert (Auftrag E12-04c §3)", () => {
  it("rejects an invalid body with 400", async () => {
    const app = await buildServer(config());
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);

    const res = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [] }, headers: adminAgentHeaders(agent) });
    expect(res.statusCode).toBe(400);

    await app.close();
    await close();
  });

  it("sends no mail for the very first observed 'ok' status of a check key (no false alarm at setup)", async () => {
    const key = `check-${randomUUID()}`;
    const mail = recordingTransport();
    const app = await buildServer(config({ OPS_ALERT_EMAIL: "ops@example.com" }), { mailTransport: mail });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/ops/alert",
      payload: { checks: [{ key, status: "ok", message: "alles gut" }] },
      headers: adminAgentHeaders(agent),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, mailed: false });
    expect(mail.messages).toHaveLength(0);

    await app.close();
    await close();
  });

  it("mails on a transition ok -> warn, not again on a repeated warn, and mails on the de-escalation warn -> ok", async () => {
    const key = `check-${randomUUID()}`;
    const mail = recordingTransport();
    const app = await buildServer(config({ OPS_ALERT_EMAIL: "ops@example.com" }), { mailTransport: mail });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const headers = adminAgentHeaders(agent);

    await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "ok", message: "init" }] }, headers });
    expect(mail.messages).toHaveLength(0);

    const warnRes = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "warn", message: "Plattenplatz 82%" }] }, headers });
    expect(warnRes.json().mailed).toBe(true);
    expect(mail.messages).toHaveLength(1);
    expect(mail.messages[0]!.text).toContain("Plattenplatz 82%");

    const repeatRes = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "warn", message: "Plattenplatz 83%" }] }, headers });
    expect(repeatRes.json().mailed).toBe(false);
    expect(mail.messages).toHaveLength(1);

    const okRes = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "ok", message: "wieder frei" }] }, headers });
    expect(okRes.json().mailed).toBe(true);
    expect(mail.messages).toHaveLength(2);
    expect(mail.messages[1]!.text).toContain("wieder frei");

    await app.close();
    await close();
  });

  it("repeats a critical mail at most once per 24h even without a status change", async () => {
    const key = `check-${randomUUID()}`;
    const mail = recordingTransport();
    const app = await buildServer(config({ OPS_ALERT_EMAIL: "ops@example.com" }), { mailTransport: mail });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);
    const headers = adminAgentHeaders(agent);

    const first = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "crit", message: "Postgres down" }] }, headers });
    expect(first.json().mailed).toBe(true);
    expect(mail.messages).toHaveLength(1);

    const soon = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "crit", message: "Postgres down" }] }, headers });
    expect(soon.json().mailed).toBe(false);
    expect(mail.messages).toHaveLength(1);

    // Simuliert einen Lauf > 24h nach der letzten Mail (ohne Zustandswechsel) - Wiederholungsmail erwartet.
    const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, "OPS_ALERT_STATE")).limit(1);
    const state = row!.value as Record<string, { status: string; lastNotifiedStatus: string | null; lastNotifiedAt: string | null }>;
    state[key]!.lastNotifiedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await db.update(runtimeSettings).set({ value: state }).where(eq(runtimeSettings.key, "OPS_ALERT_STATE"));

    const later = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key, status: "crit", message: "Postgres down" }] }, headers });
    expect(later.json().mailed).toBe(true);
    expect(mail.messages).toHaveLength(2);

    await app.close();
    await close();
  });

  it("without OPS_ALERT_EMAIL only logs, never attempts to mail", async () => {
    const key = `check-${randomUUID()}`;
    const mail = recordingTransport();
    const app = await buildServer(config(), { mailTransport: mail });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agent = await createTestAgent(db);

    const res = await app.inject({
      method: "POST",
      url: "/api/admin/ops/alert",
      payload: { checks: [{ key, status: "crit", message: "n8n nicht erreichbar" }] },
      headers: adminAgentHeaders(agent),
    });
    expect(res.json()).toMatchObject({ ok: true, mailed: false });
    expect(mail.messages).toHaveLength(0);

    await app.close();
    await close();
  });

  it("rejects without loopback/agent token like every other admin route", async () => {
    const app = await buildServer(config());
    const res = await app.inject({ method: "POST", url: "/api/admin/ops/alert", payload: { checks: [{ key: "x", status: "ok", message: "m" }] } });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
