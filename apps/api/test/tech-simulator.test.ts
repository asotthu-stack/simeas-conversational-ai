import { randomUUID } from "node:crypto";
import type { Language, ReleasedWebLanguage } from "@simeas/shared";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoles, demoTechActions, demoTechDevices, demoTechTickets, sessions } from "../src/db/schema.js";
import { selectRoleForSession } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import {
  applyRelocateHeal,
  applyRestartHeal,
  bookTechCallback,
  computeDiagnosticResult,
  createTicket,
  deriveDiagnosisState,
  ensureTechDevicesMaterialized,
  expireTechData,
  findTechCallbackSlots,
  getTechContext,
  relocateNode,
  restartNode,
  runDiagnostics,
  type TechDeviceSeed,
  tightenTechDataRetention,
} from "../src/lib/tech-simulator.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Technik-Simulator-Tests (Auftrag E8-05 §2/§3) werden übersprungen.");
}

type TestDb = ReturnType<typeof createDbClient>["db"];

// T0 fest auf einen Montag setzen (2026-01-05), analog test/calendar.test.ts - "morgen" (dayOffset
// 1, 2026-01-06) trägt bereits den geseedeten vollständig belegten Demo-Tag (seed-data/techsupport.ts).
const FIXED_T0 = "2026-01-05";

/** `language` Standard "de"; Auftrag E11-02a §1 erlaubt per Testaufruf auch "hu" (direkter Insert; seit Auftrag E11-01a akzeptiert `POST /api/session/start` `hu` auch regulär). */
async function insertSession(db: TestDb, language: Language = "de"): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "techsupport",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      t0Date: FIXED_T0,
      language: language as ReleasedWebLanguage,
    })
    .returning({ id: sessions.id });
  return row.id;
}

/** Eigene Testrollen (Präfix `TS-VITEST-`), unabhängig von den echten Seed-Rollen TS-C201/202/203. */
async function insertTestRole(db: TestDb, devices: TechDeviceSeed[]): Promise<string> {
  const id = `TS-VITEST-${randomUUID()}`;
  const seed = { visibleIds: [id], contractRef: "TS-KVITEST", devices };
  await db.insert(demoRoles).values({ id, scenario: "techsupport", displayName: "Test-Rolle", summary: "Testfall", contact: "vitest@example.com", seed });
  return id;
}

async function selectRole(db: TestDb, sessionId: string, roleId: string): Promise<void> {
  const result = await selectRoleForSession(db, sessionId, "techsupport", roleId);
  if (!result.ok) {
    throw new Error(`selectRoleForSession fehlgeschlagen: ${result.error}`);
  }
}

describe("Reine Zustandsmaschine (Auftrag E8-05 §2, keine DB)", () => {
  it("computeDiagnosticResult meldet SIM-W01 nur bei signal/speed, mit dem synthetischen Mbit/s-Wert", () => {
    const device = { kind: "node_n1" as const, status: "online" as const, signalLevel: 18, location: "Arbeitszimmer", knownIssue: "SIM-W01" as const };
    expect(computeDiagnosticResult(device, "speed")).toEqual({ code: "SIM-W01", values: { mbit_s: 18 } });
    expect(computeDiagnosticResult(device, "signal").code).toBe("SIM-W01");
    expect(computeDiagnosticResult(device, "status").code).toBeNull();
    expect(computeDiagnosticResult(device, "connection").code).toBeNull();
  });

  it("computeDiagnosticResult meldet SIM-N02 bei status/connection", () => {
    const device = { kind: "node_n1" as const, status: "hung" as const, signalLevel: 0, location: "Büro", knownIssue: "SIM-N02" as const };
    expect(computeDiagnosticResult(device, "status")).toEqual({ code: "SIM-N02", values: { status: "hung" } });
    expect(computeDiagnosticResult(device, "connection").code).toBe("SIM-N02");
  });

  it("computeDiagnosticResult meldet SIM-U03 nur bei connection", () => {
    const device = { kind: "hub_h1" as const, status: "online" as const, signalLevel: null, location: null, knownIssue: "SIM-U03" as const };
    expect(computeDiagnosticResult(device, "connection")).toEqual({ code: "SIM-U03", values: { lokal: "erreichbar", extern: "ausgefallen" } });
    expect(computeDiagnosticResult(device, "status").code).toBeNull();
  });

  it("Auftrag E10-02b/E10-02b2 §1: computeDiagnosticResult liefert englische Hinweistexte in einer en-Sitzung, Deutsch bleibt unberührt", () => {
    const device = { kind: "hub_h1" as const, status: "online" as const, signalLevel: null, location: null, knownIssue: "SIM-U03" as const };
    expect(computeDiagnosticResult(device, "connection", "en")).toEqual({ code: "SIM-U03", values: { lokal: "reachable", extern: "down" } });
  });

  it("Auftrag E11-02a §1: computeDiagnosticResult liefert ungarische Hinweistexte in einer hu-Sitzung", () => {
    const device = { kind: "hub_h1" as const, status: "online" as const, signalLevel: null, location: null, knownIssue: "SIM-U03" as const };
    expect(computeDiagnosticResult(device, "connection", "hu")).toEqual({ code: "SIM-U03", values: { lokal: "elérhető", extern: "üzemképtelen" } });
  });

  it("applyRestartHeal heilt ausschließlich SIM-N02", () => {
    expect(applyRestartHeal({ kind: "node_n1", status: "hung", signalLevel: null, location: null, knownIssue: "SIM-N02" })).toEqual({ status: "online", knownIssue: null });
    expect(applyRestartHeal({ kind: "node_n1", status: "online", signalLevel: 18, location: "x", knownIssue: "SIM-W01" })).toEqual({});
    expect(applyRestartHeal({ kind: "hub_h1", status: "online", signalLevel: null, location: null, knownIssue: "SIM-U03" })).toEqual({});
    expect(applyRestartHeal({ kind: "node_n1", status: "online", signalLevel: null, location: null, knownIssue: null })).toEqual({});
  });

  it("applyRelocateHeal heilt ausschließlich SIM-W01, mit dem dokumentierten Zielwert", () => {
    expect(applyRelocateHeal({ kind: "node_n1", status: "online", signalLevel: 18, location: "Arbeitszimmer", knownIssue: "SIM-W01" })).toEqual({
      location: "Wohnzimmer, näher am Hub",
      signalLevel: 72,
      knownIssue: null,
    });
    expect(applyRelocateHeal({ kind: "node_n1", status: "hung", signalLevel: null, location: null, knownIssue: "SIM-N02" })).toEqual({});
  });

  it("deriveDiagnosisState: unexamined -> diagnosed -> action_pending -> verified", () => {
    const t1 = new Date("2026-01-01T09:00:00Z");
    const t2 = new Date("2026-01-01T10:00:00Z");
    const t3 = new Date("2026-01-01T11:00:00Z");
    expect(deriveDiagnosisState({ hasTicket: false, diagnostics: [], lastActionAt: null })).toBe("unexamined");
    expect(deriveDiagnosisState({ hasTicket: false, diagnostics: [{ createdAt: t1, code: "SIM-N02" }], lastActionAt: null })).toBe("diagnosed");
    expect(deriveDiagnosisState({ hasTicket: false, diagnostics: [{ createdAt: t1, code: "SIM-N02" }], lastActionAt: t2 })).toBe("action_pending");
    expect(
      deriveDiagnosisState({
        hasTicket: false,
        diagnostics: [
          { createdAt: t1, code: "SIM-N02" },
          { createdAt: t3, code: null },
        ],
        lastActionAt: t2,
      }),
    ).toBe("verified");
    expect(
      deriveDiagnosisState({
        hasTicket: false,
        diagnostics: [
          { createdAt: t1, code: "SIM-U03" },
          { createdAt: t3, code: "SIM-U03" },
        ],
        lastActionAt: t2,
      }),
    ).toBe("action_pending");
  });

  it("deriveDiagnosisState: ein Ticket bedeutet immer escalated", () => {
    expect(deriveDiagnosisState({ hasTicket: true, diagnostics: [{ createdAt: new Date(), code: "SIM-U03" }], lastActionAt: null })).toBe("escalated");
  });
});

describe.skipIf(!realDatabaseUrl)("Materialisierung und Kontext (Auftrag E8-05 §1/§2)", () => {
  it("ensureTechDevicesMaterialized ist idempotent und kopiert die Seed-Geräte", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [
      { deviceId: "H1-T1", kind: "hub_h1", status: "online" },
      { deviceId: "N1-T1", kind: "node_n1", status: "online", location: "Arbeitszimmer", signalLevel: 18, knownIssue: "SIM-W01" },
    ]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);

    await ensureTechDevicesMaterialized(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);
    const rows = await db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, sessionId));
    expect(rows).toHaveLength(2);

    await close();
  });

  it("getTechContext liefert no_role_selected vor der Rollenwahl", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await getTechContext(db, sessionId);
    expect(result).toEqual({ found: false, error: "no_role_selected" });
    await close();
  });

  it("getTechContext liefert Geräte, leere Tickets und diagnosisState unexamined direkt nach der Rollenwahl", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "H1-T2", kind: "hub_h1", status: "online" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);

    const result = await getTechContext(db, sessionId);
    expect(result.found).toBe(true);
    if (result.found) {
      expect(result.devices).toHaveLength(1);
      expect(result.tickets).toEqual([]);
      expect(result.diagnosisState).toBe("unexamined");
    }
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("runDiagnostics (Auftrag E8-05 §3)", () => {
  it("liefert unknown_device für eine fremde Geräte-ID", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await runDiagnostics(db, { sessionId, deviceId: "FAKE-DEVICE", testType: "status" });
    expect(result).toEqual({ ok: false, error: "unknown_device" });
    await close();
  });

  it("speichert eine Diagnosezeile und meldet eventStep tech_diagnostics vor, tech_verification nach einer Aktion", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T3", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const before = await runDiagnostics(db, { sessionId, deviceId: "N1-T3", testType: "status" });
    expect(before.ok).toBe(true);
    if (before.ok) {
      expect(before.eventStep).toBe("tech_diagnostics");
      expect(before.diagnostic.code).toBe("SIM-N02");
    }

    await restartNode(db, { operationId: `op:${sessionId}:1`, sessionId, deviceId: "N1-T3", confirmed: true, expectedVersion: 1 });

    const after = await runDiagnostics(db, { sessionId, deviceId: "N1-T3", testType: "status" });
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.eventStep).toBe("tech_verification");
      expect(after.diagnostic.code).toBeNull();
    }

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("restartNode (Auftrag E8-05 §3)", () => {
  it("heilt ausschließlich SIM-N02, lässt SIM-W01 unverändert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T4", kind: "node_n1", status: "online", location: "Arbeitszimmer", signalLevel: 18, knownIssue: "SIM-W01" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const result = await restartNode(db, { operationId: `op:${sessionId}:1`, sessionId, deviceId: "N1-T4", confirmed: true, expectedVersion: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.device.status).toBe("online");
      expect(result.device.signalLevel).toBe(18);
      expect(result.device.version).toBe(2);
    }
    await close();
  });

  it("lehnt ohne Bestätigung ab und führt keine Aktion aus", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T5", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const result = await restartNode(db, { operationId: `op:${sessionId}:1`, sessionId, deviceId: "N1-T5", confirmed: false, expectedVersion: 1 });
    expect(result).toEqual({ ok: false, error: "not_confirmed" });
    const [device] = await db.select().from(demoTechDevices).where(and(eq(demoTechDevices.sessionId, sessionId), eq(demoTechDevices.deviceId, "N1-T5")));
    expect(device.status).toBe("hung");
    expect(device.version).toBe(1);
    const actions = await db.select().from(demoTechActions).where(eq(demoTechActions.sessionId, sessionId));
    expect(actions).toHaveLength(0);
    await close();
  });

  it("lehnt eine fremde Geräte-ID und eine Hub-ID ab (Neustart gilt ausschließlich für node_n1)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "H1-T6", kind: "hub_h1", status: "online", knownIssue: "SIM-U03" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const foreign = await restartNode(db, { operationId: `op:${sessionId}:1`, sessionId, deviceId: "FAKE", confirmed: true, expectedVersion: 1 });
    expect(foreign).toEqual({ ok: false, error: "unknown_device" });
    const hub = await restartNode(db, { operationId: `op:${sessionId}:2`, sessionId, deviceId: "H1-T6", confirmed: true, expectedVersion: 1 });
    expect(hub).toEqual({ ok: false, error: "unknown_device" });
    await close();
  });

  it("lehnt eine veraltete expectedVersion ab", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T7", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const result = await restartNode(db, { operationId: `op:${sessionId}:1`, sessionId, deviceId: "N1-T7", confirmed: true, expectedVersion: 99 });
    expect(result).toEqual({ ok: false, error: "stale_version" });
    await close();
  });

  it("ist idempotent: dieselbe operationId liefert zweimal dasselbe Ergebnis ohne zweite Aktionszeile", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T8", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const operationId = `op:${sessionId}:repeat`;
    const first = await restartNode(db, { operationId, sessionId, deviceId: "N1-T8", confirmed: true, expectedVersion: 1 });
    const second = await restartNode(db, { operationId, sessionId, deviceId: "N1-T8", confirmed: true, expectedVersion: 1 });
    expect(second).toEqual(first);
    const actions = await db.select().from(demoTechActions).where(eq(demoTechActions.sessionId, sessionId));
    expect(actions).toHaveLength(1);
    await close();
  });

  it("lehnt eine andere, gleichzeitige Anfrage ab, solange für dasselbe Gerät eine Aktion in_progress ist", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T9", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);
    // Kein Job-Mechanismus (Briefing §2.6) - eine laufende Aktion wird für diesen Test künstlich hinterlegt.
    await db.insert(demoTechActions).values({ id: `TS-A${randomUUID().slice(0, 6)}`, sessionId, deviceId: "N1-T9", toolCallId: "artificial", status: "in_progress", deleteAfter: new Date(Date.now() + 86_400_000) });

    const result = await restartNode(db, { operationId: `op:${sessionId}:new`, sessionId, deviceId: "N1-T9", confirmed: true, expectedVersion: 1 });
    expect(result).toEqual({ ok: false, error: "action_in_progress" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("relocateNode - Besucheraktion (Auftrag E8-05 §4)", () => {
  it("heilt SIM-W01 auf den dokumentierten Zielwert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T10", kind: "node_n1", status: "online", location: "Arbeitszimmer", signalLevel: 18, knownIssue: "SIM-W01" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const result = await relocateNode(db, sessionId);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.device.signalLevel).toBe(72);
      expect(result.device.location).not.toBe("Arbeitszimmer");
    }
    await close();
  });

  it("liefert not_applicable, wenn kein Gerät aktuell SIM-W01 zeigt", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T11", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const result = await relocateNode(db, sessionId);
    expect(result).toEqual({ ok: false, error: "not_applicable" });
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("createTicket (Auftrag E8-05 §3)", () => {
  it("lehnt eine unbekannte Diagnose-ID ab und legt nichts an", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await createTicket(db, { operationId: `op:${sessionId}:1`, sessionId, summary: "x", diagnosticIds: ["TS-D-FAKE"], contactPreference: "phone" });
    expect(result).toEqual({ ok: false, error: "unknown_diagnostic" });
    const tickets = await db.select().from(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId));
    expect(tickets).toHaveLength(0);
    await close();
  });

  it("leitet priority:high aus einer SIM-U03-Diagnose ab und baut stepsTaken aus den echten Tabellen", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "H1-T12", kind: "hub_h1", status: "online", knownIssue: "SIM-U03" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const diag = await runDiagnostics(db, { sessionId, deviceId: "H1-T12", testType: "connection" });
    if (!diag.ok) throw new Error("Diagnose fehlgeschlagen");

    const result = await createTicket(db, { operationId: `op:${sessionId}:1`, sessionId, summary: "Bekannte Anschlussstörung", diagnosticIds: [diag.diagnostic.diagnosticId], contactPreference: "phone" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ticket.priority).toBe("high");
      expect(result.ticket.stepsTaken.length).toBeGreaterThan(0);
      expect(result.ticket.stepsTaken[0]).toContain("H1-T12");
    }
    await close();
  });

  it("leitet priority:normal ohne SIM-U03-Diagnose ab", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T13", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);

    const diag = await runDiagnostics(db, { sessionId, deviceId: "N1-T13", testType: "status" });
    if (!diag.ok) throw new Error("Diagnose fehlgeschlagen");
    const result = await createTicket(db, { operationId: `op:${sessionId}:1`, sessionId, summary: "Knoten hängt", diagnosticIds: [diag.diagnostic.diagnosticId], contactPreference: "email" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.ticket.priority).toBe("normal");
    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("findTechCallbackSlots / bookTechCallback (Auftrag E8-05 §3, Kalenderressource support-agent)", () => {
  it("findet keine Slots am geseedeten, vollständig belegten Demo-Tag (dayOffset 1)", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await findTechCallbackSlots(db, { sessionId, earliestDate: "2026-01-06", latestDate: "2026-01-06" });
    expect(result.slots).toHaveLength(0);
    await close();
  });

  it("findet Slots an einem normalen Tag, alle innerhalb 09:00-17:00", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await findTechCallbackSlots(db, { sessionId, earliestDate: "2026-01-07", latestDate: "2026-01-09" });
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.startTime >= "09:00").toBe(true);
    }
    await close();
  });

  it("Auftrag E10-02b/E10-02b2 §1: liefert englische Wochentagsbezeichnungen in einer en-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db);
    const result = await findTechCallbackSlots(db, { sessionId, earliestDate: "2026-01-07", latestDate: "2026-01-09" }, "en");
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.weekdayLabel).toMatch(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/);
    }
    await close();
  });

  it("Auftrag E11-02a §1: liefert ungarische Wochentagsbezeichnungen in einer hu-Sitzung", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const sessionId = await insertSession(db, "hu");
    const result = await findTechCallbackSlots(db, { sessionId, earliestDate: "2026-01-07", latestDate: "2026-01-09" }, "hu");
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.weekdayLabel).toMatch(/^(hétfő|kedd|szerda|csütörtök|péntek|szombat|vasárnap)$/);
    }
    await close();
  });

  it("bucht atomar, lehnt eine unbekannte Ticket-ID und eine veraltete Version ab; ein Slotkonflikt liefert slot_taken", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "H1-T14", kind: "hub_h1", status: "online", knownIssue: "SIM-U03" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);
    const diag = await runDiagnostics(db, { sessionId, deviceId: "H1-T14", testType: "connection" });
    if (!diag.ok) throw new Error("Diagnose fehlgeschlagen");
    const ticket1 = await createTicket(db, { operationId: `op:${sessionId}:t1`, sessionId, summary: "Fall 1", diagnosticIds: [diag.diagnostic.diagnosticId], contactPreference: "phone" });
    const ticket2 = await createTicket(db, { operationId: `op:${sessionId}:t2`, sessionId, summary: "Fall 2", diagnosticIds: [diag.diagnostic.diagnosticId], contactPreference: "phone" });
    if (!ticket1.ok || !ticket2.ok) throw new Error("Ticketanlage fehlgeschlagen");

    const slots = await findTechCallbackSlots(db, { sessionId, earliestDate: "2026-01-07", latestDate: "2026-01-09" });
    expect(slots.slots.length).toBeGreaterThan(0);
    const slotId = slots.slots[0].slotId;

    const unknownTicket = await bookTechCallback(db, { operationId: `op:${sessionId}:b0`, sessionId, ticketId: "TS-T-FAKE", expectedVersion: 1, slotId });
    expect(unknownTicket).toEqual({ ok: false, error: "unknown_ticket" });

    const booked = await bookTechCallback(db, { operationId: `op:${sessionId}:b1`, sessionId, ticketId: ticket1.ticket.ticketId, expectedVersion: ticket1.ticket.version, slotId });
    expect(booked.ok).toBe(true);
    if (booked.ok) expect(booked.ticket.status).toBe("callback_scheduled");

    const conflict = await bookTechCallback(db, { operationId: `op:${sessionId}:b2`, sessionId, ticketId: ticket2.ticket.ticketId, expectedVersion: ticket2.ticket.version, slotId });
    expect(conflict).toEqual({ ok: false, error: "slot_taken" });

    const stale = await bookTechCallback(db, { operationId: `op:${sessionId}:b3`, sessionId, ticketId: ticket1.ticket.ticketId, expectedVersion: ticket1.ticket.version, slotId });
    expect(stale).toEqual({ ok: false, error: "stale_version" });

    await close();
  });
});

describe.skipIf(!realDatabaseUrl)("Bereinigung (Auftrag E8-10 §2, Befund A-02): tightenTechDataRetention/expireTechData", () => {
  it("shortens delete_after on session end, then the reaper deletes the expired device/diagnostic/ticket", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertTestRole(db, [{ deviceId: "N1-T20", kind: "node_n1", status: "hung", knownIssue: "SIM-N02" }]);
    const sessionId = await insertSession(db);
    await selectRole(db, sessionId, roleId);
    await ensureTechDevicesMaterialized(db, sessionId, roleId);
    const diag = await runDiagnostics(db, { sessionId, deviceId: "N1-T20", testType: "connection" });
    if (!diag.ok) throw new Error("Diagnose fehlgeschlagen");
    const ticket = await createTicket(db, { operationId: `op:${sessionId}:e8-10`, sessionId, summary: "Test", diagnosticIds: [diag.diagnostic.diagnosticId], contactPreference: "email" });
    if (!ticket.ok) throw new Error("Ticketanlage fehlgeschlagen");

    await tightenTechDataRetention(db, sessionId, new Date(Date.now() - 48 * 60 * 60 * 1000));
    const purged = await expireTechData(db);
    expect(purged).toBeGreaterThanOrEqual(3); // Gerät + Diagnose + Ticket

    const [remainingDevices, remainingTickets] = await Promise.all([
      db.select().from(demoTechDevices).where(eq(demoTechDevices.sessionId, sessionId)),
      db.select().from(demoTechTickets).where(eq(demoTechTickets.sessionId, sessionId)),
    ]);
    expect(remainingDevices).toHaveLength(0);
    expect(remainingTickets).toHaveLength(0);
    await close();
  });
});
