import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { sessionAnalysisResults, sessionToolLogs, sessionTranscripts, sessions } from "../../db/schema.js";
import { errorBody } from "../../lib/errors.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { getRetentionOverview, purgeSessionData } from "../../lib/retention.js";
import { hashIp } from "../../lib/tickets.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";
import { verifyCsrf, verifyOrigin } from "./guards.js";

const ReasonBodySchema = z.object({ reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben.") });

/**
 * Auftrag E7-03 §6: nur API - Transkript**inhalte** sind über keine dieser Routen abrufbar
 * (nur Kennzahlen: ob Daten vorliegen, Fristen, Einwilligungsstand). Admin-Ansichten folgen
 * in E7-04. `owner` und `agent` dürfen beides (Rechtematrix E7-01e §6, dieselbe
 * `mutating`-Absicherung wie in `data.ts`/`ops.ts` - für `agent` ohnehin übersprungen).
 */
export function registerAdminRetentionRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor den übrigen Prüfungen, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst.
  const requireUuidSessionId = requireUuidParam("id", 404, errorBody("not_found", "Sitzung nicht gefunden."));

  app.get<{ Params: { id: string } }>("/api/admin/sessions/:id/data", { preHandler: requireUuidSessionId }, async (request, reply) => {
    const [session] = await db
      .select({
        id: sessions.id,
        analysisConsent: sessions.analysisConsent,
        consentTextVersion: sessions.consentTextVersion,
        consentAt: sessions.consentAt,
        elevenlabsConversationId: sessions.elevenlabsConversationId,
      })
      .from(sessions)
      .where(eq(sessions.id, request.params.id))
      .limit(1);
    if (!session) {
      reply.status(404).send(errorBody("not_found", "Sitzung nicht gefunden."));
      return;
    }

    const [[transcript], [{ count: toolLogCount }], [{ count: analysisResultCount }]] = await Promise.all([
      db.select({ deleteAfter: sessionTranscripts.deleteAfter, language: sessionTranscripts.language }).from(sessionTranscripts).where(eq(sessionTranscripts.sessionId, session.id)).limit(1),
      db.select({ count: sql<number>`count(*)` }).from(sessionToolLogs).where(eq(sessionToolLogs.sessionId, session.id)),
      db.select({ count: sql<number>`count(*)` }).from(sessionAnalysisResults).where(eq(sessionAnalysisResults.sessionId, session.id)),
    ]);

    // Auftrag E7-03 §6: "ohne Transkriptinhalt" - nur ob ein Transkript existiert und seine Frist.
    reply.send({
      sessionId: session.id,
      analysisConsent: session.analysisConsent,
      consentTextVersion: session.consentTextVersion,
      consentAt: session.consentAt ? session.consentAt.toISOString() : null,
      hasTranscript: Boolean(transcript),
      transcriptLanguage: transcript?.language ?? null,
      transcriptDeleteAfter: transcript?.deleteAfter ? transcript.deleteAfter.toISOString() : null,
      toolLogCount: Number(toolLogCount),
      analysisResultCount: Number(analysisResultCount),
      hasElevenLabsConversation: Boolean(session.elevenlabsConversationId),
    });
  });

  app.post<{ Params: { id: string } }>("/api/admin/sessions/:id/purge", { preHandler: [requireUuidSessionId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const [session] = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, request.params.id)).limit(1);
    if (!session) {
      reply.status(404).send(errorBody("not_found", "Sitzung nicht gefunden."));
      return;
    }
    const result = await purgeSessionData(db, config, session.id, parsed.data.reason);
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: request.adminSession!.role,
      action: "session.purge_data",
      target: session.id,
      reason: parsed.data.reason,
      newValue: result,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true, result });
  });

  app.get("/api/admin/retention", async (_request, reply) => {
    const overview = await getRetentionOverview(db);
    reply.send(overview);
  });
}
