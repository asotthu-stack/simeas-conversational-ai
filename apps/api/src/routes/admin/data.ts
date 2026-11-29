import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { ReleasedWebLanguageSchema } from "@simeas/shared";
import { z } from "zod";
import type { RouteDeps } from "../session.js";
import { demoRoles, disposableOverrides, elevenlabsCallReports, sessionClientEvents, sessionEvents, sessions, ticketExceptions, tickets, type TicketKind } from "../../db/schema.js";
import { errorBody } from "../../lib/errors.js";
import { insertAudit } from "../../lib/admin/audit.js";
import { createSmtpTransport, queueTicketMailDelivery, type MailTransport } from "../../lib/mail.js";
import {
  adminBlockTicket,
  adminExtendTicket,
  adminResendTicket,
  adminUnblockTicket,
  budapestDayRange,
  hashIp,
  issueApplicationTicket,
  issueTestTicket,
  maskEmail,
  normalizeEmail,
} from "../../lib/tickets.js";
import { requireUuidParam } from "../../lib/uuid-guard.js";
import { requireOwnerRole, verifyCsrf, verifyOrigin } from "./guards.js";

export interface AdminDataRouteDeps extends RouteDeps {
  mailTransport?: MailTransport;
}

const SessionsQuerySchema = z.object({
  state: z.string().optional(),
  scenario: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  // Auftrag E8-10b §2: blendet Sitzungen aus, deren Ticket kind="test" trägt (eigene
  // Hotline-Tests des Betreibers) - Filter für Übersichtszahlen/Analyse-Auswahl.
  excludeTestSessions: z.coerce.boolean().optional(),
});

const TestTicketBodySchema = z.object({
  label: z.string().trim().min(1).max(60),
  budgetMinutes: z.number().int().min(15).max(240),
  validDays: z.number().int().min(1).max(7),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
});

const ApplicationTicketBodySchema = z.object({
  label: z.string().trim().min(1).max(80),
  budgetMinutes: z.number().int().min(5).max(60).default(30),
  validDays: z.number().int().min(1).max(60).default(14),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
  // Auftrag E10-02a (PM-Entscheidung): Sprache des ausgestellten Links, Standard Deutsch.
  language: ReleasedWebLanguageSchema.default("de"),
});

const TicketsQuerySchema = z.object({
  q: z.string().optional(),
  state: z.string().optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const ReasonBodySchema = z.object({ reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben.") });

const TicketExceptionBodySchema = z.object({
  email: z.string().trim().min(3).max(254),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date muss YYYY-MM-DD sein."),
  extraTickets: z.literal(1).default(1),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
});

const DisposableOverrideBodySchema = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "domain muss eine gültige Domain sein."),
  allow: z.boolean(),
  reason: z.string().trim().min(5, "Begründung muss mindestens 5 Zeichen haben."),
});

// Keine Route gibt Code-Hashes, Ticket-Token-Hashes, Sitzungstoken oder IP-Hashes aus
// (Auftrag E7-01 §4) - diese Liste dient als einzige Stelle, die ein Ticket-Datensatz
// für eine Admin-Antwort in ein sicheres Objekt übersetzt (maskierte/volle Adresse je
// nach Aufrufer gesteuert).
function ticketToAdminView(ticket: typeof tickets.$inferSelect, email: string) {
  return {
    id: ticket.id,
    email,
    issuedAt: ticket.issuedAt.toISOString(),
    expiresAt: ticket.expiresAt.toISOString(),
    budgetSeconds: ticket.budgetSeconds,
    consumedSeconds: ticket.consumedSeconds,
    state: ticket.state,
    mailState: ticket.mailState,
    mailError: ticket.mailError,
    resendCount: ticket.resendCount,
    attemptsFailed: ticket.attemptsFailed,
    blockedReason: ticket.blockedReason,
    adminExtended: ticket.adminExtendedAt !== null,
    kind: ticket.kind,
    label: ticket.label,
  };
}

export function registerAdminDataRoutes(app: FastifyInstance, { config, db, mailTransport }: AdminDataRouteDeps): void {
  const mutating = [verifyOrigin(config), verifyCsrf()];
  const transport = mailTransport ?? createSmtpTransport(config);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor den übrigen Prüfungen, damit eine
  // ungültige UUID keine Datenbankabfrage auslöst. Je eine Form pro bestehendem Fehlkörper.
  const requireUuidSessionId = requireUuidParam("id", 404, errorBody("not_found", "Sitzung nicht gefunden."));
  const requireUuidTicketId = requireUuidParam("id", 404, errorBody("not_found", "Ticket nicht gefunden."));
  const requireUuidTicketActionId = requireUuidParam("id", 404, errorBody("not_found", "Aktion nicht möglich."));

  // --- Sitzungen -----------------------------------------------------------
  app.get("/api/admin/sessions", async (request, reply) => {
    const parsed = SessionsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { state, scenario, from, to, cursor, limit, excludeTestSessions } = parsed.data;
    const conditions = [];
    if (state) conditions.push(eq(sessions.state, state));
    if (scenario) conditions.push(eq(sessions.scenario, scenario));
    if (from) conditions.push(gte(sessions.createdAt, new Date(from)));
    if (to) conditions.push(lte(sessions.createdAt, new Date(to)));
    if (cursor) conditions.push(lt(sessions.createdAt, new Date(cursor)));
    // Auftrag E8-10b §2: "not exists" statt eines Joins - trifft auch Sitzungen ohne Ticket
    // (ticket_id NULL, Testcode-Sitzung) korrekt, die zählen nie als Testticket-Sitzung.
    if (excludeTestSessions) conditions.push(sql`not exists (select 1 from ${tickets} where ${tickets.id} = ${sessions.ticketId} and ${tickets.kind} = 'test')`);

    const rows = await db
      .select()
      .from(sessions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(sessions.createdAt))
      .limit(limit);

    const ticketIds = [...new Set(rows.map((r) => r.ticketId).filter((id): id is string => id !== null))];
    const ticketMap = new Map<string, string>();
    const ticketKindMap = new Map<string, TicketKind>();
    if (ticketIds.length > 0) {
      const ticketLookup = await db.select({ id: tickets.id, emailDisplay: tickets.emailDisplay, kind: tickets.kind }).from(tickets).where(inArray(tickets.id, ticketIds));
      for (const t of ticketLookup) {
        ticketMap.set(t.id, maskEmail(t.emailDisplay));
        ticketKindMap.set(t.id, t.kind);
      }
    }

    const items = rows.map((row) => ({
      id: row.id,
      env: row.env,
      scenario: row.scenario,
      mode: row.mode,
      state: row.state,
      budgetSeconds: row.budgetSeconds,
      durationSeconds: row.startedAt ? Math.round(((row.endedAt ?? new Date()).getTime() - row.startedAt.getTime()) / 1000) : null,
      elevenlabsDurationSecs: row.elevenlabsDurationSecs,
      elevenlabsCostCredits: row.elevenlabsCostCredits,
      ticketEmailMasked: row.ticketId ? (ticketMap.get(row.ticketId) ?? null) : null,
      ticketKind: row.ticketId ? (ticketKindMap.get(row.ticketId) ?? null) : null,
      endReason: row.state,
      startedAt: row.startedAt ? row.startedAt.toISOString() : null,
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    const nextCursor = rows.length === limit ? rows[rows.length - 1].createdAt.toISOString() : null;
    reply.send({ items, nextCursor });
  });

  app.get<{ Params: { id: string } }>("/api/admin/sessions/:id", { preHandler: requireUuidSessionId }, async (request, reply) => {
    const [session] = await db.select().from(sessions).where(eq(sessions.id, request.params.id)).limit(1);
    if (!session) {
      reply.status(404).send(errorBody("not_found", "Sitzung nicht gefunden."));
      return;
    }
    const events = await db
      .select({
        sequence: sessionEvents.sequence,
        stepId: sessionEvents.stepId,
        status: sessionEvents.status,
        display: sessionEvents.display,
        timestamp: sessionEvents.timestamp,
        receivedAt: sessionEvents.receivedAt,
      })
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, session.id))
      .orderBy(asc(sessionEvents.sequence));

    // Auftrag E8-14 §1: Rohdaten für die "Verbindungsaufbau"-Zeitleiste.
    const clientEvents = await db
      .select({
        type: sessionClientEvents.type,
        clientTimestamp: sessionClientEvents.clientTimestamp,
        msSinceTokenReceived: sessionClientEvents.msSinceTokenReceived,
        detail: sessionClientEvents.detail,
        receivedAt: sessionClientEvents.receivedAt,
      })
      .from(sessionClientEvents)
      .where(eq(sessionClientEvents.sessionId, session.id))
      .orderBy(asc(sessionClientEvents.msSinceTokenReceived));

    // Auftrag E8-14 §3: höchstens eine Zeile je Sitzung (die aktuelle `elevenlabs_conversation_id`
    // ist eindeutig, siehe `lib/session-reconnect.ts`).
    const [callReportRow] = await db
      .select({
        conversationId: elevenlabsCallReports.conversationId,
        callDurationSecs: elevenlabsCallReports.callDurationSecs,
        costCredits: elevenlabsCallReports.costCredits,
        billed: elevenlabsCallReports.billed,
        terminationReason: elevenlabsCallReports.terminationReason,
      })
      .from(elevenlabsCallReports)
      .where(eq(elevenlabsCallReports.sessionId, session.id))
      .limit(1);

    let ticketEmailMasked: string | null = null;
    let ticketKind: TicketKind | null = null;
    if (session.ticketId) {
      const [ticket] = await db.select({ emailDisplay: tickets.emailDisplay, kind: tickets.kind }).from(tickets).where(eq(tickets.id, session.ticketId)).limit(1);
      ticketEmailMasked = ticket ? maskEmail(ticket.emailDisplay) : null;
      ticketKind = ticket ? ticket.kind : null;
    }

    // Auftrag E8-10 §3 (Befund A-03): `selectedRoleId` roh, plus aufgelöster Anzeigename
    // ("Anna Seidel (HT-G301)") - `null` für den Shop bzw. wenn (noch) keine Rolle gewählt ist.
    // Kein Fremdschlüssel auf `demo_roles.id` (schema.ts) - eine inzwischen entfernte/umbenannte
    // Seed-Rolle liefert `roleLabel:null`, `selectedRoleId` bleibt trotzdem sichtbar.
    let roleLabel: string | null = null;
    if (session.selectedRoleId) {
      const [role] = await db.select({ id: demoRoles.id, displayName: demoRoles.displayName }).from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
      roleLabel = role ? `${role.displayName} (${role.id})` : null;
    }

    // Auftrag E7-01 §4: kein Sitzungstoken, kein Transkript (existiert nicht) in der Antwort.
    reply.send({
      id: session.id,
      env: session.env,
      scenario: session.scenario,
      mode: session.mode,
      state: session.state,
      budgetSeconds: session.budgetSeconds,
      startedAt: session.startedAt ? session.startedAt.toISOString() : null,
      endedAt: session.endedAt ? session.endedAt.toISOString() : null,
      reservedUntil: session.reservedUntil ? session.reservedUntil.toISOString() : null,
      elevenlabsDurationSecs: session.elevenlabsDurationSecs,
      elevenlabsCostCredits: session.elevenlabsCostCredits,
      ticketEmailMasked,
      ticketKind,
      selectedRoleId: session.selectedRoleId,
      roleLabel,
      events,
      clientEvents: clientEvents.map((row) => ({
        type: row.type,
        clientTimestamp: row.clientTimestamp.toISOString(),
        msSinceTokenReceived: row.msSinceTokenReceived,
        detail: row.detail,
        receivedAt: row.receivedAt.toISOString(),
      })),
      callReport: callReportRow ?? null,
    });
  });

  // --- Tickets ---------------------------------------------------------------

  /**
   * Auftrag E8-10b §2: ausschließlich Rolle `owner` (kein Agentenzugang) - Andreas stellt sich
   * selbst ein Ticket ohne E-Mail-Versand aus, um alle vier Hotlines ausgiebig zu testen. Der
   * Klartextcode erscheint hier einmalig, danach ist wie beim regulären Weg nur der Hash
   * gespeichert.
   */
  app.post("/api/admin/tickets/test", { preHandler: [...mutating, requireOwnerRole()] }, async (request, reply) => {
    const parsed = TestTicketBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "label (1-60 Zeichen), budgetMinutes (15-240), validDays (1-7) und reason (min. 5 Zeichen) erforderlich."));
      return;
    }
    const outcome = await issueTestTicket(db, config, parsed.data);
    if (outcome.kind === "maintenance") {
      reply.status(503).send(errorBody("maintenance", "Wartungsmodus aktiv, bitte später erneut versuchen."));
      return;
    }
    if (outcome.kind === "capacity") {
      reply.status(503).send(errorBody("capacity", "Kapazität derzeit erschöpft, bitte später erneut versuchen."));
      return;
    }
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: "owner",
      action: "ticket.test_issue",
      target: outcome.ticketId,
      reason: parsed.data.reason,
      newValue: { label: parsed.data.label, budgetMinutes: parsed.data.budgetMinutes, validDays: parsed.data.validDays },
      ipHash: hashIp(request.ip),
    });
    reply.status(201).send({ ticketId: outcome.ticketId, code: outcome.code, expiresAt: outcome.expiresAt.toISOString(), budgetSeconds: outcome.budgetSeconds });
  });

  /**
   * Auftrag E9-04 §A2: persönlicher Zugangscode für eine Bewerbung, ausschließlich Rolle
   * `owner` (wie `POST /api/admin/tickets/test`, kein Agentenzugang). Die Antwort enthält den
   * Klartextcode UND den fertigen Link `<PUBLIC_BASE_URL>/demo#code=<CODE>` einmalig -
   * `config.PUBLIC_BASE_URL` löst bereits je Umgebung auf (test.simeas.org/simeas.org, siehe
   * config.ts).
   */
  app.post("/api/admin/tickets/application", { preHandler: [...mutating, requireOwnerRole()] }, async (request, reply) => {
    const parsed = ApplicationTicketBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "label (1-80 Zeichen), budgetMinutes (5-60), validDays (1-60) und reason (min. 5 Zeichen) erforderlich."));
      return;
    }
    const outcome = await issueApplicationTicket(db, config, parsed.data);
    if (outcome.kind === "maintenance") {
      reply.status(503).send(errorBody("maintenance", "Wartungsmodus aktiv, bitte später erneut versuchen."));
      return;
    }
    if (outcome.kind === "capacity") {
      reply.status(503).send(errorBody("capacity", "Kapazität derzeit erschöpft, bitte später erneut versuchen."));
      return;
    }
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: "owner",
      action: "ticket.application_issue",
      target: outcome.ticketId,
      reason: parsed.data.reason,
      newValue: { label: parsed.data.label, budgetMinutes: parsed.data.budgetMinutes, validDays: parsed.data.validDays, language: parsed.data.language },
      ipHash: hashIp(request.ip),
    });
    // Auftrag E10-02a (PM-Entscheidung): Englisch verlinkt auf /en/demo statt /demo.
    // Auftrag E11-01b §2: Ungarisch entsprechend auf /hu/demo.
    const languagePath = parsed.data.language === "en" ? "/en/demo" : parsed.data.language === "hu" ? "/hu/demo" : "/demo";
    const link = `${config.PUBLIC_BASE_URL}${languagePath}#code=${outcome.code}`;
    reply.status(201).send({ ticketId: outcome.ticketId, code: outcome.code, link, expiresAt: outcome.expiresAt.toISOString(), budgetSeconds: outcome.budgetSeconds });
  });

  /**
   * Auftrag E9-04 §A5: angereicherte Liste für die Admin-Karte "Bewerbercodes" - eigene Route
   * statt `GET /api/admin/tickets` (dort gibt es weder `label` noch die Gesprächs-/
   * Szenariozahlen je Ticket). Kein `maskEmail` nötig (kein echter Adressbezug, nur der feste
   * Platzhalter) - deshalb auch kein `ticket.view_email`-Audit-Eintrag beim Lesen.
   */
  app.get("/api/admin/tickets/application", async (_request, reply) => {
    const rows = await db.select().from(tickets).where(eq(tickets.kind, "application")).orderBy(desc(tickets.issuedAt));
    const ticketIds = rows.map((row) => row.id);
    const sessionRows =
      ticketIds.length > 0 ? await db.select({ ticketId: sessions.ticketId, scenario: sessions.scenario }).from(sessions).where(inArray(sessions.ticketId, ticketIds)) : [];
    const scenariosByTicket = new Map<string, Set<string>>();
    const conversationsByTicket = new Map<string, number>();
    for (const row of sessionRows) {
      if (!row.ticketId) continue;
      conversationsByTicket.set(row.ticketId, (conversationsByTicket.get(row.ticketId) ?? 0) + 1);
      const scenarios = scenariosByTicket.get(row.ticketId) ?? new Set<string>();
      scenarios.add(row.scenario);
      scenariosByTicket.set(row.ticketId, scenarios);
    }
    const items = rows.map((row) => ({
      id: row.id,
      label: row.label ?? "",
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      state: row.state,
      firstRedeemedAt: row.firstRedeemedAt ? row.firstRedeemedAt.toISOString() : null,
      consumedSeconds: row.consumedSeconds,
      budgetSeconds: row.budgetSeconds,
      scenariosUsed: [...(scenariosByTicket.get(row.id) ?? [])],
      conversationCount: conversationsByTicket.get(row.id) ?? 0,
      language: row.language,
    }));
    reply.send({ items });
  });

  app.get("/api/admin/tickets", async (request, reply) => {
    const parsed = TicketsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { q, state, date, cursor, limit } = parsed.data;
    const conditions = [];
    if (q) {
      conditions.push(eq(tickets.emailNormalized, normalizeEmail(q)));
    }
    if (state) conditions.push(eq(tickets.state, state));
    if (date) {
      const dayStart = new Date(`${date}T00:00:00.000Z`);
      const { start, end } = budapestDayRange(dayStart);
      conditions.push(and(gte(tickets.issuedAt, start), lte(tickets.issuedAt, end)));
    }
    if (cursor) conditions.push(lt(tickets.issuedAt, new Date(cursor)));

    const rows = await db
      .select()
      .from(tickets)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(tickets.issuedAt))
      .limit(limit);

    const items = rows.map((row) => ticketToAdminView(row, maskEmail(row.emailDisplay)));
    const nextCursor = rows.length === limit ? rows[rows.length - 1].issuedAt.toISOString() : null;
    reply.send({ items, nextCursor });
  });

  app.get<{ Params: { id: string } }>("/api/admin/tickets/:id", { preHandler: requireUuidTicketId }, async (request, reply) => {
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, request.params.id)).limit(1);
    if (!ticket) {
      reply.status(404).send(errorBody("not_found", "Ticket nicht gefunden."));
      return;
    }
    // Auftrag E7-01e §4: der Agentenzugang sieht nie die vollständige Adresse (maskiert wie
    // in der Liste) und erzeugt dafür KEINEN "ticket.view_email"-Eintrag - der ist reserviert
    // für den tatsächlichen Einzelzugriff auf eine Klartextadresse durch den Inhaber.
    if (request.adminSession!.role !== "owner") {
      reply.send(ticketToAdminView(ticket, maskEmail(ticket.emailDisplay)));
      return;
    }
    // Auftrag E7-01 §4: volle Adresse nur hier, mit Audit-Eintrag "ticket.view_email".
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: "owner",
      action: "ticket.view_email",
      target: ticket.id,
      ipHash: hashIp(request.ip),
    });
    reply.send(ticketToAdminView(ticket, ticket.emailDisplay));
  });

  app.post<{ Params: { id: string } }>("/api/admin/tickets/:id/block", { preHandler: [requireUuidTicketActionId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await adminBlockTicket(db, request.params.id, parsed.data.reason);
    if (!result.ok) {
      reply.status(result.error === "not_found" ? 404 : 409).send(errorBody(result.error, "Aktion nicht möglich."));
      return;
    }
    await insertAudit(db, { adminUserId: request.adminSession!.adminUserId, actorRole: request.adminSession!.role, action: "ticket.block", target: request.params.id, reason: parsed.data.reason, ipHash: hashIp(request.ip) });
    reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/api/admin/tickets/:id/unblock", { preHandler: [requireUuidTicketActionId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await adminUnblockTicket(db, request.params.id, parsed.data.reason);
    if (!result.ok) {
      reply.status(result.error === "not_found" ? 404 : 409).send(errorBody(result.error, "Aktion nicht möglich."));
      return;
    }
    await insertAudit(db, { adminUserId: request.adminSession!.adminUserId, actorRole: request.adminSession!.role, action: "ticket.unblock", target: request.params.id, reason: parsed.data.reason, ipHash: hashIp(request.ip) });
    reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/api/admin/tickets/:id/resend", { preHandler: [requireUuidTicketActionId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await adminResendTicket(db, config, request.params.id, parsed.data.reason);
    if (!result.ok) {
      reply.status(result.error === "not_found" ? 404 : 409).send(errorBody(result.error, "Aktion nicht möglich."));
      return;
    }
    if (transport) {
      await queueTicketMailDelivery(db, transport, config, { ticketId: request.params.id, to: result.emailDisplay, code: result.code, expiresAt: result.expiresAt }).catch((error: unknown) => {
        request.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Admin-Neuversand: Mailversand fehlgeschlagen");
      });
    }
    await insertAudit(db, { adminUserId: request.adminSession!.adminUserId, actorRole: request.adminSession!.role, action: "ticket.resend", target: request.params.id, reason: parsed.data.reason, ipHash: hashIp(request.ip) });
    reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/api/admin/tickets/:id/extend", { preHandler: [requireUuidTicketActionId, ...mutating] }, async (request, reply) => {
    const parsed = ReasonBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Begründung (min. 5 Zeichen) erforderlich."));
      return;
    }
    const result = await adminExtendTicket(db, request.params.id, parsed.data.reason);
    if (!result.ok) {
      reply.status(result.error === "not_found" ? 404 : 409).send(errorBody(result.error, "Aktion nicht möglich."));
      return;
    }
    await insertAudit(db, { adminUserId: request.adminSession!.adminUserId, actorRole: request.adminSession!.role, action: "ticket.extend", target: request.params.id, reason: parsed.data.reason, newValue: { expiresAt: result.expiresAt.toISOString() }, ipHash: hashIp(request.ip) });
    reply.send({ ok: true, expiresAt: result.expiresAt.toISOString() });
  });

  // --- Ausnahmen / Korrekturen ------------------------------------------------
  app.post("/api/admin/ticket-exceptions", { preHandler: mutating }, async (request, reply) => {
    const parsed = TicketExceptionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (email, date YYYY-MM-DD, reason (min. 5 Zeichen) erforderlich)."));
      return;
    }
    const emailNormalized = normalizeEmail(parsed.data.email);
    await db
      .insert(ticketExceptions)
      .values({
        emailNormalized,
        exceptionDate: parsed.data.date,
        extraTickets: parsed.data.extraTickets,
        reason: parsed.data.reason,
        createdBy: request.adminSession!.adminUserId,
      })
      .onConflictDoUpdate({
        target: [ticketExceptions.emailNormalized, ticketExceptions.exceptionDate],
        set: { extraTickets: parsed.data.extraTickets, reason: parsed.data.reason, createdBy: request.adminSession!.adminUserId, createdAt: new Date() },
      });
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: request.adminSession!.role,
      action: "ticket_exception.create",
      target: `${emailNormalized}:${parsed.data.date}`,
      reason: parsed.data.reason,
      newValue: { extraTickets: parsed.data.extraTickets },
      ipHash: hashIp(request.ip),
    });
    reply.status(201).send({ ok: true });
  });

  app.post("/api/admin/disposable-overrides", { preHandler: mutating }, async (request, reply) => {
    const parsed = DisposableOverrideBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage (domain, allow, reason (min. 5 Zeichen) erforderlich)."));
      return;
    }
    await db
      .insert(disposableOverrides)
      .values({ domain: parsed.data.domain, allow: parsed.data.allow, reason: parsed.data.reason, createdBy: request.adminSession!.adminUserId })
      .onConflictDoUpdate({
        target: disposableOverrides.domain,
        set: { allow: parsed.data.allow, reason: parsed.data.reason, createdBy: request.adminSession!.adminUserId, createdAt: new Date() },
      });
    await insertAudit(db, {
      adminUserId: request.adminSession!.adminUserId,
      actorRole: request.adminSession!.role,
      action: "disposable_override.set",
      target: parsed.data.domain,
      reason: parsed.data.reason,
      newValue: { allow: parsed.data.allow },
      ipHash: hashIp(request.ip),
    });
    reply.status(201).send({ ok: true });
  });
}
