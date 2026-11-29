import { ANALYSIS_DIMENSIONS } from "@simeas/shared";
import { and, desc, eq, gte, lt, lte } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { sessionAnalysisResults } from "../../db/schema.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { errorBody } from "../../lib/errors.js";
import { hashIp } from "../../lib/tickets.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";
import { verifyCsrf, verifyOrigin } from "./guards.js";
import { findingToView } from "./analysis.js";

const FindingsQuerySchema = z.object({
  dimension: z.enum(ANALYSIS_DIMENSIONS).optional(),
  severity: z.enum(["info", "minor", "major", "critical"]).optional(),
  sessionId: z.string().optional(),
  status: z.enum(["open", "accepted", "rejected", "implemented"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const StatusBodySchema = z.object({
  status: z.enum(["open", "accepted", "rejected", "implemented"]),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
});

/**
 * Befundansicht (Auftrag E7-04 §4): Liste/Detail mit Filtern, jede Statusänderung erzeugt
 * einen `admin_audit`-Eintrag (`finding.status_update`) - das Änderungsprotokoll aus E7-01
 * bleibt damit die Nachvollziehbarkeit der Statushistorie, ohne die Befundtabelle selbst
 * append-only machen zu müssen (ein Befund wird bewusst angenommen/verworfen/umgesetzt).
 */
export function registerAdminFindingRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor den übrigen Prüfungen, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst.
  const requireUuidFindingId = requireUuidParam("id", 404, errorBody("not_found", "Befund nicht gefunden."));

  app.get("/api/admin/findings", async (request, reply) => {
    const parsed = FindingsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { dimension, severity, sessionId, status, from, to, cursor, limit } = parsed.data;
    const conditions = [eq(sessionAnalysisResults.kind, "finding")];
    if (dimension) conditions.push(eq(sessionAnalysisResults.dimension, dimension));
    if (severity) conditions.push(eq(sessionAnalysisResults.severity, severity));
    if (sessionId) conditions.push(eq(sessionAnalysisResults.sessionId, sessionId));
    if (status) conditions.push(eq(sessionAnalysisResults.status, status));
    if (from) conditions.push(gte(sessionAnalysisResults.createdAt, new Date(from)));
    if (to) conditions.push(lte(sessionAnalysisResults.createdAt, new Date(to)));
    if (cursor) conditions.push(lt(sessionAnalysisResults.createdAt, new Date(cursor)));

    const rows = await db
      .select()
      .from(sessionAnalysisResults)
      .where(and(...conditions))
      .orderBy(desc(sessionAnalysisResults.createdAt))
      .limit(limit);
    const nextCursor = rows.length === limit ? rows[rows.length - 1].createdAt.toISOString() : null;
    reply.send({ items: rows.map(findingToView), nextCursor });
  });

  app.get<{ Params: { id: string } }>("/api/admin/findings/:id", { preHandler: requireUuidFindingId }, async (request, reply) => {
    const [row] = await db
      .select()
      .from(sessionAnalysisResults)
      .where(and(eq(sessionAnalysisResults.id, request.params.id), eq(sessionAnalysisResults.kind, "finding")))
      .limit(1);
    if (!row) {
      reply.status(404).send(errorBody("not_found", "Befund nicht gefunden."));
      return;
    }
    reply.send(findingToView(row));
  });

  app.post<{ Params: { id: string } }>("/api/admin/findings/:id/status", { preHandler: [requireUuidFindingId, ...mutating] }, async (request, reply) => {
    const parsed = StatusBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (status, reason (min. 5 Zeichen) erforderlich)."));
      return;
    }
    const [row] = await db
      .select({ id: sessionAnalysisResults.id, status: sessionAnalysisResults.status })
      .from(sessionAnalysisResults)
      .where(and(eq(sessionAnalysisResults.id, request.params.id), eq(sessionAnalysisResults.kind, "finding")))
      .limit(1);
    if (!row) {
      reply.status(404).send(errorBody("not_found", "Befund nicht gefunden."));
      return;
    }
    const actor = request.adminSession!;
    await db
      .update(sessionAnalysisResults)
      .set({ status: parsed.data.status, statusReason: parsed.data.reason, statusUpdatedAt: new Date(), statusUpdatedBy: actor.adminUserId })
      .where(eq(sessionAnalysisResults.id, row.id));
    await insertAudit(db, {
      adminUserId: actor.adminUserId,
      actorRole: actor.role,
      action: "finding.status_update",
      target: row.id,
      oldValue: { status: row.status },
      newValue: { status: parsed.data.status },
      reason: parsed.data.reason,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true });
  });
}
