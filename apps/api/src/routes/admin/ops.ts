import { ScenarioIdSchema } from "@simeas/shared";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { adminAudit, sessions, ticketEvents, tickets, toolCalls } from "../../db/schema.js";
import { scenarioModeStatus } from "../../lib/agents.js";
import { activateEmergencyStop, releaseEmergencyStop } from "../../lib/admin/emergency.js";
import { OPS_CHECK_STATUSES, evaluateOpsChecks } from "../../lib/admin/ops-alerts.js";
import { getEmergencyStopState, getSetting, listSettings, type SettingsOverviewEntry } from "../../lib/admin/runtime-settings.js";
import { getElevenLabsCreditsStatus } from "../../lib/elevenlabs-credits.js";
import { getElevenLabsAgentConfigState, getElevenLabsSweepState, runElevenLabsAgentConfigCheck, runElevenLabsSweep } from "../../lib/elevenlabs-retention.js";
import { errorBody } from "../../lib/errors.js";
import { createSmtpTransport, renderOpsAlertMail, type MailTransport } from "../../lib/mail.js";
import { budapestDayRange, getMinuteQuotaStatus, hashIp } from "../../lib/tickets.js";
import { requireAgentRole, verifyCsrf, verifyOrigin } from "./guards.js";

const ReasonBodySchema = z.object({ reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben.") });

const OpsAlertBodySchema = z.object({
  checks: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(100),
        status: z.enum(OPS_CHECK_STATUSES),
        message: z.string().trim().min(1).max(500),
      }),
    )
    .min(1),
});

// Auftrag E16-02 §5: `sweep: "run"` löscht bei ElevenLabs und ist nur in env=prod erlaubt.
const ElevenLabsCheckBodySchema = z.object({
  sweep: z.enum(["dry", "run", "skip"]),
  agentConfig: z.boolean(),
});

const ACTIVE_STATES = ["preparing", "connecting", "active"] as const;

export interface AdminOpsRouteDeps extends RouteDeps {
  /** Nur für Tests: ersetzt den echten SMTP-Transport (Auftrag E12-04c §3, analog AdminDataRouteDeps). */
  mailTransport?: MailTransport;
}

export function registerAdminOpsRoutes(app: FastifyInstance, { config, db, mailTransport }: AdminOpsRouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  const agentOnly = [verifyOrigin(config), verifyCsrf(), requireAgentRole()];

  app.post("/api/admin/emergency-stop", { preHandler: mutating }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await activateEmergencyStop(db, config, {
      adminUserId: request.adminSession!.adminUserId,
      role: request.adminSession!.role,
      reason: parsed.data.reason,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true, ...result });
  });

  app.post("/api/admin/emergency-stop/release", { preHandler: mutating }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await releaseEmergencyStop(db, config, {
      adminUserId: request.adminSession!.adminUserId,
      role: request.adminSession!.role,
      reason: parsed.data.reason,
      ipHash: hashIp(request.ip),
    });
    reply.send({ ok: true, ...result });
  });

  app.get("/api/admin/overview", async (_request, reply) => {
    const [emergency, quota, scenariosEnabled, settings, credits, elevenlabsRetention, elevenlabsAgentConfig] = await Promise.all([
      getEmergencyStopState(db),
      getMinuteQuotaStatus(db, config),
      getSetting(db, config, "SCENARIOS_ENABLED"),
      listSettings(db, config),
      getElevenLabsCreditsStatus(db, config),
      getElevenLabsSweepState(db),
      getElevenLabsAgentConfigState(db),
    ]);
    const maintenance = settings.find((s: SettingsOverviewEntry) => s.key === "MAINTENANCE_MODE")?.value === true;
    const demoState: "normal" | "maintenance" | "emergency_stop" = emergency.active ? "emergency_stop" : maintenance ? "maintenance" : "normal";

    const [{ count: activeSessions }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(inArray(sessions.state, ACTIVE_STATES));

    // Auftrag E8-10b §2: Teilmenge von `activeSessions` mit einem Testticket (eigene
    // Hotline-Tests des Betreibers) - getrennt ausgewiesen, damit die "echte" Auslastung auf
    // einen Blick erkennbar bleibt.
    const [{ count: activeSessionsTest }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .innerJoin(tickets, eq(sessions.ticketId, tickets.id))
      .where(and(inArray(sessions.state, ACTIVE_STATES), eq(tickets.kind, "test")));

    const { start: dayStart, end: dayEnd } = budapestDayRange();
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));

    // Tickets heute (Auftrag E7-01 §4): "angefordert"/"eingelöst"/"Mailfehler" werden aus dem
    // Audit-Journal `ticket_events` abgeleitet (Quelle), NICHT aus einer eigenen Zählung
    // abgelehnter Anfragen (Wegwerf-Domain/Kontingent/IP-Rate) - diese erzeugen bewusst keine
    // Ticketzeile (Enumeration-Schutz, siehe `lib/tickets.ts` requestTicket) und sind deshalb
    // nicht rückwirkend zählbar. "ausgestellt" zählt neue Ticketzeilen (nicht Neuversände).
    const ticketEventCounts = await db
      .select({ type: ticketEvents.type, count: sql<number>`count(*)` })
      .from(ticketEvents)
      .where(gte(ticketEvents.createdAt, dayStart))
      .groupBy(ticketEvents.type);
    const countFor = (type: string) => Number(ticketEventCounts.find((row) => row.type === type)?.count ?? 0);
    const issuedToday = countFor("issued");
    const resentToday = countFor("resent");

    // Fehler der letzten 24h (Auftrag E7-01 §4, Quelle benennen): fehlgeschlagene Werkzeugaufrufe
    // (`tool_calls.status='failed'`) und fehlgeschlagene Mailzustellungen (`ticket_events` Typ
    // "mail_failed") - beide bereits bestehende Fehlerquellen, keine neue Fehlertabelle.
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [[{ count: toolCallsFailed }], [{ count: mailFailed }], [{ count: codeOnlyGlobalThrottled }], [{ count: eventsRejected }]] = await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(toolCalls).where(and(eq(toolCalls.status, "failed"), gte(toolCalls.createdAt, since24h))),
      db.select({ count: sql<number>`count(*)` }).from(ticketEvents).where(and(eq(ticketEvents.type, "mail_failed"), gte(ticketEvents.createdAt, since24h))),
      // Auftrag E9-04c §A3: die globale Bremse des Code-only-Wegs protokolliert höchstens einmal je
      // Stunde einen Eintrag in `admin_audit` (siehe `lib/tickets.ts` logGlobalThrottleOncePerHour) -
      // dieselbe Warnzählung wie bei toolCallsFailed/mailFailed oben, keine neue Mechanik.
      db.select({ count: sql<number>`count(*)` }).from(adminAudit).where(and(eq(adminAudit.action, "ticket.code_only_global_throttle"), gte(adminAudit.createdAt, since24h))),
      // Auftrag E14-01 §3: von POST /api/internal/events mit 400 abgewiesene Ereignismeldungen
      // (`routes/internal.ts`, Marker "internal_event_rejected") - bisher nirgends gezählt.
      db.select({ count: sql<number>`count(*)` }).from(adminAudit).where(and(eq(adminAudit.action, "internal_event.rejected"), gte(adminAudit.createdAt, since24h))),
    ]);

    // Kostenschätzung (Auftrag E7-01 §4): Summe der von ElevenLabs per Post-Call-Webhook
    // gemeldeten Credits (sessions.elevenlabs_cost_credits) - NULL für Sitzungen ohne
    // Webhook-Antwort (noch nicht eingetroffen oder Sitzung ohne Ticket). Keine erfundene
    // Euro-Umrechnung: nur mit gesetztem CREDIT_PRICE_EUR (Euro je 1000 Credits) angezeigt.
    const [[{ credits: creditsToday }], [{ credits: creditsMonth }]] = await Promise.all([
      db
        .select({ credits: sql<number>`coalesce(sum(${sessions.elevenlabsCostCredits}), 0)` })
        .from(sessions)
        .where(gte(sessions.startedAt, dayStart)),
      db
        .select({ credits: sql<number>`coalesce(sum(${sessions.elevenlabsCostCredits}), 0)` })
        .from(sessions)
        .where(gte(sessions.startedAt, monthStart)),
    ]);

    // Auftrag E8-01 §7: je Szenario zusätzlich zur Freischaltung, ob ein Agent konfiguriert ist
    // (nur Anzeige) - so ist im Dashboard sofort sichtbar, warum ein freigeschaltetes Szenario
    // trotzdem keine Sitzung annimmt.
    const scenarios = Object.fromEntries(
      ScenarioIdSchema.options.map((scenario) => [scenario, scenarioModeStatus(config, scenario, scenariosEnabled[scenario] !== false)]),
    );

    reply.send({
      demoState,
      emergency: emergency.active ? { reason: emergency.reason, since: emergency.since } : null,
      scenariosEnabled,
      scenarios,
      activeSessions: Number(activeSessions),
      activeSessionsTest: Number(activeSessionsTest),
      ticketsToday: {
        requested: issuedToday + resentToday,
        issued: issuedToday,
        redeemed: countFor("redeemed"),
        mailFailed: countFor("mail_failed"),
        dayRange: { start: dayStart.toISOString(), end: dayEnd.toISOString() },
      },
      minutes: {
        today: quota.dayMinutes,
        month: quota.monthMinutes,
        limitPerDay: await getSetting(db, config, "MAX_MINUTES_PER_DAY"),
        limitPerMonth: await getSetting(db, config, "MAX_MINUTES_PER_MONTH"),
      },
      errorsLast24h: {
        toolCallsFailed: Number(toolCallsFailed),
        mailFailed: Number(mailFailed),
        codeOnlyGlobalThrottled: Number(codeOnlyGlobalThrottled),
        eventsRejected: Number(eventsRejected),
        total: Number(toolCallsFailed) + Number(mailFailed) + Number(codeOnlyGlobalThrottled) + Number(eventsRejected),
        source:
          "tool_calls.status=failed, ticket_events.type=mail_failed, admin_audit.action=ticket.code_only_global_throttle, admin_audit.action=internal_event.rejected",
      },
      costEstimate: {
        note: "Schätzung, Credits laut Post-Call-Webhook (sessions.elevenlabs_cost_credits) - keine Euro-Garantie.",
        creditsToday: Number(creditsToday),
        creditsMonth: Number(creditsMonth),
        eurPer1000Credits: config.CREDIT_PRICE_EUR ?? null,
        eurEstimateToday: config.CREDIT_PRICE_EUR ? (Number(creditsToday) / 1000) * config.CREDIT_PRICE_EUR : null,
        eurEstimateMonth: config.CREDIT_PRICE_EUR ? (Number(creditsMonth) / 1000) * config.CREDIT_PRICE_EUR : null,
      },
      // Auftrag E12-01 §4: nur Zählwerte/Statusfelder, keine ElevenLabs-Konto-/Rechnungsdaten.
      credits: {
        status: credits.status,
        usedCredits: credits.snapshot.usedCredits,
        totalCredits: credits.snapshot.totalCredits,
        remainingCredits: credits.snapshot.remainingCredits,
        percentRemaining: credits.snapshot.percentRemaining,
        tier: credits.snapshot.tier,
        nextResetAt: credits.snapshot.nextResetAt ? credits.snapshot.nextResetAt.toISOString() : null,
        fetchedAt: credits.snapshot.fetchedAt.toISOString(),
        warnPercent: credits.warnPercent,
        blockRemaining: credits.blockRemaining,
      },
      // Auftrag E16-02 §5: Ergebnis des letzten ElevenLabs-Aufräumlaufs/Konfigurationswächters (null = noch nie gelaufen).
      elevenlabsRetention: elevenlabsRetention ?? null,
      elevenlabsAgentConfig: elevenlabsAgentConfig ?? null,
    });
  });

  /**
   * Auftrag E12-04c §3: nimmt den Prüfbericht von `deploy/scripts/ops-check.sh` entgegen
   * (Agentenzugang, loopback-only wie `/api/admin/analysis/claim`) und verschickt bei
   * Zustandswechsel/anhaltend kritischem Zustand eine Mail über den bestehenden SMTP-Weg.
   * Ohne `OPS_ALERT_EMAIL` wird nur protokolliert, kein Versandversuch - das ist kein Fehler
   * (der Auftrag erlaubt ausdrücklich, die Variable zunächst unset zu lassen).
   */
  app.post("/api/admin/ops/alert", { preHandler: agentOnly }, async (request, reply) => {
    const parsed = OpsAlertBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", parsed.error.issues[0]?.message ?? "Ungültiger Prüfbericht."));
      return;
    }

    const { transitions } = await evaluateOpsChecks(db, parsed.data.checks);
    const toNotify = transitions.filter((t) => t.notify);

    if (toNotify.length === 0) {
      reply.send({ ok: true, transitions, mailed: false });
      return;
    }

    if (!config.OPS_ALERT_EMAIL) {
      request.log.warn({ checks: toNotify.map((t) => `${t.key}:${t.previousStatus ?? "?"}->${t.status}`) }, "Ops-Alarm ohne OPS_ALERT_EMAIL - nur protokolliert");
      reply.send({ ok: true, transitions, mailed: false });
      return;
    }

    const transport = mailTransport ?? createSmtpTransport(config);
    if (!transport) {
      request.log.warn("Ops-Alarm: OPS_ALERT_EMAIL gesetzt, aber SMTP nicht konfiguriert - nur protokolliert");
      reply.send({ ok: true, transitions, mailed: false });
      return;
    }

    try {
      await transport.sendMail(renderOpsAlertMail({ to: config.OPS_ALERT_EMAIL, env: config.SIMEAS_ENV, transitions: toNotify }));
      reply.send({ ok: true, transitions, mailed: true });
    } catch (error) {
      request.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Ops-Warnmail fehlgeschlagen");
      reply.send({ ok: true, transitions, mailed: false });
    }
  });

  /**
   * Auftrag E16-02 §5: stößt Trockenlauf/Lauf des ElevenLabs-Aufräumlaufs und den Konfigurationswächter
   * auf Anforderung an (Agentenzugang, nur Loopback - wie `/api/admin/ops/alert`). `sweep:"run"` löscht
   * bei ElevenLabs und ist deshalb nur in `SIMEAS_ENV=prod` erlaubt (sonst 409).
   */
  app.post("/api/admin/ops/elevenlabs-check", { preHandler: agentOnly }, async (request, reply) => {
    const parsed = ElevenLabsCheckBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", 'Body { "sweep": "dry"|"run"|"skip", "agentConfig": boolean } erforderlich.'));
      return;
    }
    if (parsed.data.sweep === "run" && config.SIMEAS_ENV !== "prod") {
      reply.status(409).send(errorBody("conflict", 'sweep "run" ist nur in der Produktivumgebung erlaubt.'));
      return;
    }
    const sweep = parsed.data.sweep === "skip" ? null : await runElevenLabsSweep(db, config, { dryRun: parsed.data.sweep === "dry" });
    const agentConfig = parsed.data.agentConfig ? await runElevenLabsAgentConfigCheck(db, config) : null;
    reply.send({ ok: true, sweep, agentConfig });
  });
}
