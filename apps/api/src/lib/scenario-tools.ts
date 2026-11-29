import type { ReleasedWebLanguage, ScenarioId } from "@simeas/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import type { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { toolCalls } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { getSetting } from "./admin/runtime-settings.js";
import { errorBody } from "./errors.js";
import { recordEvent, resolveActiveSession, type SessionRow } from "./events.js";
import { computeStepLogDeleteAfter } from "./step-logs.js";

/**
 * Generischer Baustein für `/api/tools/<scenario>/<name>` (Auftrag E8-01 §6): dieselbe
 * Aufrufkette wie die fünf bestehenden Shop-Routen (`routes/tools.ts`) - `emergencyStopGate`,
 * Sitzungstoken, Szenario-Prüfung (ein Werkzeug des Szenarios X mit einer Sitzung des
 * Szenarios Y -> 403), `SCENARIOS_ENABLED`, `tool_calls`-Eintrag, `WorkflowEvent`-Emission bei
 * einem technischen Fehler - nur einmal geschrieben statt für jedes künftige Szenario erneut
 * (E8-03/05/07). Die fünf bestehenden Shop-Routen bleiben unverändert bestehen (Auftrag E8-01
 * §6: "dürfen ... umziehen, wenn dabei kein Verhalten ... sich ändert - sonst bleiben sie");
 * ihre pro Route unterschiedlichen Fallback-Antworten passen nicht verlustfrei in einen
 * einzigen generischen Baustein, siehe Bericht.
 */
export interface ScenarioToolContext<TBody> {
  db: Db;
  config: Config;
  session: SessionRow;
  toolCallId: string;
  body: TBody;
}

export interface RegisterScenarioToolOptions<TBody extends { session_token: string }, TResult> {
  scenario: ScenarioId;
  /** Name-Segment der Route (`/api/tools/<scenario>/<name>`). */
  name: string;
  requestSchema: z.ZodType<TBody>;
  handler: (ctx: ScenarioToolContext<TBody>) => Promise<TResult>;
  /**
   * Antwort bei einem technischen Fehler im Handler (Werkzeug bleibt HTTP 200, wie die
   * bestehenden Shop-Routen - der Sprachagent liest ein Ergebnisobjekt, keinen HTTP-Statuscode).
   * Als Funktion (Auftrag E10-02b §1.2), wenn die enthaltene `message` sprachabhängig ist -
   * bekommt `session.language` erst hier im Fehlerfall, nicht schon bei der Registrierung.
   */
  unavailableResponse: TResult | ((lang: ReleasedWebLanguage) => TResult);
  /** Kurzname für die WorkflowEvent-Anzeige bei einem technischen Fehler (Standard: `opts.name`). */
  stepId?: string;
  /**
   * Optionaler HTTP-Status für ein erfolgreich verarbeitetes (nicht geworfenes) Handler-Ergebnis
   * (Standard: 200, wie bisher - Auftrag E8-01 §6/Briefing §4.1: "erwartete fachliche
   * Ablehnungen" bleiben normalerweise 200 mit einem Fehlerfeld). Auftrag E8-03 §3: eine
   * fremde/unbekannte Auftrags-ID "gibt nichts preis" - dafür braucht `service_open_case`/
   * `service_commit_appointment` einen echten 404 statt eines weiteren 200-Fehlerfelds.
   */
  resolveStatus?: (result: TResult) => number;
}

export interface ScenarioToolDeps {
  db: Db;
  config: Config;
  gate: (request: FastifyRequest, reply: FastifyReply, done: HookHandlerDoneFunction) => void;
}

export function registerScenarioTool<TBody extends { session_token: string }, TResult>(
  app: FastifyInstance,
  deps: ScenarioToolDeps,
  opts: RegisterScenarioToolOptions<TBody, TResult>,
): void {
  const { db, config, gate } = deps;

  app.post(`/api/tools/${opts.scenario}/${opts.name}`, { preHandler: gate }, async (request, reply) => {
    const parsed = opts.requestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const session = await resolveActiveSession(db, parsed.data.session_token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    if (session.scenario !== opts.scenario) {
      reply.status(403).send(errorBody("scenario_mismatch", "Werkzeug gehört zu einem anderen Szenario als die Sitzung."));
      return;
    }
    // Auftrag E8-04 §1: Dry-Sitzungen (`session.mode === "dry"`, ausschließlich von
    // `routes/internal.ts`-Selbsttests angelegt, nie von einer echten Besuchersitzung erreichbar
    // - `POST /api/session/start` setzt `mode` nie auf "dry") übergehen die Freischaltprüfung,
    // damit ein Szenario schon vor `SCENARIOS_ENABLED` End-zu-Ende gegen n8n belegt werden kann.
    // Die öffentliche Freischaltsperre selbst (`PATCH /api/admin/settings` -> `400
    // agent_not_configured` ohne konfigurierten Agenten) bleibt unverändert - hier geht es nur
    // um die Werkzeugroute, nicht um die Freischaltung für echte Besucher.
    if (session.mode !== "dry") {
      const scenariosEnabled = await getSetting(db, config, "SCENARIOS_ENABLED");
      if (scenariosEnabled[opts.scenario] === false) {
        reply.status(503).send(errorBody("scenario_disabled", "Dieses Szenario ist derzeit nicht verfügbar."));
        return;
      }
    }

    const [toolCall] = await db
      .insert(toolCalls)
      .values({
        sessionId: session.id,
        tool: `${opts.scenario}_${opts.name}`,
        requestJson: parsed.data as Record<string, unknown>,
        status: "pending",
        deleteAfter: computeStepLogDeleteAfter(),
      })
      .returning({ id: toolCalls.id });

    const startedAt = Date.now();
    try {
      const result = await opts.handler({ db, config, session, toolCallId: toolCall.id, body: parsed.data });
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "succeeded", responseJson: result as Record<string, unknown>, durationMs }).where(eq(toolCalls.id, toolCall.id));
      reply.status(opts.resolveStatus ? opts.resolveStatus(result) : 200).send(result);
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      await db.update(toolCalls).set({ status: "failed", durationMs }).where(eq(toolCalls.id, toolCall.id));
      await recordEvent(db, session.id, {
        eventId: `${toolCall.id}:${opts.stepId ?? opts.name}:failed:1`,
        toolCallId: toolCall.id,
        executionId: "backend",
        workflowVersion: "1",
        stepId: opts.stepId ?? opts.name,
        attempt: 1,
        sourceSequence: 0,
        timestamp: new Date().toISOString(),
        status: "failed",
        display: { grund: "tool_unavailable" },
      });
      request.log.warn({ tool: opts.name, scenario: opts.scenario, detail: error instanceof Error ? error.message : String(error) }, "Szenario-Werkzeug fehlgeschlagen");
      reply.status(200).send(typeof opts.unavailableResponse === "function" ? (opts.unavailableResponse as (lang: ReleasedWebLanguage) => TResult)(session.language) : opts.unavailableResponse);
    }
  });
}
