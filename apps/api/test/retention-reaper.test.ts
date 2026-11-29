import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import {
  dataDeletionLog,
  demoEmotiveCases,
  demoHotelBookings,
  demoServiceOrders,
  demoTechDevices,
  elevenlabsCallReports,
  sessionAnalysisResults,
  sessionEvents,
  sessionToolLogs,
  sessionTranscripts,
  sessions,
  ticketEvents,
  ticketExceptions,
  ticketRedeemFailures,
  tickets,
  toolCalls,
} from "../src/db/schema.js";
import { SHOP_WORKFLOW_IDS } from "../src/lib/n8n.js";
import { expireRetainedData, getRetentionReaperLastRun, purgeSessionData } from "../src/lib/retention.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { budapestDateString, getMinuteQuotaStatus, requestTicket } from "../src/lib/tickets.js";
import { buildServer } from "../src/server.js";
import { adminLogin, createTestAdmin, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Fristenlauf-/Löschnachweis-Tests (Auftrag E7-03 §4/§5) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    ...overrides,
  });
}

async function insertSession(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "shop",
      mode: "dry",
      state: "ended",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      endedAt: new Date(),
      analysisConsent: true,
      consentTextVersion: "v1",
      consentAt: new Date(),
      ...overrides,
    })
    .returning({ id: sessions.id });
  return row.id;
}

describe.skipIf(!realDatabaseUrl)("expireRetainedData – Fristenlauf (Auftrag E7-03 §4)", () => {
  it("deletes only rows whose delete_after is in the past, hard delete (no soft-delete flag)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const expiredSession = await insertSession(db);
    const freshSession = await insertSession(db);

    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db.insert(sessionTranscripts).values({ sessionId: expiredSession, content: [{ role: "agent", message: "abgelaufen" }], deleteAfter: past });
    await db.insert(sessionToolLogs).values({ sessionId: expiredSession, toolName: "shop_check_stock", requestJson: {}, deleteAfter: past });
    await db.insert(sessionAnalysisResults).values({ sessionId: expiredSession, kind: "quality", resultJson: {}, deleteAfter: past });
    await db.insert(sessionTranscripts).values({ sessionId: freshSession, content: [{ role: "agent", message: "noch gültig" }], deleteAfter: future });

    const result = await expireRetainedData(db, cfg);
    expect(result.sessionsPurged).toBeGreaterThanOrEqual(1);

    const expiredTranscripts = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, expiredSession));
    const expiredToolLogs = await db.select().from(sessionToolLogs).where(eq(sessionToolLogs.sessionId, expiredSession));
    const expiredAnalysis = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.sessionId, expiredSession));
    expect(expiredTranscripts).toHaveLength(0);
    expect(expiredToolLogs).toHaveLength(0);
    expect(expiredAnalysis).toHaveLength(0);

    // Zeile mit zukünftiger Frist bleibt unangetastet - keine Zeile, kein Feld, das sie als
    // "gelöscht" markiert (kein Soft-Delete).
    const freshTranscripts = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, freshSession));
    expect(freshTranscripts).toHaveLength(1);
    expect(freshTranscripts[0].content).toEqual([{ role: "agent", message: "noch gültig" }]);

    // Der Reaper hinterlässt Löschnachweis wie ein manueller Löschauftrag (dieselbe Funktion).
    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, expiredSession));
    // Auftrag E8-10 §2 (Befund A-02): zusätzlicher Zielort "domain" (Service-/Technik-/
    // Hotel-/Kalender-Fachdaten der Sitzung).
    expect(deletionLog.map((row) => row.target).sort()).toEqual(["call_report", "derived", "domain", "elevenlabs", "local", "n8n"]);

    const lastRun = await getRetentionReaperLastRun(db);
    expect(lastRun).not.toBeNull();
    expect(lastRun!.sessionsPurged).toBe(result.sessionsPurged);

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("purgeSessionData – Löschnachweis je Zielort (Auftrag E7-03 §5)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("writes exactly one log row per target (local/derived/elevenlabs/n8n/call_report), skipped when there is nothing to delete", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { elevenlabsConversationId: null });

    const result = await purgeSessionData(db, cfg, sessionId, "test_no_data");
    expect(result.local.status).toBe("done");
    expect(result.derived.status).toBe("done");
    expect(result.domain.status).toBe("done");
    expect(result.elevenlabs.status).toBe("skipped");
    expect(result.n8n.status).toBe("skipped");
    expect(result.callReport.status).toBe("done");

    const rows = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    expect(rows).toHaveLength(6);
    for (const target of ["local", "derived", "domain", "elevenlabs", "n8n", "call_report"]) {
      expect(rows.filter((row) => row.target === target)).toHaveLength(1);
    }

    await close();
  });

  it("marks elevenlabs as done when the ElevenLabs API confirms deletion", async () => {
    const conversationId = `conv_purge_ok_${randomUUID()}`;
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { elevenlabsConversationId: conversationId });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        expect(input.toString()).toContain(`/v1/convai/conversations/${conversationId}`);
        expect(init?.method).toBe("DELETE");
        return new Response(null, { status: 200 });
      }),
    );

    const result = await purgeSessionData(db, cfg, sessionId, "test_done");
    expect(result.elevenlabs.status).toBe("done");

    await close();
  });

  it("marks elevenlabs as failed (and still logs it) when the ElevenLabs API errors, tolerating the failure", async () => {
    const conversationId = `conv_purge_fail_${randomUUID()}`;
    const cfg = config({ ELEVENLABS_API_KEY: "xi-test-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { elevenlabsConversationId: conversationId });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("server error", { status: 500 })),
    );

    const result = await purgeSessionData(db, cfg, sessionId, "test_failed");
    expect(result.elevenlabs.status).toBe("failed");
    // "local"/"derived" sind unabhängig erfolgreich - ein ElevenLabs-Fehler blockiert die
    // lokale Löschung nicht (Fehler tolerieren, nicht abbrechen).
    expect(result.local.status).toBe("done");
    expect(result.derived.status).toBe("done");

    const rows = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    const elevenlabsRow = rows.find((row) => row.target === "elevenlabs");
    expect(elevenlabsRow?.status).toBe("failed");
    expect(elevenlabsRow?.detail).not.toBeNull();

    await close();
  });
});

/**
 * Auftrag E8-10 §2 (Befund A-02): Widerruf/manueller Admin-Löschauftrag muss die Service-/
 * Technik-/Hotel-Fachdaten der Sitzung SOFORT mitlöschen (nicht erst über den 24h-Fristenlauf),
 * und darf dabei nie die Fachdaten einer FREMDEN Sitzung berühren.
 */
describe.skipIf(!realDatabaseUrl)("purgeSessionData – Service-/Technik-/Hotel-Fachdaten (Auftrag E8-10 §2)", () => {
  it("deletes the session's own service/tech/hotel rows immediately, leaves a foreign session's rows untouched", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const targetSession = await insertSession(db);
    const otherSession = await insertSession(db);
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    for (const sessionId of [targetSession, otherSession]) {
      await db.insert(demoServiceOrders).values({ sessionId, orderRef: `SV-OTEST-${sessionId.slice(0, 8)}`, serviceKind: "office", objectLabel: "Testbüro", deleteAfter: future });
      await db.insert(demoTechDevices).values({ sessionId, deviceId: "H1", kind: "hub_h1", deleteAfter: future });
      await db.insert(demoEmotiveCases).values({ sessionId, caseNo: "EMO-0001", kind: "other", summary: "Test", deleteAfter: future });
      await db.insert(demoHotelBookings).values({
        sessionId,
        id: `HT-BTEST-${sessionId.slice(0, 8)}`,
        roomId: "SGL-01",
        category: "single",
        arrivalDayOffset: 1,
        departureDayOffset: 2,
        adults: 1,
        positions: [{ label: "Test", totalEur: 89 }],
        totalEur: 89,
        deleteAfter: future,
      });
    }

    const result = await purgeSessionData(db, cfg, targetSession, "test_domain_purge");
    expect(result.domain.status).toBe("done");
    expect(result.domain.detail).toContain("4 Fachdaten-Zeile");

    const [ownOrders, ownDevices, ownBookings] = await Promise.all([
      db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, targetSession)),
      db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, targetSession)),
      db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, targetSession)),
    ]);
    expect(ownOrders).toHaveLength(0);
    expect(ownDevices).toHaveLength(0);
    expect(ownBookings).toHaveLength(0);
    expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, targetSession))).toHaveLength(0);

    const [otherOrders, otherDevices, otherBookings] = await Promise.all([
      db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, otherSession)),
      db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, otherSession)),
      db.select().from(demoHotelBookings).where(eq(demoHotelBookings.sessionId, otherSession)),
    ]);
    expect(otherOrders).toHaveLength(1);
    expect(otherDevices).toHaveLength(1);
    expect(otherBookings).toHaveLength(1);
    expect(await db.select().from(demoEmotiveCases).where(eq(demoEmotiveCases.sessionId, otherSession))).toHaveLength(1);

    // Aufräumen der fremden Sitzung, damit dieser Test keine bleibenden Zeilen in simeas_vitest hinterlässt.
    await purgeSessionData(db, cfg, otherSession, "test_domain_purge_cleanup");
    await close();
  });
});

// Auftrag E7-03b §4/§6: n8n-Ausführungen werden über den exakten `x-simeas-session`-Header
// im Ausführungsdatensatz zugeordnet (live gegen die n8n-Instanz bestätigt, siehe Bericht
// E7-03b) - das Sitzungsintervall ist nur die billige Vorauswahl in `deleteExecutionsForSession`.
describe.skipIf(!realDatabaseUrl)("purgeSessionData – n8n-Ausführungen (Auftrag E7-03b)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Stellt die Fetch-Mock-Antworten für Liste/Detail/Löschen einer einzelnen Ausführung bereit. */
  function stubN8nApi(opts: { executionId: string; sessionId: string; startedAt: Date; deleteStatus?: number }) {
    const deleteStatus = opts.deleteStatus ?? 200;
    return vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString();
      const method = init?.method ?? "GET";
      if (method === "DELETE") {
        return deleteStatus === 200 ? new Response(null, { status: 200 }) : new Response("server error", { status: deleteStatus });
      }
      if (url.includes(`/executions/${opts.executionId}?includeData=true`)) {
        return new Response(JSON.stringify({ id: opts.executionId, data: { headers: { "x-simeas-session": opts.sessionId } } }), { status: 200 });
      }
      if (url.includes("/executions?")) {
        const isTargetWorkflow = url.includes(`workflowId=${SHOP_WORKFLOW_IDS[0]}`);
        const executions = isTargetWorkflow ? [{ id: opts.executionId, status: "success", startedAt: opts.startedAt.toISOString() }] : [];
        return new Response(JSON.stringify({ data: executions, nextCursor: null }), { status: 200 });
      }
      throw new Error(`unerwarteter Fetch-Aufruf im Test: ${method} ${url}`);
    });
  }

  it("marks n8n as failed with a readable message when the API denies access (missing scope)", async () => {
    const cfg = config({ N8N_API_KEY: "n8n-test-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, { startedAt: new Date(Date.now() - 60_000) });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "insufficient permissions" }), { status: 403 })),
    );

    const result = await purgeSessionData(db, cfg, sessionId, "test_forbidden");
    expect(result.n8n.status).toBe("failed");
    expect(result.n8n.detail).not.toBeNull();
    // Fehler wird toleriert - lokale/abgeleitete Löschung bleibt unabhängig erfolgreich.
    expect(result.local.status).toBe("done");
    expect(result.derived.status).toBe("done");

    await close();
  });

  it("finds the execution via the exact x-simeas-session header and marks n8n as done with the deleted count", async () => {
    const cfg = config({ N8N_API_KEY: "n8n-test-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const startedAt = new Date(Date.now() - 60_000);
    const sessionId = await insertSession(db, { startedAt, endedAt: new Date() });
    const executionId = `9001-${randomUUID()}`;

    vi.stubGlobal("fetch", stubN8nApi({ executionId, sessionId, startedAt }));

    const result = await purgeSessionData(db, cfg, sessionId, "test_done");
    expect(result.n8n.status).toBe("done");
    expect(result.n8n.detail).toContain("1 n8n-Ausführung");

    await close();
  });

  it("tolerates a failure while deleting a matched execution without aborting the rest of the purge chain", async () => {
    const cfg = config({ N8N_API_KEY: "n8n-test-key" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const startedAt = new Date(Date.now() - 60_000);
    const sessionId = await insertSession(db, { startedAt, endedAt: new Date() });
    const executionId = `9002-${randomUUID()}`;

    vi.stubGlobal("fetch", stubN8nApi({ executionId, sessionId, startedAt, deleteStatus: 500 }));

    const result = await purgeSessionData(db, cfg, sessionId, "test_partial_fail");
    // Die Detail-Suche fand einen Treffer, das Löschen selbst schlug fehl - die
    // Gesamtausführung des n8n-Ziels gilt trotzdem als "done" (kein Strukturfehler), der
    // Einzel-Fehler wird gezählt statt die übrige Löschkette abzubrechen.
    expect(result.n8n.status).toBe("done");
    expect(result.n8n.detail).toContain("0 n8n-Ausführung");
    expect(result.n8n.detail).toContain("1 Einzel-Fehler");
    expect(result.local.status).toBe("done");
    expect(result.derived.status).toBe("done");

    await close();
  });
});

/**
 * Auftrag E7-06 §2 (E7-05-Pruefbericht.md §3.7: "elevenlabs_call_reports hat weiterhin keine
 * eigene Löschfrist"). Deckt drei Dinge ab: die Frist selbst greift im Fristenlauf (verknüpft
 * über die Sitzung UND, für Berichte ohne Sitzungstreffer, direkt), `purgeSessionData` räumt
 * den Bericht mit ab, und - der im Auftrag ausdrücklich verlangte Beleg - die Betriebszahlen
 * (Minutenkontingent, Kostenschätzung im Dashboard) hängen nachweislich nicht an dieser
 * Tabelle, sondern ausschließlich an `sessions.elevenlabsDurationSecs`/`elevenlabsCostCredits`
 * (`lib/tickets.ts` `getMinuteQuotaStatus`, `routes/admin/ops.ts` `GET /api/admin/overview`).
 */
describe.skipIf(!realDatabaseUrl)("elevenlabs_call_reports – eigene Löschfrist (Auftrag E7-06 §2)", () => {
  async function insertCallReport(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof elevenlabsCallReports.$inferInsert> = {}): Promise<string> {
    const conversationId = overrides.conversationId ?? `conv_${randomUUID()}`;
    await db.insert(elevenlabsCallReports).values({
      conversationId,
      agentId: "agent_test",
      callDurationSecs: 42,
      costCredits: 7,
      status: "done",
      payloadHash: `hash_${randomUUID()}`,
      deleteAfter: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      ...overrides,
    });
    return conversationId;
  }

  it("expireRetainedData purges an expired call report tied to a session through the full purge chain", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const conversationId = await insertCallReport(db, { sessionId, deleteAfter: new Date(Date.now() - 1000) });

    const result = await expireRetainedData(db, cfg);
    expect(result.sessionsPurged).toBeGreaterThanOrEqual(1);

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId));
    expect(report).toBeUndefined();

    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    expect(deletionLog.some((row) => row.target === "call_report" && row.status === "done")).toBe(true);

    await close();
  });

  it("expireRetainedData purges an expired, orphaned call report (no matching session) directly, and leaves a fresh one alone", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const expiredConversationId = await insertCallReport(db, { sessionId: null, deleteAfter: new Date(Date.now() - 1000) });
    const freshConversationId = await insertCallReport(db, { sessionId: null, deleteAfter: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) });

    await expireRetainedData(db, cfg);

    const [expiredReport] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, expiredConversationId));
    expect(expiredReport).toBeUndefined();
    const [freshReport] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, freshConversationId));
    expect(freshReport).toBeDefined();

    // Eigene Zeile abräumen (kein Sitzungsbezug, läuft nie über afterEach/purgeSessionData mit).
    await db.delete(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, freshConversationId));
    await close();
  });

  it("purgeSessionData deletes the session's call report and logs exactly one call_report entry", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const conversationId = await insertCallReport(db, { sessionId });

    const result = await purgeSessionData(db, cfg, sessionId, "test_call_report_purge");
    expect(result.callReport.status).toBe("done");
    expect(result.callReport.detail).toContain("1 ElevenLabs-Gesprächsbericht");

    const [report] = await db.select().from(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId));
    expect(report).toBeUndefined();

    const deletionLog = await db.select().from(dataDeletionLog).where(eq(dataDeletionLog.sessionId, sessionId));
    expect(deletionLog.filter((row) => row.target === "call_report")).toHaveLength(1);

    await close();
  });

  it("minute quota and the dashboard cost estimate are unaffected by deleting a session's call report (they read sessions, not this table)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const startedAt = new Date(Date.now() - 600_000);
    const endedAt = new Date();
    const sessionId = await insertSession(db, { startedAt, endedAt, elevenlabsDurationSecs: 600, elevenlabsCostCredits: 500 });
    const conversationId = await insertCallReport(db, { sessionId, callDurationSecs: 600, costCredits: 500 });

    const quotaBefore = await getMinuteQuotaStatus(db, cfg);
    const overviewBefore = await app.inject({ method: "GET", url: "/api/admin/overview", headers }).then((r) => r.json());

    // Gesprächsbericht direkt löschen (nicht über purgeSessionData, um diese Prüfung von der
    // Löschkette selbst unabhängig zu halten) - die Betriebszahlen dürfen sich dadurch nicht
    // ändern (Begründung: siehe Kommentar an `elevenlabsCallReports` in db/schema.ts).
    await db.delete(elevenlabsCallReports).where(eq(elevenlabsCallReports.conversationId, conversationId));

    const quotaAfter = await getMinuteQuotaStatus(db, cfg);
    const overviewAfter = await app.inject({ method: "GET", url: "/api/admin/overview", headers }).then((r) => r.json());

    // `simeas_vitest` wird zwischen Läufen nie zurückgesetzt (E7-01d) - liegen gebliebene, nie
    // beendete Sitzungen anderer Testläufe zählen mit `now() - startedAt` mit (lib/tickets.ts
    // `sumSessionSecondsSince`) und lassen die Summe zwischen zwei Messungen um echte
    // verstrichene Sekunden minimal wandern. Toleranz bewusst großzügig (1 Minute) - eine
    // durch den Gesprächsbericht-Löschung ausgelöste Regression wäre um die volle
    // Sitzungsdauer (10 Minuten) daneben, weit außerhalb dieser Toleranz.
    expect(Math.abs(quotaAfter.dayMinutes - quotaBefore.dayMinutes)).toBeLessThan(1);
    expect(Math.abs(quotaAfter.monthMinutes - quotaBefore.monthMinutes)).toBeLessThan(1);
    expect(Math.abs(overviewAfter.minutes.today - overviewBefore.minutes.today)).toBeLessThan(1);
    expect(Math.abs(overviewAfter.minutes.month - overviewBefore.minutes.month)).toBeLessThan(1);
    // Credits sind eine reine Integer-Summe über sessions.elevenlabs_cost_credits, nicht
    // zeitabhängig - hier ist exakte Gleichheit erwartbar und aussagekräftig.
    expect(overviewAfter.costEstimate.creditsToday).toBe(overviewBefore.costEstimate.creditsToday);
    expect(overviewAfter.costEstimate.creditsMonth).toBe(overviewBefore.costEstimate.creditsMonth);

    await close();
    await app.close();
  });
});

/**
 * Auftrag E9-01 Teil C1: Tickets (`kind="email"`) 30 Tage nach `created_at` anonymisieren -
 * `email_display`/`email_normalized` durch einen festen, nicht rückführbaren Wert ersetzen,
 * `request_ip_hash` auf NULL. Testtickets (`kind="test"`) ausgenommen. Ticketzeile bleibt erhalten.
 */
describe.skipIf(!realDatabaseUrl)("expireRetainedData – Ticket-E-Mail-Anonymisierung (Auftrag E9-01 Teil C1)", () => {
  it("anonymizes an email ticket older than 30 days, leaves a fresh one and a test ticket untouched", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const email = `visitor-${randomUUID()}@example.org`;

    const old = await requestTicket(db, cfg, { emailRaw: email, ip: "203.0.113.10", termsAcceptedAt: new Date() });
    if (old.kind !== "issued") throw new Error("unreachable");
    await db.update(tickets).set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) }).where(eq(tickets.id, old.ticketId));

    const freshEmail = `visitor-${randomUUID()}@example.org`;
    const fresh = await requestTicket(db, cfg, { emailRaw: freshEmail, ip: "203.0.113.11", termsAcceptedAt: new Date() });
    if (fresh.kind !== "issued") throw new Error("unreachable");

    const [testTicket] = await db
      .insert(tickets)
      .values({
        emailNormalized: "test-ticket@simeas.internal",
        emailDisplay: "test-ticket@simeas.internal",
        codeHash: "test-hash",
        expiresAt: new Date(),
        budgetSeconds: 900,
        requestIpHash: "some-hash",
        kind: "test",
        createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
      })
      .returning();

    await expireRetainedData(db, cfg);

    const [oldAfter] = await db.select().from(tickets).where(eq(tickets.id, old.ticketId)).limit(1);
    expect(oldAfter?.emailNormalized).toBe(`deleted:${old.ticketId}`);
    expect(oldAfter?.emailDisplay).toBe(`deleted:${old.ticketId}`);
    expect(oldAfter?.requestIpHash).toBeNull();

    const [freshAfter] = await db.select().from(tickets).where(eq(tickets.id, fresh.ticketId)).limit(1);
    expect(freshAfter?.emailNormalized).toBe(freshEmail.toLowerCase());
    expect(freshAfter?.requestIpHash).not.toBeNull();

    const [testAfter] = await db.select().from(tickets).where(eq(tickets.id, testTicket.id)).limit(1);
    expect(testAfter?.emailNormalized).toBe("test-ticket@simeas.internal");
    expect(testAfter?.requestIpHash).toBe("some-hash");

    const events = await db.select().from(ticketEvents).where(eq(ticketEvents.ticketId, old.ticketId));
    expect(events.some((e) => e.type === "email_anonymized")).toBe(true);

    // Admin-Übersicht bricht nach der Anonymisierung nicht (Ticketzeile bleibt für Minutenstatistik/Admin-Listen erhalten).
    const appServer = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(appServer, admin);
    const overviewRes = await appServer.inject({ method: "GET", url: "/api/admin/overview", headers });
    expect(overviewRes.statusCode).toBe(200);
    await appServer.close();

    await db.delete(tickets).where(eq(tickets.id, testTicket.id));
    await close();
  });
});

/** Auftrag E9-01 Teil C2: `ticket_exceptions`-Zeilen 30 Tage nach `exception_date` löschen. */
describe.skipIf(!realDatabaseUrl)("expireRetainedData – ticket_exceptions (Auftrag E9-01 Teil C2)", () => {
  it("deletes exceptions older than 30 days, keeps recent ones", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const oldEmail = `exc-old-${randomUUID()}@example.org`;
    const recentEmail = `exc-recent-${randomUUID()}@example.org`;
    const oldDate = budapestDateString(new Date(Date.now() - 31 * 24 * 60 * 60 * 1000));
    const recentDate = budapestDateString(new Date());

    await db.insert(ticketExceptions).values({ emailNormalized: oldEmail, exceptionDate: oldDate, extraTickets: 1, reason: "test" });
    await db.insert(ticketExceptions).values({ emailNormalized: recentEmail, exceptionDate: recentDate, extraTickets: 1, reason: "test" });

    await expireRetainedData(db, cfg);

    const oldRows = await db.select().from(ticketExceptions).where(eq(ticketExceptions.emailNormalized, oldEmail));
    const recentRows = await db.select().from(ticketExceptions).where(eq(ticketExceptions.emailNormalized, recentEmail));
    expect(oldRows).toHaveLength(0);
    expect(recentRows).toHaveLength(1);

    await db.delete(ticketExceptions).where(eq(ticketExceptions.emailNormalized, recentEmail));
    await close();
  });
});

/** Auftrag E9-04 §A6: Bewerbercode-Zeilen (`kind="application"`) 90 Tage nach `expires_at` vollständig löschen. */
describe.skipIf(!realDatabaseUrl)("expireRetainedData – Bewerbercodes (Auftrag E9-04 §A6)", () => {
  it("deletes an application ticket expired more than 90 days ago, keeps a recently expired one and a test ticket untouched", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);

    const [oldApplication] = await db
      .insert(tickets)
      .values({
        emailNormalized: "application-ticket@simeas.internal",
        emailDisplay: "application-ticket@simeas.internal",
        label: "Alter Bewerbercode",
        codeHash: `hash-${randomUUID()}`,
        expiresAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000),
        budgetSeconds: 1800,
        kind: "application",
      })
      .returning();
    const [recentApplication] = await db
      .insert(tickets)
      .values({
        emailNormalized: "application-ticket@simeas.internal",
        emailDisplay: "application-ticket@simeas.internal",
        label: "Frischer Bewerbercode",
        codeHash: `hash-${randomUUID()}`,
        expiresAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        budgetSeconds: 1800,
        kind: "application",
      })
      .returning();
    const [testTicket] = await db
      .insert(tickets)
      .values({
        emailNormalized: "test-ticket@simeas.internal",
        emailDisplay: "test-ticket@simeas.internal",
        codeHash: `hash-${randomUUID()}`,
        expiresAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000),
        budgetSeconds: 1800,
        kind: "test",
      })
      .returning();

    const result = await expireRetainedData(db, cfg);
    expect(result.applicationTicketsDeleted).toBeGreaterThanOrEqual(1);

    expect(await db.select().from(tickets).where(eq(tickets.id, oldApplication.id))).toHaveLength(0);
    expect(await db.select().from(tickets).where(eq(tickets.id, recentApplication.id))).toHaveLength(1);
    expect(await db.select().from(tickets).where(eq(tickets.id, testTicket.id))).toHaveLength(1);

    await db.delete(tickets).where(inArray(tickets.id, [recentApplication.id, testTicket.id]));
    await close();
  });
});

/** Auftrag E9-04c §A5: `ticket_redeem_failures`-Zeilen 24h nach `created_at` löschen. */
describe.skipIf(!realDatabaseUrl)("expireRetainedData – ticket_redeem_failures (Auftrag E9-04c §A5)", () => {
  it("deletes a redeem-failure row older than 24h, keeps a recent one", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const [oldFailure] = await db
      .insert(ticketRedeemFailures)
      .values({ ipHash: `hash-${randomUUID()}`, createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .returning();
    const [recentFailure] = await db.insert(ticketRedeemFailures).values({ ipHash: `hash-${randomUUID()}` }).returning();

    const result = await expireRetainedData(db, cfg);
    expect(result.ticketRedeemFailuresDeleted).toBeGreaterThanOrEqual(1);

    expect(await db.select().from(ticketRedeemFailures).where(eq(ticketRedeemFailures.id, oldFailure.id))).toHaveLength(0);
    expect(await db.select().from(ticketRedeemFailures).where(eq(ticketRedeemFailures.id, recentFailure.id))).toHaveLength(1);

    await db.delete(ticketRedeemFailures).where(eq(ticketRedeemFailures.id, recentFailure.id));
    await close();
  });
});

/** Auftrag E9-01 Teil C3: `sessions.client_ip` spätestens 24h nach Sitzungsstart löschen. */
describe.skipIf(!realDatabaseUrl)("expireRetainedData – sessions.client_ip (Auftrag E9-01 Teil C3)", () => {
  it("clears client_ip for sessions started more than 24h ago, keeps it for recent sessions", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const oldSession = await insertSession(db, { clientIp: "203.0.113.20", startedAt: new Date(Date.now() - 25 * 60 * 60 * 1000), endedAt: null });
    const recentSession = await insertSession(db, { clientIp: "203.0.113.21", startedAt: new Date(Date.now() - 60 * 60 * 1000), endedAt: null });

    await expireRetainedData(db, cfg);

    const [oldRow] = await db.select().from(sessions).where(eq(sessions.id, oldSession)).limit(1);
    const [recentRow] = await db.select().from(sessions).where(eq(sessions.id, recentSession)).limit(1);
    expect(oldRow?.clientIp).toBeNull();
    expect(recentRow?.clientIp).toBe("203.0.113.21");

    await close();
  });

  it("clears client_ip immediately on POST /api/session/:id/end", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const token = generateSessionToken();
    const sessionId = await insertSession(db, { clientIp: "203.0.113.22", sessionTokenHash: hashToken(token), state: "active", endedAt: null, startedAt: new Date() });

    const app = await buildServer(cfg);
    const res = await app.inject({ method: "POST", url: `/api/session/${sessionId}/end`, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);

    const [row] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    expect(row?.clientIp).toBeNull();

    await app.close();
    await close();
  });
});

/**
 * Auftrag E9-01 Teil C4: "Schrittprotokolle" (`session_events`/`tool_calls`) - bislang ohne
 * Löschfrist (Entwurf A4) - spätestens 30 Tage nach Gesprächsende löschen, unabhängig von
 * Einwilligung; sofortige Mitlöschung über `purgeSessionData` (Widerruf/Admin-Löschung).
 */
describe.skipIf(!realDatabaseUrl)("expireRetainedData/purgeSessionData – Schrittprotokolle (Auftrag E9-01 Teil C4)", () => {
  it("reaper deletes expired session_events/tool_calls rows, keeps unexpired ones", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await db.insert(sessionEvents).values({
      sessionId,
      eventId: `expired-${randomUUID()}`,
      toolCallId: "tc-1",
      executionId: "exec-1",
      workflowVersion: "v1",
      stepId: "step",
      attempt: 1,
      sequence: 1,
      timestamp: new Date().toISOString(),
      status: "succeeded",
      display: {},
      deleteAfter: past,
    });
    await db.insert(sessionEvents).values({
      sessionId,
      eventId: `fresh-${randomUUID()}`,
      toolCallId: "tc-2",
      executionId: "exec-2",
      workflowVersion: "v1",
      stepId: "step",
      attempt: 1,
      sequence: 2,
      timestamp: new Date().toISOString(),
      status: "succeeded",
      display: {},
      deleteAfter: future,
    });
    const [expiredToolCall] = await db.insert(toolCalls).values({ sessionId, tool: "expired", requestJson: {}, status: "succeeded", deleteAfter: past }).returning();
    const [freshToolCall] = await db.insert(toolCalls).values({ sessionId, tool: "fresh", requestJson: {}, status: "succeeded", deleteAfter: future }).returning();

    await expireRetainedData(db, cfg);

    const remainingEvents = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, sessionId));
    expect(remainingEvents).toHaveLength(1);
    expect(remainingEvents[0]?.eventId.startsWith("fresh-")).toBe(true);

    const expiredToolCallRow = await db.select().from(toolCalls).where(eq(toolCalls.id, expiredToolCall.id));
    const freshToolCallRow = await db.select().from(toolCalls).where(eq(toolCalls.id, freshToolCall.id));
    expect(expiredToolCallRow).toHaveLength(0);
    expect(freshToolCallRow).toHaveLength(1);

    await close();
  });

  it("purgeSessionData immediately deletes session_events/tool_calls for that session, regardless of deleteAfter", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    await db.insert(sessionEvents).values({
      sessionId,
      eventId: `revoke-${randomUUID()}`,
      toolCallId: "tc-revoke",
      executionId: "exec-revoke",
      workflowVersion: "v1",
      stepId: "step",
      attempt: 1,
      sequence: 1,
      timestamp: new Date().toISOString(),
      status: "succeeded",
      display: {},
      deleteAfter: future,
    });
    await db.insert(toolCalls).values({ sessionId, tool: "revoke", requestJson: {}, status: "succeeded", deleteAfter: future });

    await purgeSessionData(db, cfg, sessionId, "test_step_logs");

    const remainingEvents = await db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, sessionId));
    const remainingToolCalls = await db.select().from(toolCalls).where(eq(toolCalls.sessionId, sessionId));
    expect(remainingEvents).toHaveLength(0);
    expect(remainingToolCalls).toHaveLength(0);

    await close();
  });
});
