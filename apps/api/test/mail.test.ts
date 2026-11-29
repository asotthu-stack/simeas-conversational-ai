import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { ticketEvents, tickets } from "../src/db/schema.js";
import type { MailMessage, MailTransport } from "../src/lib/mail.js";
import { queueTicketMailDelivery, renderTicketMail, retryAsync } from "../src/lib/mail.js";
import { testConfig } from "./helpers.js";

// retryAsync ist reine Logik (kein DB-Zugriff) - läuft immer, auch ohne test:db.
describe("retryAsync (Auftrag E6-01 §3: 'Retry 3x exponentiell')", () => {
  it("returns the result on the first successful attempt without waiting", async () => {
    let calls = 0;
    const result = await retryAsync(async () => {
      calls++;
      return "ok";
    }, [1000, 1000, 1000]);
    expect(result).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries after failures and eventually succeeds", async () => {
    let calls = 0;
    const result = await retryAsync(async () => {
      calls++;
      if (calls < 3) throw new Error(`fail ${calls}`);
      return "ok";
    }, [1, 1, 1]);
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("throws the last error once all attempts (1 initial + N retries) are exhausted", async () => {
    let calls = 0;
    await expect(
      retryAsync(async () => {
        calls++;
        throw new Error(`fail ${calls}`);
      }, [1, 1, 1]),
    ).rejects.toThrow("fail 4");
    expect(calls).toBe(4);
  });
});

describe("renderTicketMail", () => {
  it("contains no external image tag and no tracking link, only the plain entry URL", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "https://simeas.org" });
    const message = renderTicketMail(config, { to: "visitor@example.org", code: "ABCD2345", expiresAt: new Date("2026-09-22T10:00:00.000Z") });
    expect(message.subject).toBe("Ihr SIMEAS-Demo-Zugang");
    expect(message.text).toContain("ABCD2345");
    expect(message.html).not.toContain("<img");
    expect(message.html).toContain("https://simeas.org/demo");
  });

  // Auftrag E9-01 Teil B (B4.7): Datenschutzsatz + fester Rechtliches-Link, unabhängig von PUBLIC_BASE_URL.
  it("contains the B4.7 privacy sentence with the fixed https://simeas.org/rechtliches link in both text and html", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "https://test.simeas.org" });
    const message = renderTicketMail(config, { to: "visitor@example.org", code: "ABCD2345", expiresAt: new Date("2026-09-22T10:00:00.000Z") });
    expect(message.text).toContain("https://simeas.org/rechtliches");
    expect(message.html).toContain('href="https://simeas.org/rechtliches"');
    expect(message.text).toContain("spätestens 30 Tage nach Ausstellung gelöscht");
  });

  // Auftrag E10-02a (PM-Entscheidung): ohne `language` gilt weiterhin Deutsch (Rückwärtskompatibilität).
  it("renders the German version when language is omitted", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "https://simeas.org" });
    const message = renderTicketMail(config, { to: "visitor@example.org", code: "ABCD2345", expiresAt: new Date("2026-09-22T10:00:00.000Z") });
    expect(message.subject).toBe("Ihr SIMEAS-Demo-Zugang");
  });

  it("renders the English version with an English subject, the /en/demo entry link and an /en/privacy footer link", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "https://simeas.org" });
    const message = renderTicketMail(config, {
      to: "visitor@example.org",
      code: "ABCD2345",
      expiresAt: new Date("2026-09-22T10:00:00.000Z"),
      language: "en",
    });
    expect(message.subject).toBe("Your SIMEAS demo access");
    expect(message.text).toContain("ABCD2345");
    expect(message.text).toContain("https://simeas.org/en/demo");
    expect(message.html).toContain('href="https://simeas.org/en/demo"');
    expect(message.text).toContain("https://simeas.org/en/privacy");
    expect(message.html).not.toContain("<img");
    // Keine deutschen Satzfragmente in der englischen Fassung.
    expect(message.text).not.toContain("Zugangscode");
  });

  // Auftrag E11-02a §3: ungarische Fassung, Wortlaut aus Docs/Ungarisch-Entwurf/mailtexte-hu.md (Auftrag E11-00a).
  it("renders the Hungarian version with a Hungarian subject, the /hu/demo entry link and an /hu/adatvedelem footer link", () => {
    const config = testConfig({ PUBLIC_BASE_URL: "https://simeas.org" });
    const message = renderTicketMail(config, {
      to: "visitor@example.org",
      code: "ABCD2345",
      expiresAt: new Date("2026-09-22T10:00:00.000Z"),
      language: "hu",
    });
    expect(message.subject).toBe("Az Ön SIMEAS-demóhoz való hozzáférése");
    expect(message.text).toContain("ABCD2345");
    expect(message.text).toContain("https://simeas.org/hu/demo");
    expect(message.html).toContain('href="https://simeas.org/hu/demo"');
    expect(message.text).toContain("https://simeas.org/hu/adatvedelem");
    expect(message.html).not.toContain("<img");
    // Keine deutschen/englischen Satzfragmente in der ungarischen Fassung.
    expect(message.text).not.toContain("Zugangscode");
    expect(message.text).not.toContain("access code");
    // PM-Entscheidung 03.10.2026 (Docs/Ungarisch-Entwurf/LISTE.md §5): Zeitzonenhinweis
    // "(közép-európai idő)" statt der wörtlichen Zeitzonen-ID.
    expect(message.text).toContain("(közép-európai idő)");
    expect(message.html).toContain("(közép-európai idő)");
    expect(message.text).not.toContain("Europa/Budapest");
  });
});

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Mailversand-Tests mit Ticket-Zustand (Auftrag E6-01 §7) werden übersprungen.");
}

function stubTransport(behavior: (attempt: number) => Promise<{ messageId?: string }>): MailTransport {
  let attempt = 0;
  return {
    async sendMail(_message: MailMessage) {
      attempt++;
      return behavior(attempt);
    },
  };
}

describe.skipIf(!realDatabaseUrl)("queueTicketMailDelivery (Auftrag E6-01 §3/§7)", () => {
  async function insertTicket(db: ReturnType<typeof createDbClient>["db"]) {
    const [row] = await db
      .insert(tickets)
      .values({
        emailNormalized: `mail-test-${randomUUID()}@example.org`,
        emailDisplay: "mail-test@example.org",
        codeHash: "irrelevant-for-this-test",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        budgetSeconds: 900,
      })
      .returning({ id: tickets.id });
    return row.id;
  }

  it("marks mail_state: sent after a transient failure followed by success (retry works)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const config = testConfig({ DATABASE_URL: realDatabaseUrl });
    const ticketId = await insertTicket(db);

    const transport = stubTransport(async (attempt) => {
      if (attempt < 2) throw new Error("temporary SMTP hiccup");
      return { messageId: "ok" };
    });

    await queueTicketMailDelivery(db, transport, config, { ticketId, to: "visitor@example.org", code: "ABCD2345", expiresAt: new Date() }, [1, 1, 1]);

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.mailState).toBe("sent");
    expect(ticket?.mailError).toBeNull();

    const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
    expect(events.map((e) => e.type)).toContain("mail_sent");

    await close();
  });

  it("marks mail_state: failed and records ticket_events mail_failed after exhausting all retries", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const config = testConfig({ DATABASE_URL: realDatabaseUrl });
    const ticketId = await insertTicket(db);

    const transport = stubTransport(async () => {
      throw new Error("permanent SMTP failure");
    });

    await queueTicketMailDelivery(db, transport, config, { ticketId, to: "visitor@example.org", code: "ABCD2345", expiresAt: new Date() }, [1, 1, 1]);

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
    expect(ticket?.mailState).toBe("failed");
    expect(ticket?.mailError).toContain("permanent SMTP failure");

    const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId));
    expect(events.map((e) => e.type)).toContain("mail_failed");
    // Auftrag E6-01 §3: kein Code in Logs/Journal-Detail.
    expect(JSON.stringify(events)).not.toContain("ABCD2345");

    await close();
  });
});
