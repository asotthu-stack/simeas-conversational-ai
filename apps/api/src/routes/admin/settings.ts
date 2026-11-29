import type { ScenarioId } from "@simeas/shared";
import { ScenarioEnabledPatchSchema } from "@simeas/shared";
import { desc, lt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { adminAudit } from "../../db/schema.js";
import { isAgentConfigured } from "../../lib/agents.js";
import { errorBody } from "../../lib/errors.js";
import { isSettingKey, listSettings, setSetting } from "../../lib/admin/runtime-settings.js";
import { hashIp } from "../../lib/tickets.js";
import { verifyCsrf, verifyOrigin } from "./guards.js";

const PatchBodySchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
});

const AuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().datetime().optional(),
});

export function registerAdminSettingsRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];

  app.get("/api/admin/settings", async (_request, reply) => {
    reply.send({ settings: await listSettings(db, config) });
  });

  app.patch("/api/admin/settings", { preHandler: mutating }, async (request, reply) => {
    const parsed = PatchBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (key, value, reason (min. 5 Zeichen) erforderlich)."));
      return;
    }
    if (!isSettingKey(parsed.data.key)) {
      reply.status(400).send(errorBody("unknown_key", "Unbekannter Konfigurationsschlüssel."));
      return;
    }

    // Auftrag E9-02 §B1: ohne ANTHROPIC_API_KEY lässt sich der Qualitätsanalyse-Modus nicht auf
    // "claude_api" umschalten - 409 (nicht 400: der Wert selbst ist gültig, nur derzeit nicht
    // ausführbar), damit die Oberfläche das von einer echten Eingabeungültigkeit unterscheiden kann.
    if (parsed.data.key === "QUALITY_ANALYSIS_MODE" && parsed.data.value === "claude_api" && !config.ANTHROPIC_API_KEY) {
      reply.status(409).send(errorBody("analysis_not_configured", "ANTHROPIC_API_KEY ist nicht gesetzt - Modus \"claude_api\" derzeit nicht verfügbar."));
      return;
    }

    // Auftrag E8-01 §7: ein Szenario ohne konfigurierten Agenten lässt sich nicht freischalten -
    // so kann niemand versehentlich ein leeres Szenario öffentlich machen.
    if (parsed.data.key === "SCENARIOS_ENABLED") {
      const scenarioMap = ScenarioEnabledPatchSchema.safeParse(parsed.data.value);
      if (scenarioMap.success) {
        const missingAgent = Object.entries(scenarioMap.data)
          .filter(([, enabled]) => enabled === true)
          .map(([scenario]) => scenario)
          .find((scenario) => !isAgentConfigured(config, scenario as ScenarioId));
        if (missingAgent) {
          reply.status(400).send(errorBody("agent_not_configured", `Szenario "${missingAgent}" kann nicht freigeschaltet werden: kein Agent konfiguriert (ELEVENLABS_AGENT_ID_${missingAgent.toUpperCase()}).`));
          return;
        }
      }
    }

    const actor = request.adminSession!;
    const result = await setSetting(db, config, parsed.data.key, parsed.data.value, {
      adminUserId: actor.adminUserId,
      role: actor.role,
      reason: parsed.data.reason,
      ipHash: hashIp(request.ip),
    });
    if (!result.ok) {
      reply.status(400).send(errorBody("invalid_value", "Wert verletzt die Grenzen dieses Schlüssels."));
      return;
    }
    reply.send({ ok: true, key: parsed.data.key, oldValue: result.oldValue, newValue: result.newValue });
  });

  app.get("/api/admin/audit", async (request, reply) => {
    const parsed = AuditQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const conditions = parsed.data.cursor ? [lt(adminAudit.createdAt, new Date(parsed.data.cursor))] : [];
    const rows = await db
      // Auftrag E7-01 §4: "Keine Route gibt ... IP-Hashes aus" - ipHash bewusst nicht selektieren.
      .select({
        id: adminAudit.id,
        adminUserId: adminAudit.adminUserId,
        actorRole: adminAudit.actorRole,
        action: adminAudit.action,
        target: adminAudit.target,
        oldValue: adminAudit.oldValue,
        newValue: adminAudit.newValue,
        reason: adminAudit.reason,
        createdAt: adminAudit.createdAt,
      })
      .from(adminAudit)
      .where(conditions.length > 0 ? conditions[0] : undefined)
      .orderBy(desc(adminAudit.createdAt))
      .limit(parsed.data.limit);
    const nextCursor = rows.length === parsed.data.limit ? rows[rows.length - 1].createdAt.toISOString() : null;
    reply.send({ entries: rows, nextCursor });
  });
}
