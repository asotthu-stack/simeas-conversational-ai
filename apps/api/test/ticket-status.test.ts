import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { tickets } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { redeemTicket, requestTicket } from "../src/lib/tickets.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ticket-Status-Tests (Auftrag E6-02 §3) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, TICKET_PEPPER: `pepper-${randomUUID()}`, ...overrides });
}

function uniqueEmail(): string {
  return `visitor-${randomUUID()}@example.org`;
}

describe.skipIf(!realDatabaseUrl)("GET /api/ticket/status (Auftrag E6-02 §3)", () => {
  it("rejects a missing Authorization header with 401", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/ticket/status" });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
    await app.close();
  });

  it("rejects an unknown ticket token with 401", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "GET", url: "/api/ticket/status", headers: { authorization: "Bearer not-a-real-token" } });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("ticket_invalid");
    await app.close();
  });

  it("reports the remaining budget for a freshly redeemed ticket", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_BUDGET_SECONDS: 900 });
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");
    const redeemed = await redeemTicket(db, cfg, { emailRaw: email, code: requested.code, ip: randomTestIp() });
    expect(redeemed.kind).toBe("ok");
    if (redeemed.kind !== "ok") throw new Error("unreachable");

    const response = await app.inject({ method: "GET", url: "/api/ticket/status", headers: { authorization: `Bearer ${redeemed.ticketToken}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.state).toBe("issued");
    expect(body.budgetRemainingSeconds).toBe(900);
    expect(body.expiresAt).toBe(redeemed.expiresAt.toISOString());

    await close();
    await app.close();
  });

  it("reports state expired and zero budget once expiresAt has passed, even before the reaper runs", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const app = await buildServer(cfg);
    const email = uniqueEmail();
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    expect(requested.kind).toBe("issued");
    if (requested.kind !== "issued") throw new Error("unreachable");
    const redeemed = await redeemTicket(db, cfg, { emailRaw: email, code: requested.code, ip: randomTestIp() });
    expect(redeemed.kind).toBe("ok");
    if (redeemed.kind !== "ok") throw new Error("unreachable");

    await db.update(tickets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tickets.id, requested.ticketId));

    const response = await app.inject({ method: "GET", url: "/api/ticket/status", headers: { authorization: `Bearer ${redeemed.ticketToken}` } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.state).toBe("expired");
    expect(body.budgetRemainingSeconds).toBe(0);

    await close();
    await app.close();
  });
});
