import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { sessions, ticketEvents, tickets } from "../src/db/schema.js";
import { expireStaleTickets, settleTicketConsumption } from "../src/lib/tickets.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ticket-Ablauf-Reaper-Tests (Auftrag E6-03 §3) werden übersprungen.");
}

describe.skipIf(!realDatabaseUrl)("expireStaleTickets / Ticket-Ablauf-Reaper (Auftrag E6-03 §3)", () => {
  const { db, close } = createDbClient(realDatabaseUrl ?? "postgres://invalid");
  afterAll(async () => {
    await close();
  });

  async function insertTicket(overrides: Partial<typeof tickets.$inferInsert> = {}): Promise<string> {
    const [row] = await db
      .insert(tickets)
      .values({
        emailNormalized: `reaper-${randomUUID()}@example.org`,
        emailDisplay: `reaper-${randomUUID()}@example.org`,
        codeHash: `dummy-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        budgetSeconds: 900,
        state: "issued",
        ...overrides,
      })
      .returning({ id: tickets.id });
    return row.id;
  }

  it("moves expired issued/active tickets to state expired, and leaves still-valid tickets untouched", async () => {
    const expiredIssued = await insertTicket({ state: "issued", expiresAt: new Date(Date.now() - 1000) });
    const expiredActive = await insertTicket({ state: "active", expiresAt: new Date(Date.now() - 1000) });
    const stillValid = await insertTicket({ state: "issued", expiresAt: new Date(Date.now() + 3_600_000) });
    // Bereits terminale Zustände bleiben unverändert, auch wenn sie zufällig "abgelaufen" sind.
    const alreadyExhausted = await insertTicket({ state: "exhausted", expiresAt: new Date(Date.now() - 1000) });

    const count = await expireStaleTickets(db);
    expect(count).toBeGreaterThanOrEqual(2);

    const rows = await db
      .select({ id: tickets.id, state: tickets.state })
      .from(tickets)
      .where(eq(tickets.id, expiredIssued));
    expect(rows[0]?.state).toBe("expired");

    const [activeRow] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, expiredActive));
    expect(activeRow?.state).toBe("expired");

    const [validRow] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, stillValid));
    expect(validRow?.state).toBe("issued");

    const [exhaustedRow] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, alreadyExhausted));
    expect(exhaustedRow?.state).toBe("exhausted");
  });

  it("lets a session of an already-expired ticket finish and settle its budget (Konzept §5 Auslegungsregel)", async () => {
    // Simuliert Auftrag E6-03 §3: das Ticket ist während einer noch laufenden Sitzung
    // abgelaufen (der 30s-Reaper hat expires_at<=now bereits auf "expired" gesetzt), die
    // Sitzung selbst darf ihr reserviertes Budget trotzdem zu Ende führen - Abrechnung
    // muss weiterhin greifen, der Ticketzustand darf dabei nicht auf "issued" zurückspringen.
    const ticketId = await insertTicket({ state: "active", expiresAt: new Date(Date.now() - 1000), budgetSeconds: 900, consumedSeconds: 0 });

    const reaped = await expireStaleTickets(db);
    expect(reaped).toBeGreaterThanOrEqual(1);
    const [afterReaper] = await db.select({ state: tickets.state }).from(tickets).where(eq(tickets.id, ticketId));
    expect(afterReaper?.state).toBe("expired");

    const startedAt = new Date(Date.now() - 120_000);
    const [sessionRow] = await db
      .insert(sessions)
      .values({
        env: "test",
        scenario: "shop",
        mode: "dry",
        state: "active",
        sessionTokenHash: hashToken(generateSessionToken()),
        ticketId,
        budgetSeconds: 900,
        reservedUntil: new Date(startedAt.getTime() + 900_000),
        startedAt,
      })
      .returning();
    const endedAt = new Date();
    await db.update(sessions).set({ state: "ended", endedAt }).where(eq(sessions.id, sessionRow.id));

    await settleTicketConsumption(db, { ...sessionRow, endedAt }, "ended");

    const [ticketAfter] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticketAfter?.consumedSeconds).toBeGreaterThanOrEqual(119);
    expect(ticketAfter?.consumedSeconds).toBeLessThanOrEqual(121);
    // Bleibt im Endzustand "expired" - springt nicht auf "issued" zurück, nur weil die
    // Sitzung gerade regulär abgerechnet wurde (anders als bei einem noch aktiven Ticket).
    expect(ticketAfter?.state).toBe("expired");

    const events = await db.select({ type: ticketEvents.type }).from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
    expect(events.some((event) => event.type === "session_settled")).toBe(true);
  });
});
