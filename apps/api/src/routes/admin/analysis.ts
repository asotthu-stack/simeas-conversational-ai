import { ANALYSIS_DIMENSIONS, ANALYSIS_JOB_STATES, CRITERION_RESULTS, type AnalysisDimension } from "@simeas/shared";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { analysisJobs, sessionAnalysisResults, sessions } from "../../db/schema.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { claimNextAnalysisJob } from "../../lib/admin/analysis.js";
import { errorBody } from "../../lib/errors.js";
import { computeDeleteAfter } from "../../lib/retention.js";
import { hashIp } from "../../lib/tickets.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";
import { requireAgentRole, verifyCsrf, verifyOrigin } from "./guards.js";

const DIMENSION_VALUES = ANALYSIS_DIMENSIONS as readonly string[];

const JobCreateBodySchema = z.object({
  sessionIds: z.array(z.string().uuid()).min(1),
  kind: z.string().trim().min(1).default("session_quality"),
  dimensions: z.array(z.enum(ANALYSIS_DIMENSIONS)).min(1),
  promptHint: z.string().trim().max(2000).optional(),
});

const JobsQuerySchema = z.object({
  state: z.enum(ANALYSIS_JOB_STATES).optional(),
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const ReasonBodySchema = z.object({ reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben.") });

const SourceSchema = z
  .object({
    sessionId: z.string(),
    turnIndex: z.number().int().nonnegative().optional(),
    timestamp: z.string().optional(),
    eventId: z.string().optional(),
  })
  .refine((source) => source.turnIndex !== undefined || source.timestamp !== undefined || source.eventId !== undefined, {
    message: "Quelle braucht turnIndex, timestamp oder eventId.",
  });

const FindingInputSchema = z.object({
  dimension: z.enum(ANALYSIS_DIMENSIONS),
  severity: z.enum(["info", "minor", "major", "critical"]),
  summary: z.string().trim().min(1),
  suggestion: z.string().trim().optional(),
  sources: z.array(SourceSchema).min(1, "Ein Befund braucht mindestens eine Quelle."),
  criterionResult: z.enum(CRITERION_RESULTS).optional(),
});

const ResultBodySchema = z.object({ findings: z.array(FindingInputSchema) });
const FailBodySchema = z.object({ error: z.string().trim().min(1) });

/** Auftrag E8-10 §4 (Befund A-04): eine Abfrage für alle betroffenen `sessionIds` statt N+1. */
async function loadSessionScenarios(db: RouteDeps["db"], sessionIds: readonly string[]): Promise<Record<string, string>> {
  const uniqueIds = [...new Set(sessionIds)];
  if (uniqueIds.length === 0) return {};
  const rows = await db.select({ id: sessions.id, scenario: sessions.scenario }).from(sessions).where(inArray(sessions.id, uniqueIds));
  return Object.fromEntries(rows.map((row) => [row.id, row.scenario]));
}

function jobToView(row: typeof analysisJobs.$inferSelect, sessionScenarios: Record<string, string>) {
  return {
    id: row.id,
    sessionIds: row.sessionIds,
    kind: row.kind,
    dimensions: row.dimensions,
    promptHint: row.promptHint,
    requestedByRole: row.requestedByRole,
    state: row.state,
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    sessionScenarios: Object.fromEntries(row.sessionIds.filter((id) => id in sessionScenarios).map((id) => [id, sessionScenarios[id]])),
  };
}

/**
 * Analyse-Warteschlange (Auftrag E7-04 §3, ADR-010): das Backend führt selbst keine Analyse
 * aus und ruft kein Modell auf - es verwaltet nur Aufträge, die ein Claude-Code-Agent auf
 * demselben VPS über den bestehenden Agentenzugang abholt/beliefert. Auftragserstellung/-liste/
 * -abbruch stehen `owner` UND `agent` offen (Rechtematrix E7-01e §6 fortgeschrieben); die drei
 * eigentlichen Arbeiterrouten (`claim`/`result`/`fail`) sind per `requireAgentRole()` auf die
 * Rolle `agent` beschränkt (Auftrag: "Agentenschnittstelle (agent, loopback)").
 */
export function registerAdminAnalysisRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  const agentOnly = [verifyOrigin(config), verifyCsrf(), requireAgentRole()];
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor den übrigen Prüfungen, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst.
  const requireUuidJobId = requireUuidParam("id", 404, errorBody("not_found", "Analyseauftrag nicht gefunden."));

  app.post("/api/admin/analysis/jobs", { preHandler: mutating }, async (request, reply) => {
    const parsed = JobCreateBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (sessionIds, dimensions erforderlich)."));
      return;
    }
    const { sessionIds, kind, dimensions, promptHint } = parsed.data;
    const found = await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.id, sessionIds));
    if (found.length !== new Set(sessionIds).size) {
      reply.status(400).send(errorBody("bad_request", "Mindestens eine sessionId existiert nicht."));
      return;
    }

    const actor = request.adminSession!;
    const [row] = await db
      .insert(analysisJobs)
      .values({
        sessionIds,
        kind,
        dimensions,
        promptHint: promptHint ?? null,
        requestedByAdminUserId: actor.adminUserId,
        requestedByRole: actor.role,
      })
      .returning({ id: analysisJobs.id });
    await insertAudit(db, {
      adminUserId: actor.adminUserId,
      actorRole: actor.role,
      action: "analysis_job.create",
      target: row.id,
      newValue: { sessionIds, kind, dimensions },
      ipHash: hashIp(request.ip),
    });
    reply.status(201).send({ ok: true, id: row.id });
  });

  app.get("/api/admin/analysis/jobs", async (request, reply) => {
    const parsed = JobsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { state, cursor, limit } = parsed.data;
    const conditions = [];
    if (state) conditions.push(eq(analysisJobs.state, state));
    if (cursor) conditions.push(lt(analysisJobs.createdAt, new Date(cursor)));
    const rows = await db
      .select()
      .from(analysisJobs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(analysisJobs.createdAt))
      .limit(limit);
    const nextCursor = rows.length === limit ? rows[rows.length - 1].createdAt.toISOString() : null;
    const scenarios = await loadSessionScenarios(db, rows.flatMap((row) => row.sessionIds));
    reply.send({ items: rows.map((row) => jobToView(row, scenarios)), nextCursor });
  });

  app.get<{ Params: { id: string } }>("/api/admin/analysis/jobs/:id", { preHandler: requireUuidJobId }, async (request, reply) => {
    const [job] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, request.params.id)).limit(1);
    if (!job) {
      reply.status(404).send(errorBody("not_found", "Analyseauftrag nicht gefunden."));
      return;
    }
    const findings = await db.select().from(sessionAnalysisResults).where(eq(sessionAnalysisResults.analysisJobId, job.id)).orderBy(desc(sessionAnalysisResults.createdAt));
    const scenarios = await loadSessionScenarios(db, job.sessionIds);
    reply.send({ ...jobToView(job, scenarios), findings: findings.map(findingToView) });
  });

  app.post<{ Params: { id: string } }>("/api/admin/analysis/jobs/:id/cancel", { preHandler: [requireUuidJobId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const [job] = await db.select({ id: analysisJobs.id, state: analysisJobs.state }).from(analysisJobs).where(eq(analysisJobs.id, request.params.id)).limit(1);
    if (!job) {
      reply.status(404).send(errorBody("not_found", "Analyseauftrag nicht gefunden."));
      return;
    }
    if (job.state !== "queued" && job.state !== "claimed") {
      reply.status(409).send(errorBody("already_finished", "Auftrag ist bereits abgeschlossen."));
      return;
    }
    await db.update(analysisJobs).set({ state: "cancelled", error: parsed.data.reason, finishedAt: new Date() }).where(eq(analysisJobs.id, job.id));
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: request.adminSession!.role,
      action: "analysis_job.cancel",
      target: job.id,
      reason: parsed.data.reason,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true });
  });

  // --- Agentenschnittstelle (Auftrag §3: "agent, loopback") -------------------

  app.post("/api/admin/analysis/claim", { preHandler: agentOnly }, async (request, reply) => {
    const job = await claimNextAnalysisJob(db, request.adminSession!.adminUserId);
    if (!job) {
      reply.send({ ok: true, job: null });
      return;
    }
    const scenarios = await loadSessionScenarios(db, job.sessionIds);
    reply.send({ ok: true, job: jobToView(job, scenarios) });
  });

  app.post<{ Params: { id: string } }>("/api/admin/analysis/jobs/:id/result", { preHandler: [requireUuidJobId, ...agentOnly] }, async (request, reply) => {
    const parsed = ResultBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", parsed.error.issues[0]?.message ?? "Ungültige Befunde."));
      return;
    }
    const [job] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, request.params.id)).limit(1);
    if (!job) {
      reply.status(404).send(errorBody("not_found", "Analyseauftrag nicht gefunden."));
      return;
    }
    if (job.state !== "claimed" || job.claimedBy !== request.adminSession!.adminUserId) {
      reply.status(409).send(errorBody("not_claimed", "Auftrag ist nicht von diesem Aufrufer beansprucht."));
      return;
    }
    const jobSessionIds = new Set(job.sessionIds);
    for (const finding of parsed.data.findings) {
      if (!finding.sources.some((source) => jobSessionIds.has(source.sessionId))) {
        reply.status(400).send(errorBody("bad_request", "Jeder Befund braucht eine Quelle aus einer der Sitzungen dieses Auftrags."));
        return;
      }
    }

    let created = 0;
    for (const finding of parsed.data.findings) {
      const primarySessionId = finding.sources.find((source) => jobSessionIds.has(source.sessionId))!.sessionId;
      const [session] = await db.select({ endedAt: sessions.endedAt }).from(sessions).where(eq(sessions.id, primarySessionId)).limit(1);
      const deleteAfter = computeDeleteAfter(config, session?.endedAt ?? new Date());
      await db.insert(sessionAnalysisResults).values({
        sessionId: primarySessionId,
        analysisJobId: job.id,
        kind: "finding",
        dimension: finding.dimension,
        severity: finding.severity,
        summary: finding.summary,
        suggestion: finding.suggestion ?? null,
        sources: finding.sources,
        status: "open",
        resultJson: finding,
        deleteAfter,
      });
      created++;
    }
    await db.update(analysisJobs).set({ state: "done", finishedAt: new Date() }).where(eq(analysisJobs.id, job.id));
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: "agent",
      action: "analysis_job.result",
      target: job.id,
      newValue: { findingsCreated: created },
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true, findingsCreated: created });
  });

  app.post<{ Params: { id: string } }>("/api/admin/analysis/jobs/:id/fail", { preHandler: [requireUuidJobId, ...agentOnly] }, async (request, reply) => {
    const parsed = FailBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "error erforderlich."));
      return;
    }
    const [job] = await db.select().from(analysisJobs).where(eq(analysisJobs.id, request.params.id)).limit(1);
    if (!job) {
      reply.status(404).send(errorBody("not_found", "Analyseauftrag nicht gefunden."));
      return;
    }
    if (job.state !== "claimed" || job.claimedBy !== request.adminSession!.adminUserId) {
      reply.status(409).send(errorBody("not_claimed", "Auftrag ist nicht von diesem Aufrufer beansprucht."));
      return;
    }
    await db.update(analysisJobs).set({ state: "failed", error: parsed.data.error, finishedAt: new Date() }).where(eq(analysisJobs.id, job.id));
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: "agent",
      action: "analysis_job.fail",
      target: job.id,
      reason: parsed.data.error,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true });
  });
}

const CRITERION_RESULT_VALUES = CRITERION_RESULTS as readonly string[];

export function findingToView(row: typeof sessionAnalysisResults.$inferSelect) {
  const storedCriterionResult = (row.resultJson as { criterionResult?: unknown } | null)?.criterionResult;
  return {
    id: row.id,
    analysisJobId: row.analysisJobId,
    sessionId: row.sessionId,
    dimension: (row.dimension && DIMENSION_VALUES.includes(row.dimension) ? row.dimension : null) as AnalysisDimension | null,
    severity: row.severity,
    summary: row.summary,
    suggestion: row.suggestion,
    sources: row.sources ?? [],
    status: row.status,
    statusReason: row.statusReason,
    // Auftrag E8-10 §4 (Befund A-04): keine eigene Spalte - liegt im ohnehin gespeicherten
    // resultJson (Rohstand des vom Agenten gelieferten Findings), analog zu `dimension` oben
    // gegen die zulässigen Werte geprüft statt blind durchgereicht.
    criterionResult: (typeof storedCriterionResult === "string" && CRITERION_RESULT_VALUES.includes(storedCriterionResult) ? storedCriterionResult : null) as
      | "bestanden"
      | "nicht_bestanden"
      | "nicht_beurteilbar"
      | null,
    createdAt: row.createdAt.toISOString(),
  };
}
