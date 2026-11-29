import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { dataDeletionLog, sessionAnalysisResults, sessionToolLogs, sessionTranscripts, sessions, toolCalls } from "../../db/schema.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { errorBody } from "../../lib/errors.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";

const SearchQuerySchema = z.object({
  q: z.string().trim().min(2, "Suchbegriff braucht mindestens 2 Zeichen."),
  scenario: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  onlyWithFindings: z.coerce.boolean().optional(),
});

/** Grober Kontextausschnitt um den ersten Suchwortstamm (nur Anzeige, kein `ts_headline` nötig). */
function snippetFor(text: string, q: string): string {
  const firstWord = q.trim().split(/\s+/)[0] ?? "";
  const idx = firstWord ? text.toLowerCase().indexOf(firstWord.toLowerCase()) : -1;
  const anchor = idx === -1 ? 0 : idx;
  const start = Math.max(0, anchor - 60);
  const end = Math.min(text.length, anchor + 140);
  const snippet = text.slice(start, end).trim();
  return start > 0 ? `…${snippet}` : snippet;
}

/**
 * Auftrag E8-10 §5 (Befund A-06): Dauer je Werkzeugaufruf für die Anzeige im Admin-
 * Sitzungsdetail. Gewählte Variante: JOIN mit `tool_calls` zur Lesezeit statt einer eigenen
 * `duration_ms`-Spalte auf `session_tool_logs` - `session_tool_logs` entsteht erst nachträglich
 * aus dem ElevenLabs-Transkript (`storeConsentedCallData`, keine eigene Zeitmessung, keine ID,
 * die auf `tool_calls` verweist), während `tool_calls` die tatsächlich mit `Date.now()`
 * gemessene Dauer JEDES `/api/tools/*`- bzw. `/api/session/:id/shop/*`-Aufrufs bereits trägt
 * (`routes/tools.ts`, `routes/shop-session.ts`). Eine zusätzliche Spalte auf
 * `session_tool_logs` würde denselben Wert nur zur Schreibzeit redundant kopieren (Migration,
 * Rückstandsgefahr bei künftigen Werkzeugen) - der Join bleibt dagegen immer aktuell. Da beide
 * Tabellen keinen gemeinsamen Fremdschlüssel haben, wird je Werkzeugname (`tool`/`toolName`)
 * nach Erstellungszeitpunkt geordnet paarweise zugeordnet (n-ter Aufruf eines Werkzeugs im
 * Transkript ↔ n-ter `tool_calls`-Eintrag desselben Werkzeugs) - innerhalb einer Sitzung laufen
 * Werkzeugaufrufe sequenziell (ein Gespräch, keine Parallelität), das ist damit eindeutig.
 */
async function loadToolCallDurationsByName(db: RouteDeps["db"], sessionId: string): Promise<Map<string, Array<number | null>>> {
  const rows = await db.select({ tool: toolCalls.tool, durationMs: toolCalls.durationMs }).from(toolCalls).where(eq(toolCalls.sessionId, sessionId)).orderBy(toolCalls.createdAt);
  const byTool = new Map<string, Array<number | null>>();
  for (const row of rows) {
    const list = byTool.get(row.tool) ?? [];
    list.push(row.durationMs);
    byTool.set(row.tool, list);
  }
  return byTool;
}

/**
 * Auftrag E7-04 §1/§2: Transkript-/Werkzeugprotokollansicht und Suche über eingewilligte,
 * nicht abgelaufene Gespräche. `owner` UND `agent` dürfen beides (Auftrag: "Rechte: owner und
 * agent") - der Agent braucht Lesezugriff, um Analyseaufträge tatsächlich bearbeiten zu können
 * (Konzept §8 Auswertungskette). Transkript-/Werkzeugprotokollinhalte sind NICHT vertrauenswürdige
 * Daten (CLAUDE.md Regel 6): werden ausschließlich unverändert durchgereicht, nie geparst/als
 * Anweisung ausgewertet - die Admin-SPA darf sie ebenfalls nie als HTML interpretieren oder
 * Links automatisch aktivieren (siehe `apps/web/src/admin/routes/SessionDetailPage.tsx`).
 */
export function registerAdminTranscriptRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor der Transkriptabfrage, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst.
  const requireUuidSessionId = requireUuidParam("id", 404, errorBody("not_found", "Sitzung nicht gefunden."));

  app.get<{ Params: { id: string } }>("/api/admin/sessions/:id/transcript", { preHandler: requireUuidSessionId }, async (request, reply) => {
    const [session] = await db.select({ id: sessions.id, analysisConsent: sessions.analysisConsent }).from(sessions).where(eq(sessions.id, request.params.id)).limit(1);
    if (!session) {
      reply.status(404).send(errorBody("not_found", "Sitzung nicht gefunden."));
      return;
    }

    // Auftrag §1: "jeder Abruf erzeugt einen Audit-Eintrag transcript.view mit Rolle" - unabhängig
    // vom Ergebnis (auch ohne Einwilligung/nach Ablauf), analog ticket.view_email aus E7-01.
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: request.adminSession!.role,
      action: "transcript.view",
      target: session.id,
    });

    if (!session.analysisConsent) {
      reply.send({ status: "no_consent", transcript: null, toolLogs: [], deletedAt: null });
      return;
    }

    const [transcript] = await db.select().from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, session.id)).limit(1);
    if (!transcript) {
      const [lastDeletion] = await db
        .select({ createdAt: dataDeletionLog.createdAt })
        .from(dataDeletionLog)
        .where(and(eq(dataDeletionLog.sessionId, session.id), eq(dataDeletionLog.target, "local")))
        .orderBy(desc(dataDeletionLog.createdAt))
        .limit(1);
      reply.send({ status: "deleted", transcript: null, toolLogs: [], deletedAt: lastDeletion ? lastDeletion.createdAt.toISOString() : null });
      return;
    }

    const toolLogs = await db.select().from(sessionToolLogs).where(eq(sessionToolLogs.sessionId, session.id)).orderBy(sessionToolLogs.createdAt);
    const durationsByTool = await loadToolCallDurationsByName(db, session.id);
    reply.send({
      status: "available",
      transcript: { content: transcript.content, language: transcript.language, deleteAfter: transcript.deleteAfter.toISOString() },
      toolLogs: toolLogs.map((log) => ({
        id: log.id,
        toolName: log.toolName,
        requestJson: log.requestJson,
        responseJson: log.responseJson,
        durationMs: durationsByTool.get(log.toolName)?.shift() ?? null,
        createdAt: log.createdAt.toISOString(),
      })),
      deletedAt: null,
    });
  });

  app.get("/api/admin/transcripts/search", async (request, reply) => {
    const parsed = SearchQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (q min. 2 Zeichen)."));
      return;
    }
    const { q, scenario, from, to, onlyWithFindings } = parsed.data;

    // Nur eingewilligte, nicht abgelaufene Transkripte: `analysis_consent=true` UND eine
    // vorhandene `session_transcripts`-Zeile (Ablauf/Widerruf löschen diese Zeile hart, siehe
    // `lib/retention.ts` purgeSessionData) - der INNER JOIN unten deckt Letzteres bereits ab.
    const conditions = [
      eq(sessions.analysisConsent, true),
      sql`to_tsvector('german', coalesce(${sessionTranscripts.searchText}, '')) @@ websearch_to_tsquery('german', ${q})`,
    ];
    if (scenario) conditions.push(eq(sessions.scenario, scenario));
    if (from) conditions.push(gte(sessions.createdAt, new Date(from)));
    if (to) conditions.push(lte(sessions.createdAt, new Date(to)));
    if (onlyWithFindings) {
      conditions.push(
        sql`exists (select 1 from ${sessionAnalysisResults} where ${sessionAnalysisResults.sessionId} = ${sessions.id} and ${sessionAnalysisResults.kind} = 'finding')`,
      );
    }

    const rows = await db
      .select({ sessionId: sessions.id, scenario: sessions.scenario, createdAt: sessions.createdAt, searchText: sessionTranscripts.searchText })
      .from(sessionTranscripts)
      .innerJoin(sessions, eq(sessionTranscripts.sessionId, sessions.id))
      .where(and(...conditions))
      .orderBy(desc(sessions.createdAt))
      .limit(50);

    const findingsCounts = new Map<string, number>();
    if (rows.length > 0) {
      const ids = rows.map((row) => row.sessionId);
      const counts = await db
        .select({ sessionId: sessionAnalysisResults.sessionId, count: sql<number>`count(*)` })
        .from(sessionAnalysisResults)
        .where(and(inArray(sessionAnalysisResults.sessionId, ids), eq(sessionAnalysisResults.kind, "finding")))
        .groupBy(sessionAnalysisResults.sessionId);
      for (const row of counts) {
        findingsCounts.set(row.sessionId, Number(row.count));
      }
    }

    reply.send({
      items: rows.map((row) => ({
        sessionId: row.sessionId,
        scenario: row.scenario,
        createdAt: row.createdAt.toISOString(),
        snippet: snippetFor(row.searchText ?? "", q),
        findingsCount: findingsCounts.get(row.sessionId) ?? 0,
      })),
    });
  });
}
