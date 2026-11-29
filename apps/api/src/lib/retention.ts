import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db, DbOrTx } from "../db/client.js";
import { dataDeletionLog, elevenlabsCallReports, runtimeSettings, sessionAnalysisResults, sessionToolLogs, sessionTranscripts, sessions } from "../db/schema.js";
import { expireCalendarData, purgeCalendarDataForSession } from "./calendar.js";
import { expireSessionClientEvents, purgeClientEventsForSession } from "./client-events.js";
import { expireSessionReconnectHistory, purgeReconnectHistoryForSession } from "./session-reconnect.js";
import { deleteElevenLabsConversation, ElevenLabsError } from "./elevenlabs.js";
import { expireEmotiveData, purgeEmotiveDataForSession } from "./emotive.js";
import { expireHotelData, purgeHotelDataForSession } from "./hotel.js";
import { deleteExecutionsForSession, N8nApiError } from "./n8n.js";
import { expireRoleInstances } from "./roles.js";
import { expireServiceData, purgeServiceDataForSession } from "./service.js";
import { expireShopSessionData, purgeShopSessionDataForSession } from "./shop.js";
import { expireSessionEvents, expireToolCalls, purgeStepLogsForSession } from "./step-logs.js";
import { expireTechData, purgeTechDataForSession } from "./tech-simulator.js";
import { expireApplicationTickets, expireTicketEmails, expireTicketExceptions, expireTicketRedeemFailures } from "./tickets.js";

/**
 * Auftrag E7-03 §2: `delete_after = Gesprächsende + RETENTION_DAYS`
 * (Standard/Obergrenze 30 Tage, erzwungen bereits in `config.ts` selbst).
 */
export function computeDeleteAfter(config: Config, reference: Date): Date {
  return new Date(reference.getTime() + config.RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Entfernt sitzungstoken-ähnliche Felder rekursiv, bevor ein von ElevenLabs
 * gemeldeter Werkzeugaufruf gespeichert wird (Auftrag E7-03 §2: "request/response
 * ohne Sitzungstoken"). Unsere eigenen Werkzeuge (`routes/tools.ts`) erhalten das
 * Sitzungstoken als Aufrufparameter (`session_token`) - ein Agent, der diesen Wert
 * wörtlich als Werkzeugargument formuliert, darf ihn nicht unredigiert in
 * `session_tool_logs` landen lassen. Besucherdaten bleiben davon unberührt und
 * unverändert (nicht vertrauenswürdige Daten, CLAUDE.md Regel 6 - hier nur
 * strukturelle Redaktion nach Feldnamen, keine inhaltliche Auswertung).
 */
export function scrubSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(scrubSecrets);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = /session.?token/i.test(key) ? "[redacted]" : scrubSecrets(val);
    }
    return out;
  }
  return value;
}

/**
 * Bestleistungs-Extraktion eines Werkzeugnamens aus einem ElevenLabs-`tool_calls`-Eintrag
 * (Auftrag E7-03 §2). Das genaue Feld (`tool_name` vs. `name` vs. `toolName`) war per
 * WebFetch nicht unabhängig aus der Doku bestätigbar (nur die Turn-Struktur selbst,
 * siehe Bericht Restpunkte) - deshalb bewusst tolerant gegenüber mehreren Varianten
 * statt eine einzelne anzunehmen; ohne Treffer "unknown" statt eines Fehlers, damit ein
 * unerwartetes Format die Speicherung nicht blockiert (das Rohobjekt selbst bleibt in
 * `requestJson` vollständig erhalten).
 */
function extractToolName(toolCalls: unknown): string {
  const candidate = Array.isArray(toolCalls) ? toolCalls[0] : toolCalls;
  if (candidate && typeof candidate === "object") {
    const record = candidate as Record<string, unknown>;
    for (const key of ["tool_name", "toolName", "name"]) {
      const value = record[key];
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
    }
  }
  return "unknown";
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) collectStrings(val, out);
  }
}

/**
 * Auftrag E7-04 §2: flache Textzusammenfassung für die Postgres-Volltextsuche
 * (`session_transcripts.search_text`) - sammelt rekursiv jeden String-Wert aus dem rohen,
 * NICHT vertrauenswürdigen Transkript (CLAUDE.md Regel 6), unabhängig vom genauen ElevenLabs-
 * Feldschema (dasselbe "mehrere Varianten statt eine annehmen"-Muster wie `extractToolName`
 * oben - das genaue Turn-Schema war per WebFetch nicht unabhängig bestätigbar, siehe Bericht
 * E7-03 Restpunkt 6). Fließt ausschließlich in `to_tsvector(...)` ein, wird nirgends ausgeführt.
 */
export function extractTranscriptSearchText(transcript: unknown[]): string {
  const out: string[] = [];
  collectStrings(transcript, out);
  return out.join("\n").slice(0, 200_000);
}

export interface ConsentedCallData {
  transcript?: unknown[] | null;
  metadata: Record<string, unknown>;
}

/**
 * Speichert Transkript und daraus abgeleitetes Werkzeugprotokoll für eine
 * Sitzung mit erteilter Einwilligung (Auftrag E7-03 §2). Aufrufer (`routes/webhooks.ts`)
 * ruft dies genau einmal je `conversation_id` auf (Idempotenz kommt bereits aus dem
 * `elevenlabsCallReports`-Primärschlüssel-Insert davor) - kein eigener
 * Duplikat-Schutz hier nötig. Transkriptinhalte sind NICHT vertrauenswürdige Daten
 * (Konzept §8, CLAUDE.md Regel 6): werden ausschließlich als opakes JSON übernommen,
 * nie geparst/ausgewertet/als Anweisung interpretiert.
 */
export async function storeConsentedCallData(
  db: Db,
  config: Config,
  session: { id: string; endedAt: Date | null },
  data: ConsentedCallData,
): Promise<void> {
  const deleteAfter = computeDeleteAfter(config, session.endedAt ?? new Date());
  const transcript = data.transcript ?? [];
  const language = typeof data.metadata.language === "string" ? data.metadata.language : null;

  await db.insert(sessionTranscripts).values({
    sessionId: session.id,
    content: transcript,
    language,
    searchText: extractTranscriptSearchText(transcript),
    deleteAfter,
  });

  for (const turn of transcript) {
    if (!turn || typeof turn !== "object") {
      continue;
    }
    const record = turn as Record<string, unknown>;
    if (record.tool_calls == null && record.tool_results == null) {
      continue;
    }
    await db.insert(sessionToolLogs).values({
      sessionId: session.id,
      toolName: extractToolName(record.tool_calls),
      requestJson: scrubSecrets(record.tool_calls ?? null),
      responseJson: scrubSecrets(record.tool_results ?? null),
      deleteAfter,
    });
  }
}

interface DeletionLogWrite {
  target: "local" | "elevenlabs" | "n8n" | "derived" | "call_report" | "domain";
  status: "done" | "skipped" | "failed";
  detail: string;
}

async function writeDeletionLog(db: DbOrTx, sessionId: string, entry: DeletionLogWrite): Promise<void> {
  await db.insert(dataDeletionLog).values({ sessionId, target: entry.target, status: entry.status, detail: entry.detail });
}

export interface PurgeResult {
  local: DeletionLogWrite;
  derived: DeletionLogWrite;
  domain: DeletionLogWrite;
  elevenlabs: DeletionLogWrite;
  n8n: DeletionLogWrite;
  callReport: DeletionLogWrite;
}

/**
 * Löscht alle gespeicherten Daten einer Sitzung an allen betroffenen
 * Speicherorten (Auftrag E7-03 §5, Konzept §8, Etappenplan §9) und schreibt für
 * jeden der vier Zielorte GENAU eine `data_deletion_log`-Zeile - auch bei
 * Fehlern/wenn es nichts zu tun gab ("skipped" ist kein stiller Nicht-Effekt,
 * sondern ein protokolliertes Ergebnis). Aufrufbar mehrfach für dieselbe Sitzung
 * (Widerruf nach bereits abgelaufener Frist, erneuter Admin-Löschauftrag nach dem
 * Reaper) - jeder Aufruf hinterlässt seine eigene Protokollzeile, kein Soft-Delete,
 * kein Überschreiben vorheriger Zeilen.
 */
export async function purgeSessionData(db: Db, config: Config, sessionId: string, reason: string): Promise<PurgeResult> {
  const [session] = await db
    .select({ elevenlabsConversationId: sessions.elevenlabsConversationId, startedAt: sessions.startedAt, endedAt: sessions.endedAt })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  const [transcriptsDeleted, toolLogsDeleted] = await db.transaction(async (tx) => {
    const t = await tx.delete(sessionTranscripts).where(eq(sessionTranscripts.sessionId, sessionId)).returning({ id: sessionTranscripts.id });
    const l = await tx.delete(sessionToolLogs).where(eq(sessionToolLogs.sessionId, sessionId)).returning({ id: sessionToolLogs.id });
    return [t.length, l.length];
  });
  const local: DeletionLogWrite = {
    target: "local",
    status: "done",
    detail: `${transcriptsDeleted} Transkript(e), ${toolLogsDeleted} Werkzeugprotokoll-Eintrag/Einträge gelöscht (Grund: ${reason}).`,
  };
  await writeDeletionLog(db, sessionId, local);

  const analysisDeleted = await db.delete(sessionAnalysisResults).where(eq(sessionAnalysisResults.sessionId, sessionId)).returning({ id: sessionAnalysisResults.id });
  const derived: DeletionLogWrite = {
    target: "derived",
    status: "done",
    detail: `${analysisDeleted.length} abgeleitete(s) Analyseergebnis(se) gelöscht (Grund: ${reason}).`,
  };
  await writeDeletionLog(db, sessionId, derived);

  // Auftrag E8-10 §2 (Befund A-02): Widerruf/manueller Admin-Löschauftrag muss die
  // Service-/Technik-/Hotel-Fachdaten der Sitzung SOFORT mitlöschen, nicht erst über den
  // 24h-Fristenlauf (`expireRetainedData` unten) - vor diesem Auftrag tat das keine der drei
  // Fachlogiken, auch Hotel nicht. Reihenfolge nach FK: `demo_service_orders`/
  // `demo_service_cases`/`demo_tech_tickets` referenzieren `demo_appointments.id` ohne
  // `onDelete` (schema.ts) - Service/Technik/Hotel MÜSSEN vor dem Kalender gelöscht werden.
  const domainRowsPurged =
    (await purgeServiceDataForSession(db, sessionId)) +
    (await purgeTechDataForSession(db, sessionId)) +
    (await purgeHotelDataForSession(db, sessionId)) +
    // Auftrag E15-01 §4: Patientenservice (`emotive`), alle sieben `demo_emotive_*`-Tabellen.
    (await purgeEmotiveDataForSession(db, sessionId)) +
    // Auftrag E8-12 §8 (Restpunkt E8-10 §3): dieselbe sofortige Bereinigung für die
    // sitzungsbezogenen Shop-Tabellen (demo_stock/demo_carts/demo_orders/demo_operations/
    // demo_shop_complaints/demo_shop_restock_notifications) - vor dem Kalender, unabhängig davon.
    (await purgeShopSessionDataForSession(db, sessionId)) +
    (await purgeCalendarDataForSession(db, sessionId)) +
    // Auftrag E8-14 §1: Verbindungs-Telemetrie (session_client_events) läuft über denselben
    // Sofort-Widerruf wie die übrigen synthetischen Betriebsdaten oben.
    (await purgeClientEventsForSession(db, sessionId)) +
    // Auftrag E8-14 §2: dieselbe Sofortlöschung für die Neuaufbau-Historie.
    (await purgeReconnectHistoryForSession(db, sessionId)) +
    // Auftrag E9-01 Teil C4: dieselbe Sofortlöschung für die Schrittprotokolle (session_events/tool_calls).
    (await purgeStepLogsForSession(db, sessionId));
  const domain: DeletionLogWrite = {
    target: "domain",
    status: "done",
    detail: `${domainRowsPurged} Fachdaten-Zeile(n) aus Service/Technik/Hotel/Emotive/Kalender/Verbindungs-Telemetrie/Neuaufbau-Historie/Schrittprotokoll gelöscht (Grund: ${reason}).`,
  };
  await writeDeletionLog(db, sessionId, domain);

  // Auftrag E7-06 §2 (E7-05-Pruefbericht.md §3.7): eigener Zielort im data_deletion_log, wie
  // Transkript/Werkzeugprotokoll/abgeleitete Ergebnisse oben - Betriebszahlen (Minutenkontingent,
  // Kostenschätzung) hängen nicht an dieser Tabelle, siehe Kommentar an `elevenlabsCallReports`
  // in `db/schema.ts`.
  const callReportsDeleted = await db.delete(elevenlabsCallReports).where(eq(elevenlabsCallReports.sessionId, sessionId)).returning({ conversationId: elevenlabsCallReports.conversationId });
  const callReport: DeletionLogWrite = {
    target: "call_report",
    status: "done",
    detail: `${callReportsDeleted.length} ElevenLabs-Gesprächsbericht(e) gelöscht (Grund: ${reason}).`,
  };
  await writeDeletionLog(db, sessionId, callReport);

  let elevenlabs: DeletionLogWrite;
  if (!session?.elevenlabsConversationId) {
    elevenlabs = { target: "elevenlabs", status: "skipped", detail: "Keine ElevenLabs-Konversation für diese Sitzung bekannt." };
  } else if (!config.ELEVENLABS_API_KEY) {
    elevenlabs = { target: "elevenlabs", status: "skipped", detail: "ELEVENLABS_API_KEY nicht konfiguriert." };
  } else {
    try {
      await deleteElevenLabsConversation(config, session.elevenlabsConversationId);
      elevenlabs = { target: "elevenlabs", status: "done", detail: `Konversation ${session.elevenlabsConversationId} bei ElevenLabs gelöscht (oder bereits nicht mehr vorhanden).` };
    } catch (error) {
      const detail = error instanceof ElevenLabsError ? `${error.code}: ${error.message}` : "Unbekannter Fehler bei der ElevenLabs-Löschung.";
      elevenlabs = { target: "elevenlabs", status: "failed", detail };
    }
  }
  await writeDeletionLog(db, sessionId, elevenlabs);

  // Auftrag E7-03b §3/§4: n8n-Ausführungen werden über den exakten `x-simeas-session`-Header
  // im Ausführungsdatensatz zugeordnet (live bestätigt, siehe Bericht E7-03b) - das
  // Sitzungsintervall dient nur der Vorauswahl in `deleteExecutionsForSession`, nicht der
  // Löschentscheidung selbst. Wie bei ElevenLabs: Fehler werden toleriert und protokolliert,
  // nie geworfen.
  let n8n: DeletionLogWrite;
  if (!config.N8N_API_KEY) {
    n8n = { target: "n8n", status: "skipped", detail: "N8N_API_KEY nicht konfiguriert." };
  } else if (!session?.startedAt) {
    n8n = { target: "n8n", status: "skipped", detail: "Keine Sitzungsstartzeit bekannt - keine Werkzeugaufrufe möglich, nichts zu löschen." };
  } else {
    try {
      const { deletedCount, failedCount } = await deleteExecutionsForSession(config, { id: sessionId, startedAt: session.startedAt, endedAt: session.endedAt });
      const failedNote = failedCount > 0 ? ` (${failedCount} Einzel-Fehler übersprungen, Löschung dieser Ausführung(en) nicht bestätigt)` : "";
      n8n = { target: "n8n", status: "done", detail: `${deletedCount} n8n-Ausführung(en) gelöscht (Grund: ${reason})${failedNote}.` };
    } catch (error) {
      const detail = error instanceof N8nApiError ? `${error.code}: ${error.message}` : "Unbekannter Fehler bei der n8n-Löschung.";
      n8n = { target: "n8n", status: "failed", detail };
    }
  }
  await writeDeletionLog(db, sessionId, n8n);

  return { local, derived, domain, elevenlabs, n8n, callReport };
}

/** Interner `runtime_settings`-Schlüssel für den letzten Reaper-Lauf (Auftrag E7-03 §6, analog `EMERGENCY_STOP_KEY`). */
const RETENTION_REAPER_LAST_RUN_KEY = "RETENTION_REAPER_LAST_RUN";

/** Auftrag E9-01 Teil C3: spätestens 24h nach Sitzungsstart, B2 §5b/§7. */
const SESSION_CLIENT_IP_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Auftrag E9-01 Teil C3: `sessions.client_ip` spätestens 24 Stunden nach Sitzungsstart löschen -
 * unabhängig vom Sitzungszustand (auch verwaiste/nie sauber beendete Sitzungen; der reguläre
 * Sitzungsend-Weg löscht bereits sofort, siehe `routes/session.ts` `/api/session/:id/end`).
 * `started_at` fehlt bei Sitzungen, die nie aktiv wurden - dort gilt ersatzweise `created_at`,
 * damit auch diese Zeilen sicher ablaufen. NULL-Werte im partiellen Unique-Index
 * `sessions_active_client_ip_idx` kollidieren nie miteinander (SQL: NULL <> NULL) - die Sperre
 * "eine aktive Sitzung je IP" bleibt für neu gestartete Sitzungen unverändert wirksam.
 */
export async function expireSessionClientIps(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - SESSION_CLIENT_IP_RETENTION_MS);
  const updated = await db
    .update(sessions)
    .set({ clientIp: null })
    .where(and(isNotNull(sessions.clientIp), sql`coalesce(${sessions.startedAt}, ${sessions.createdAt}) <= ${cutoff.toISOString()}`))
    .returning({ id: sessions.id });
  return updated.length;
}

export interface RetentionReaperRun {
  at: string;
  sessionsPurged: number;
}

export async function getRetentionReaperLastRun(db: DbOrTx): Promise<RetentionReaperRun | null> {
  const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, RETENTION_REAPER_LAST_RUN_KEY)).limit(1);
  if (!row || typeof row.value !== "object" || row.value === null) {
    return null;
  }
  const value = row.value as Partial<RetentionReaperRun>;
  return typeof value.at === "string" && typeof value.sessionsPurged === "number" ? (value as RetentionReaperRun) : null;
}

async function setRetentionReaperLastRun(db: DbOrTx, run: RetentionReaperRun): Promise<void> {
  await db
    .insert(runtimeSettings)
    .values({ key: RETENTION_REAPER_LAST_RUN_KEY, value: run, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: run, updatedAt: new Date(), updatedBy: null } });
}

/**
 * Fristenlauf (Auftrag E7-03 §4): findet alle Sitzungen mit mindestens einer
 * abgelaufenen Zeile (`delete_after <= now()`) in Transkript/Werkzeugprotokoll/
 * abgeleiteten Ergebnissen und löscht sie über `purgeSessionData` - dieselbe
 * Funktion wie beim manuellen Admin-Löschauftrag und beim Einwilligungswiderruf,
 * damit die 30-Tage-Frist "an allen betroffenen Speicherorten" gilt (Etappenplan
 * §9), nicht nur lokal. Reiner Hard-Delete, kein Soft-Delete-Flag.
 */
export async function expireRetainedData(
  db: Db,
  config: Config,
): Promise<{
  sessionsPurged: number;
  roleInstancesPurged: number;
  hotelRowsPurged: number;
  emotiveRowsPurged: number;
  serviceRowsPurged: number;
  techRowsPurged: number;
  shopRowsPurged: number;
  calendarRowsPurged: number;
  clientEventsPurged: number;
  reconnectHistoryPurged: number;
  sessionEventsPurged: number;
  toolCallsPurged: number;
  ticketEmailsAnonymized: number;
  ticketExceptionsPurged: number;
  sessionClientIpsCleared: number;
  applicationTicketsDeleted: number;
  ticketRedeemFailuresDeleted: number;
}> {
  const now = new Date();
  const expiredSessionIds = new Set<string>();
  for (const table of [sessionTranscripts, sessionToolLogs, sessionAnalysisResults] as const) {
    const rows = await db.selectDistinct({ sessionId: table.sessionId }).from(table).where(lte(table.deleteAfter, now));
    for (const row of rows) {
      expiredSessionIds.add(row.sessionId);
    }
  }
  // Auftrag E7-06 §2: abgelaufene elevenlabs_call_reports-Zeilen mit bekannter Sitzung laufen
  // über denselben, vollständigen Sitzungs-Purge wie die anderen Speicherorte (purgeSessionData
  // löscht die Zeile dort ohnehin mit, s. o.) - nur ihre sessionId muss hier zur Menge dazu.
  const expiredCallReportSessions = await db
    .selectDistinct({ sessionId: elevenlabsCallReports.sessionId })
    .from(elevenlabsCallReports)
    .where(and(lte(elevenlabsCallReports.deleteAfter, now), isNotNull(elevenlabsCallReports.sessionId)));
  for (const row of expiredCallReportSessions) {
    if (row.sessionId) expiredSessionIds.add(row.sessionId);
  }

  for (const sessionId of expiredSessionIds) {
    await purgeSessionData(db, config, sessionId, "retention_expired");
  }

  // Berichte, deren Webhook nie eine passende Sitzung fand (routes/webhooks.ts,
  // `sessionMatched:false`) durchlaufen purgeSessionData nie (das braucht eine sessionId) -
  // direkt löschen, ohne data_deletion_log-Zeile (deren sessionId ist NOT NULL, es gibt keine
  // Sitzung, an die sich ein Protokolleintrag hängen ließe).
  await db.delete(elevenlabsCallReports).where(and(lte(elevenlabsCallReports.deleteAfter, now), isNull(elevenlabsCallReports.sessionId)));

  // Auftrag E8-01 §3: `demo_role_instances` läuft über denselben Fristenlauf wie
  // Transkript/Werkzeugprotokoll/abgeleitete Ergebnisse, aber unabhängig davon (keine
  // Einwilligung nötig - synthetische Demodaten, keine Besucherdaten) und deshalb nicht über
  // `purgeSessionData` (das ist Konsens-/Löschnachweis-Logik für personenbezogene Daten).
  const roleInstancesPurged = await expireRoleInstances(db);

  // Auftrag E8-07 §"Sitzungsisolation": Hotel-Buchungen/Angebote/Gästewünsche laufen über
  // denselben Fristenlauf wie `demo_role_instances` - synthetische Demodaten, keine Einwilligung
  // nötig, deshalb nicht über `purgeSessionData` (das ist Konsens-/Löschnachweis-Logik für
  // personenbezogene Daten).
  const hotelRowsPurged = await expireHotelData(db);
  // Auftrag E15-01 §4: derselbe 24h-Fristenlauf für `demo_emotive_*` (synthetische Demodaten, keine Einwilligung nötig).
  const emotiveRowsPurged = await expireEmotiveData(db);

  // Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung für Service-/Technik-Fachdaten, bisher
  // fehlend (Docs/Etappen/E8-09-Audit.md §3.10). Reihenfolge nach FK: `demo_service_orders`/
  // `demo_service_cases`/`demo_tech_tickets` referenzieren `demo_appointments.id` ohne
  // `onDelete` (schema.ts) - Service/Technik MÜSSEN vor dem Kalender laufen.
  const serviceRowsPurged = await expireServiceData(db);
  const techRowsPurged = await expireTechData(db);
  // Auftrag E8-12 §8 (Restpunkt E8-10 §3): derselbe 24h-Fristenlauf für die sitzungsbezogenen
  // Shop-Tabellen, unabhängig von Einwilligung (synthetische Demodaten, wie Hotel/Service/Technik).
  const shopRowsPurged = await expireShopSessionData(db);
  const calendarRowsPurged = await expireCalendarData(db);
  // Auftrag E8-14 §1: derselbe 24h-Fristenlauf für Verbindungs-Telemetrie, unabhängig von
  // Einwilligung (synthetische Betriebsdaten, wie Rolleninstanzen/Hotel/Service/Technik/Shop oben).
  const clientEventsPurged = await expireSessionClientEvents(db);
  // Auftrag E8-14 §2: derselbe 24h-Fristenlauf für die Neuaufbau-Historie.
  const reconnectHistoryPurged = await expireSessionReconnectHistory(db);
  // Auftrag E9-01 Teil C4: 30-Tage-Fristenlauf für die Schrittprotokolle (session_events/tool_calls,
  // B2 §5b), unabhängig von Einwilligung - siehe lib/step-logs.ts.
  const sessionEventsPurged = await expireSessionEvents(db);
  const toolCallsPurged = await expireToolCalls(db);

  // Auftrag E9-01 Teil C1/C2/C3: Ticket-E-Mail-Anonymisierung, Admin-Ausnahmen, client_ip -
  // unabhängig von Einwilligung/`purgeSessionData` (siehe jeweilige Funktionskommentare).
  const ticketEmailsAnonymized = await expireTicketEmails(db);
  const ticketExceptionsPurged = await expireTicketExceptions(db);
  const sessionClientIpsCleared = await expireSessionClientIps(db);
  // Auftrag E9-04 §A6: 90-Tage-Löschfrist für Bewerbercode-Zeilen, unabhängig von den übrigen
  // Fristen oben (siehe Funktionskommentar in lib/tickets.ts).
  const applicationTicketsDeleted = await expireApplicationTickets(db);
  // Auftrag E9-04c §A5: 24-Stunden-Löschfrist für die Drosselungszeilen des Code-only-Wegs,
  // unabhängig von den übrigen Fristen oben (siehe Funktionskommentar in lib/tickets.ts).
  const ticketRedeemFailuresDeleted = await expireTicketRedeemFailures(db);

  const result = {
    sessionsPurged: expiredSessionIds.size,
    roleInstancesPurged,
    hotelRowsPurged,
    emotiveRowsPurged,
    serviceRowsPurged,
    techRowsPurged,
    shopRowsPurged,
    calendarRowsPurged,
    clientEventsPurged,
    reconnectHistoryPurged,
    sessionEventsPurged,
    toolCallsPurged,
    ticketEmailsAnonymized,
    ticketExceptionsPurged,
    sessionClientIpsCleared,
    applicationTicketsDeleted,
    ticketRedeemFailuresDeleted,
  };
  await setRetentionReaperLastRun(db, { at: now.toISOString(), sessionsPurged: result.sessionsPurged });
  return result;
}

export interface RetentionOverview {
  transcripts: number;
  toolLogs: number;
  analysisResults: number;
  oldestDeleteAfter: string | null;
  lastReaperRun: RetentionReaperRun | null;
}

/** `GET /api/admin/retention` (Auftrag E7-03 §6). */
export async function getRetentionOverview(db: DbOrTx): Promise<RetentionOverview> {
  const [[{ count: transcripts }], [{ count: toolLogs }], [{ count: analysisResults }], oldestTranscript, oldestToolLog, oldestAnalysis, lastReaperRun] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(sessionTranscripts),
    db.select({ count: sql<number>`count(*)` }).from(sessionToolLogs),
    db.select({ count: sql<number>`count(*)` }).from(sessionAnalysisResults),
    db.select({ deleteAfter: sessionTranscripts.deleteAfter }).from(sessionTranscripts).orderBy(sessionTranscripts.deleteAfter).limit(1),
    db.select({ deleteAfter: sessionToolLogs.deleteAfter }).from(sessionToolLogs).orderBy(sessionToolLogs.deleteAfter).limit(1),
    db.select({ deleteAfter: sessionAnalysisResults.deleteAfter }).from(sessionAnalysisResults).orderBy(sessionAnalysisResults.deleteAfter).limit(1),
    getRetentionReaperLastRun(db),
  ]);

  const candidates = [oldestTranscript[0]?.deleteAfter, oldestToolLog[0]?.deleteAfter, oldestAnalysis[0]?.deleteAfter].filter((value): value is Date => value instanceof Date);
  const oldestDeleteAfter = candidates.length > 0 ? new Date(Math.min(...candidates.map((d) => d.getTime()))).toISOString() : null;

  return {
    transcripts: Number(transcripts),
    toolLogs: Number(toolLogs),
    analysisResults: Number(analysisResults),
    oldestDeleteAfter,
    lastReaperRun,
  };
}
