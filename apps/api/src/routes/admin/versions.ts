import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { configVersions } from "../../db/schema.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { captureConfigVersion, diffConfigVersions, restoreConfigVersion } from "../../lib/admin/versions.js";
import { ElevenLabsError } from "../../lib/elevenlabs.js";
import { errorBody } from "../../lib/errors.js";
import { N8nApiError } from "../../lib/n8n.js";
import { hashIp } from "../../lib/tickets.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";
import { verifyCsrf, verifyOrigin } from "./guards.js";

const KindSchema = z.enum(["agent_prompt", "workflow"]);

const CaptureBodySchema = z.object({
  kind: KindSchema,
  externalId: z.string().trim().min(1),
  note: z.string().trim().max(500).optional(),
});

const ListQuerySchema = z.object({ kind: KindSchema.optional(), externalId: z.string().optional() });

const RestoreBodySchema = z.object({ reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben.") });

function versionToView(row: typeof configVersions.$inferSelect) {
  return {
    id: row.id,
    kind: row.kind,
    externalId: row.externalId,
    versionLabel: row.versionLabel,
    capturedAt: row.capturedAt.toISOString(),
    note: row.note,
    capturedByRole: row.capturedByRole,
  };
}

/**
 * Versionierung von Agent-Prompt und n8n-Workflows (Auftrag E7-04 §5, Etappenplan §9). Nur
 * lesende Erfassung (`capture`), serverseitiger Vergleich (`diff`) und eine bewusste
 * Rückführung (`restore`) - kein automatisches Veröffentlichen aufgrund einer Analyse
 * (Konzept §8). `owner` UND `agent` dürfen beides (Auftrag §7: "agent darf ... Versionen").
 */
export function registerAdminVersionRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor den übrigen Prüfungen, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst. `/diff` oben bleibt unberührt (Querystring,
  // kein Pfadparameter).
  const requireUuidVersionId = requireUuidParam("id", 404, errorBody("not_found", "Version nicht gefunden."));

  app.post("/api/admin/versions/capture", { preHandler: mutating }, async (request, reply) => {
    const parsed = CaptureBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (kind, externalId erforderlich)."));
      return;
    }
    const actor = request.adminSession!;
    try {
      const result = await captureConfigVersion(db, config, {
        kind: parsed.data.kind,
        externalId: parsed.data.externalId,
        note: parsed.data.note,
        actor: { adminUserId: actor.adminUserId, role: actor.role },
      });
      await insertAudit(db, {
        adminUserId: actor.adminUserId,
        actorRole: actor.role,
        action: "config_version.capture",
        target: `${parsed.data.kind}:${parsed.data.externalId}`,
        newValue: { versionLabel: result.versionLabel },
        ipHash: hashIp(request.ip),
      });
      reply.status(201).send({ ok: true, id: result.id, versionLabel: result.versionLabel });
    } catch (error) {
      const detail = error instanceof ElevenLabsError || error instanceof N8nApiError ? error.message : "Unbekannter Fehler bei der Erfassung.";
      reply.status(502).send(errorBody("capture_failed", detail));
    }
  });

  app.get("/api/admin/versions", async (request, reply) => {
    const parsed = ListQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const conditions = [];
    if (parsed.data.kind) conditions.push(eq(configVersions.kind, parsed.data.kind));
    if (parsed.data.externalId) conditions.push(eq(configVersions.externalId, parsed.data.externalId));
    const rows = await db
      .select()
      .from(configVersions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(configVersions.capturedAt))
      .limit(200);
    reply.send({ items: rows.map(versionToView) });
  });

  app.get<{ Params: { id: string } }>("/api/admin/versions/:id", { preHandler: requireUuidVersionId }, async (request, reply) => {
    const [row] = await db.select().from(configVersions).where(eq(configVersions.id, request.params.id)).limit(1);
    if (!row) {
      reply.status(404).send(errorBody("not_found", "Version nicht gefunden."));
      return;
    }
    reply.send({ ...versionToView(row), payload: row.payload });
  });

  app.get<{ Querystring: { from: string; to: string } }>("/api/admin/versions/diff", async (request, reply) => {
    const query = z.object({ from: z.string().min(1), to: z.string().min(1) }).safeParse(request.query);
    if (!query.success) {
      reply.status(400).send(errorBody("bad_request", "from und to (Versions-IDs) erforderlich."));
      return;
    }
    const [fromRow] = await db.select().from(configVersions).where(eq(configVersions.id, query.data.from)).limit(1);
    const [toRow] = await db.select().from(configVersions).where(eq(configVersions.id, query.data.to)).limit(1);
    if (!fromRow || !toRow) {
      reply.status(404).send(errorBody("not_found", "Version nicht gefunden."));
      return;
    }
    reply.send({ from: versionToView(fromRow), to: versionToView(toRow), diff: diffConfigVersions(fromRow.payload, toRow.payload) });
  });

  app.post<{ Params: { id: string } }>("/api/admin/versions/:id/restore", { preHandler: [requireUuidVersionId, ...mutating] }, async (request, reply) => {
    const parsed = RestoreBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const actor = request.adminSession!;
    let result;
    try {
      result = await restoreConfigVersion(db, config, request.params.id, { adminUserId: actor.adminUserId, role: actor.role });
    } catch (error) {
      const detail = error instanceof ElevenLabsError || error instanceof N8nApiError ? error.message : "Unbekannter Fehler bei der Rückführung.";
      reply.status(502).send(errorBody("restore_failed", detail));
      return;
    }
    if (!result.ok) {
      reply.status(404).send(errorBody("not_found", "Version nicht gefunden."));
      return;
    }
    await insertAudit(db, {
      adminUserId: actor.adminUserId,
      actorRole: actor.role,
      action: "config_version.restore",
      target: request.params.id,
      reason: parsed.data.reason,
      newValue: { preRestoreVersionId: result.preRestoreVersionId },
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true, preRestoreVersionId: result.preRestoreVersionId, restoredFromVersionId: result.restoredFromVersionId });
  });
}
