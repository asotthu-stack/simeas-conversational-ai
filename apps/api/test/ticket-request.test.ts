import { randomUUID } from "node:crypto";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { tickets } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { budapestDayRange, requestTicket } from "../src/lib/tickets.js";
import { randomTestIp, resetRuntimeSettings, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Ticket-Anforderungs-Tests (Auftrag E6-01 §2/§7) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, TICKET_PEPPER: `pepper-${randomUUID()}`, ...overrides });
}

function uniqueEmail(): string {
  return `visitor-${randomUUID()}@example.org`;
}

describe.skipIf(!realDatabaseUrl)("POST /api/ticket/request (HTTP contract, Auftrag E6-01 §2)", () => {
  it("always answers 202 ok:true, regardless of the internal outcome (Enumeration-Schutz)", async () => {
    const app = await buildServer(config());
    const email = uniqueEmail();

    const first = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email, acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ ok: true });

    // Zweite Anfrage derselben Adresse (Resend-Pfad) - ebenfalls 202, keine unterscheidbare Antwort.
    const second = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email, acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());

    await app.close();
  });

  it("rejects malformed email syntax with 400", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email: "not-an-email", acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  // Auftrag E9-01 Teil B (B4.3): ohne die Pflicht-Bestätigung lehnt die Route mit 400 ab.
  it("rejects a request without acceptTerms with 400", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email: uniqueEmail() }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
    await app.close();
  });

  it("still answers 202 for a disposable-domain address (no distinguishable error)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email: `throwaway-${randomUUID()}@mailinator.com`, acceptTerms: true },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(202);
    await app.close();
  });

  // Auftrag E10-01c Teil C2: die Oberfläche sendet die Version der angezeigten Sprachfassung;
  // ohne Angabe gilt weiterhin die deutsche Vorgabe (Rückwärtskompatibilität bestehender Aufrufer).
  it("stamps the English terms version when the client sends termsVersion: v1-en", async () => {
    const app = await buildServer(config());
    const { db, close } = createDbClient(realDatabaseUrl!);
    const email = uniqueEmail();

    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email, acceptTerms: true, termsVersion: "v1-en" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(202);

    const [row] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email.toLowerCase())).limit(1);
    expect(row?.termsVersion).toBe("v1-en");

    await close();
    await app.close();
  });

  // Auftrag E11-01b §1: analog, aber Ungarisch (v1-hu).
  it("stamps the Hungarian terms version when the client sends termsVersion: v1-hu", async () => {
    const app = await buildServer(config());
    const { db, close } = createDbClient(realDatabaseUrl!);
    const email = uniqueEmail();

    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email, acceptTerms: true, termsVersion: "v1-hu" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(202);

    const [row] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email.toLowerCase())).limit(1);
    expect(row?.termsVersion).toBe("v1-hu");

    await close();
    await app.close();
  });

  it("rejects an unknown termsVersion with 400 (nur erlaubte Werte)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email: uniqueEmail(), acceptTerms: true, termsVersion: "v99-fr" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  // Auftrag E10-02a (PM-Entscheidung): `language` stempelt `tickets.language`; ohne Angabe gilt
  // weiterhin Deutsch (Rückwärtskompatibilität bestehender Aufrufer).
  it("stamps tickets.language: en when the client sends language: en", async () => {
    const app = await buildServer(config());
    const { db, close } = createDbClient(realDatabaseUrl!);
    const email = uniqueEmail();

    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email, acceptTerms: true, language: "en" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(202);

    const [row] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email.toLowerCase())).limit(1);
    expect(row?.language).toBe("en");

    await close();
    await app.close();
  });

  it("defaults tickets.language to de when the client omits language", async () => {
    const app = await buildServer(config());
    const { db, close } = createDbClient(realDatabaseUrl!);
    const email = uniqueEmail();

    const response = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email, acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(202);

    const [row] = await db.select().from(tickets).where(eq(tickets.emailNormalized, email.toLowerCase())).limit(1);
    expect(row?.language).toBe("de");

    await close();
    await app.close();
  });

  it("rejects an unknown language with 400 (nur de/en erlaubt)", async () => {
    const app = await buildServer(config());
    const response = await app.inject({
      method: "POST",
      url: "/api/ticket/request",
      payload: { email: uniqueEmail(), acceptTerms: true, language: "fr" },
      remoteAddress: randomTestIp(),
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it("responds 503 maintenance when MAINTENANCE_MODE is on", async () => {
    // Auftrag E7-01 §2: siehe Kommentar bei resetRuntimeSettings in helpers.ts.
    const { db: cleanupDb, close: closeCleanupDb } = createDbClient(realDatabaseUrl!);
    await resetRuntimeSettings(cleanupDb);
    await closeCleanupDb();

    const app = await buildServer(config({ MAINTENANCE_MODE: true }));
    const response = await app.inject({ method: "POST", url: "/api/ticket/request", payload: { email: uniqueEmail(), acceptTerms: true }, remoteAddress: randomTestIp() });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("maintenance");
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("requestTicket (Kernlogik, Auftrag E6-01 §2)", () => {
  it("drops silently on a disposable domain (no ticket row created)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config();
    const email = `throwaway-${randomUUID()}@mailinator.com`;

    const outcome = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(outcome).toEqual({ kind: "dropped", reason: "disposable_domain" });

    const rows = await db.select().from(tickets).where(eq(tickets.emailNormalized, email.toLowerCase()));
    expect(rows).toHaveLength(0);
    await close();
  });

  it("enforces TICKETS_PER_EMAIL_PER_DAY (default 1): a second distinct-day-quota request is dropped, no second ticket row", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKETS_PER_EMAIL_PER_DAY: 1 });
    const email = uniqueEmail();

    const first = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(first.kind).toBe("issued");

    // Ticket künstlich als abgelaufen markieren, damit der zweite Aufruf NICHT in den
    // Neuversand-Pfad läuft, sondern tatsächlich das Tageskontingent prüft.
    if (first.kind === "issued") {
      await db.update(tickets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tickets.id, first.ticketId));
    }

    const second = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(second).toEqual({ kind: "dropped", reason: "email_quota" });

    const rows = await db.select().from(tickets).where(eq(tickets.emailNormalized, email));
    expect(rows).toHaveLength(1);
    await close();
  });

  it("enforces TICKETS_PER_DAY_GLOBAL", async () => {
    // Die Testdatenbank wird zwischen Läufen nicht zurückgesetzt (siehe helpers.ts) -
    // das globale Tageskontingent zählt deshalb bereits vorhandene Tickets aus früheren
    // Läufen mit. Die Grenze wird relativ zum aktuellen Bestand gesetzt (Basiswert + 1),
    // statt einen absoluten Wert wie 1 anzunehmen. `kind="test"` ausgeschlossen, wie die
    // geprüfte Funktion selbst (Auftrag E8-10b §2, `countTicketsIssuedInRange`) - sonst wäre
    // die Grenze durch bereits ausgestellte Testtickets zu großzügig.
    const { db, close } = createDbClient(realDatabaseUrl!);
    const { start, end } = budapestDayRange();
    const [{ count: baseline }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(tickets)
      .where(and(gte(tickets.issuedAt, start), lte(tickets.issuedAt, end), eq(tickets.kind, "email")));
    const cfg = config({ TICKETS_PER_DAY_GLOBAL: Number(baseline) + 1, TICKETS_PER_EMAIL_PER_DAY: 100 });

    const first = await requestTicket(db, cfg, { emailRaw: uniqueEmail(), ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(first.kind).toBe("issued");

    const second = await requestTicket(db, cfg, { emailRaw: uniqueEmail(), ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(second).toEqual({ kind: "dropped", reason: "global_quota" });

    await close();
  });

  it("enforces TICKET_REQUESTS_PER_IP_PER_HOUR for new-ticket issuance from the same IP", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKET_REQUESTS_PER_IP_PER_HOUR: 1 });
    const ip = randomTestIp();

    const first = await requestTicket(db, cfg, { emailRaw: uniqueEmail(), ip, termsAcceptedAt: new Date() });
    expect(first.kind).toBe("issued");

    const second = await requestTicket(db, cfg, { emailRaw: uniqueEmail(), ip, termsAcceptedAt: new Date() });
    expect(second).toEqual({ kind: "dropped", reason: "ip_rate" });

    // Andere IP ist von der Grenze dieser IP unabhängig.
    const third = await requestTicket(db, cfg, { emailRaw: uniqueEmail(), ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(third.kind).toBe("issued");

    await close();
  });

  it("resends without consuming a new daily quota slot, up to 3 times, generating a fresh code each time", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const cfg = config({ TICKETS_PER_EMAIL_PER_DAY: 1, TICKET_REQUESTS_PER_IP_PER_HOUR: 100 });
    const email = uniqueEmail();

    const issued = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(issued.kind).toBe("issued");
    if (issued.kind !== "issued") throw new Error("unreachable");

    const codes = new Set([issued.code]);
    let ticketId = issued.ticketId;
    for (let i = 0; i < 3; i++) {
      const resent = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
      expect(resent.kind).toBe("resent");
      if (resent.kind !== "resent") throw new Error("unreachable");
      expect(resent.ticketId).toBe(ticketId);
      codes.add(resent.code);
      ticketId = resent.ticketId;
    }
    // 8-Zeichen-Zufallscodes: 4 Versuche ergeben praktisch sicher 4 verschiedene Codes.
    expect(codes.size).toBe(4);

    // Ein vierter Neuversand überschreitet resend_count<=3 (Auftrag E6-01 §2: "max. 3x") und wird stillschweigend fallen gelassen.
    const fourthResend = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp(), termsAcceptedAt: new Date() });
    expect(fourthResend).toEqual({ kind: "dropped", reason: "resend_exhausted" });

    const rows = await db.select().from(tickets).where(eq(tickets.emailNormalized, email));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.resendCount).toBe(3);

    await close();
  });
});
