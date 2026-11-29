import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { sessionEvents, sessions, tickets } from "../db/schema.js";
import { ElevenLabsError, fetchConversationToken } from "../lib/elevenlabs.js";
import { errorBody } from "../lib/errors.js";
import {
  abortOrphanedSessions,
  checkAndExpireIfNeeded,
  copyDemoStockForSession,
  expireStaleSessions,
  isUniqueViolation,
  remainingSeconds,
} from "../lib/events.js";
import {
  CONSENT_TEXT_VERSION,
  ClientEventsRequestSchema,
  ConsentTextVersionSchema,
  ReleasedWebLanguageSchema,
  ScenarioIdSchema,
  SessionConsentRevokeRequestSchema,
} from "@simeas/shared";
import { resolveAgentId, scenarioModeStatus } from "../lib/agents.js";
import { getSetting } from "../lib/admin/runtime-settings.js";
import { computeT0, formatCivilDate } from "../lib/demo-dates.js";
import { generateSessionToken, hashToken, safeEqual } from "../lib/session-token.js";
import { addSubscriber, removeSubscriber, writeHeartbeat, writeWorkflowEventFrame } from "../lib/session-bus.js";
import { releaseAllReservationsForSession } from "../lib/shop.js";
import { tightenEmotiveDataRetention } from "../lib/emotive.js";
import { tightenHotelDataRetention } from "../lib/hotel.js";
import { tightenRoleInstanceRetention } from "../lib/roles.js";
import { recordClientEvents, tightenClientEventRetention } from "../lib/client-events.js";
import { performReconnect, tightenReconnectHistoryRetention } from "../lib/session-reconnect.js";
import { requireUuidParam } from "../lib/uuid-guard.js";
import {
  beginTicketSession,
  getMinuteQuotaStatus,
  getOperationalStatus,
  revokeSessionConsent,
  settleTicketConsumption,
  START_FAILED_ZERO_BILLING_WINDOW_MS,
} from "../lib/tickets.js";
import { getElevenLabsCreditsStatus } from "../lib/elevenlabs-credits.js";

// Auftrag E6-01 §5: entweder testCode (bestehender Weg, test/dev) oder
// ticketToken (neuer öffentlicher Weg), nie beides/keines. Auftrag E7-03 §1:
// analysisConsent ist optional und standardmäßig nicht gesetzt (freiwillige
// Einwilligung zur Qualitätsanalyse, getrennt von der Mikrofonfreigabe). Auftrag E8-01 §1:
// `scenario` akzeptiert alle vier Szenarien statt nur `shop` - `resolveAgentId` entscheidet
// unten, ob ein Sitzungsstart dafür tatsächlich möglich ist (fehlender Agent -> 503).
// Auftrag E10-01c Teil C2: `consentTextVersion` ist die Version der angezeigten Sprachfassung
// des Einwilligungstexts (`ConsentTextVersionSchema` lässt nur bekannte Werte zu); nur relevant,
// wenn tatsächlich eine Einwilligung gespeichert wird (siehe `consentGiven` unten).
// Auftrag E10-02a (PM-Entscheidung): `language` ist die Websprache der Seite, auf der das Gespräch
// gestartet wird (`/en/demo` -> "en"), keine eigene Auswahl - fehlt der Wert (ältere Aufrufer),
// gilt Deutsch (Rückwärtskompatibilität).
const StartBodySchema = z
  .object({
    scenario: ScenarioIdSchema,
    testCode: z.string().min(1).optional(),
    ticketToken: z.string().min(1).optional(),
    analysisConsent: z.boolean().optional(),
    consentTextVersion: ConsentTextVersionSchema.optional(),
    language: ReleasedWebLanguageSchema.default("de"),
  })
  .refine((data) => Boolean(data.testCode) !== Boolean(data.ticketToken), {
    message: "Entweder testCode oder ticketToken angeben, nicht beides.",
  });

const HEARTBEAT_INTERVAL_MS = 15_000;

export interface RouteDeps {
  config: Config;
  db: Db;
}

async function activateSession(
  db: Db,
  config: Config,
  request: FastifyRequest,
  reply: FastifyReply,
  params: { sessionId: string; sessionToken: string; budgetSeconds: number; reservedUntil: Date; agentId: string },
): Promise<void> {
  await copyDemoStockForSession(db, params.sessionId);

  let tokenResult;
  try {
    tokenResult = await fetchConversationToken(config, params.agentId);
  } catch (error) {
    await db.update(sessions).set({ state: "aborted" }).where(eq(sessions.id, params.sessionId));
    const code = error instanceof ElevenLabsError ? error.code : "elevenlabs_error";
    request.log.warn({ code, detail: error instanceof Error ? error.message : String(error) }, "ElevenLabs-Token fehlgeschlagen");
    reply.status(502).send(errorBody(code, "ElevenLabs-Token konnte nicht ausgestellt werden."));
    return;
  }

  await db
    .update(sessions)
    .set({ state: "active", elevenlabsConversationId: tokenResult.conversationId, startedAt: new Date() })
    .where(eq(sessions.id, params.sessionId));

  reply.status(201).send({
    sessionId: params.sessionId,
    sessionToken: params.sessionToken,
    conversationToken: tokenResult.token,
    agentId: params.agentId,
    budgetSeconds: params.budgetSeconds,
    expiresAt: params.reservedUntil.toISOString(),
  });
}

export function registerSessionRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  // Auftrag E13-01 §1: zentraler Guard gegen 500 bei syntaktisch ungültigen UUID-Pfadparametern
  // (siehe lib/uuid-guard.ts) - je Fehlerform, die die jeweilige Route bei einer gültigen, aber
  // unbekannten Sitzungs-UUID ohnehin schon liefert.
  const requireUuidSessionId = requireUuidParam("id", 404, errorBody("not_found", "Sitzung nicht gefunden."));
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  app.get("/api/session/mode", async (_request, reply) => {
    // Auftrag E6-01 §6: capacityAvailable/maintenance brauchen einen DB-Blick (aktive
    // Sitzungen, Tages-/Monatsminuten). Schlägt die Abfrage fehl, antwortet die Route
    // trotzdem (optimistisch verfügbar) - der eigentliche Start prüft ohnehin erneut
    // und transaktional; /session/mode ist nur ein Hinweis für die SPA-Anzeige.
    let operational = {
      maintenance: config.MAINTENANCE_MODE,
      maintenanceMessage: config.MAINTENANCE_MESSAGE,
      capacityAvailable: true,
      capacityUnavailableReason: null as "concurrency" | "quota" | "credits" | null,
    };
    // `emotive` (Auftrag E15-01) ist auch bei einem Lesefehler nie "enabled" (Vorgabe false, Freigabe E15-08).
    let scenariosEnabled: Record<string, boolean> = { emotive: false };
    let qualityAnalysis = config.QUALITY_ANALYSIS_MODE;
    try {
      operational = await getOperationalStatus(db, config);
      scenariosEnabled = await getSetting(db, config, "SCENARIOS_ENABLED");
      qualityAnalysis = await getSetting(db, config, "QUALITY_ANALYSIS_MODE");
    } catch (error) {
      _request.log.warn({ detail: error instanceof Error ? error.message : String(error) }, "session/mode: Betriebsstatus nicht ermittelbar");
    }
    // Auftrag E8-01 §1: je Szenario Freischaltung UND Agentenkonfiguration, damit die SPA
    // "folgt" zuverlässig anzeigen kann (ein freigeschaltetes Szenario ohne Agent bliebe sonst
    // unsichtbar unbenutzbar). Auftrag E10-02a: zusätzlich je Sprache (`languages`).
    const scenarios = Object.fromEntries(
      ScenarioIdSchema.options.map((scenario) => [scenario, scenarioModeStatus(config, scenario, scenariosEnabled[scenario] !== false)]),
    );
    reply.send({
      mode: config.SIMEAS_ENV === "prod" ? "prod" : "test",
      ticketing: config.TICKETING_ENABLED,
      maintenance: operational.maintenance,
      // Auftrag E7-01 §2: Wartungstext für die SPA (GET /api/session/mode), leer wenn keiner gesetzt ist.
      maintenanceMessage: operational.maintenanceMessage,
      capacityAvailable: operational.capacityAvailable,
      capacityUnavailableReason: operational.capacityUnavailableReason,
      scenarios,
      qualityAnalysis,
    });
  });

  app.post("/api/session/start", async (request, reply) => {
    const parsed = StartBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { scenario, testCode, ticketToken, analysisConsent, consentTextVersion, language } = parsed.data;

    // Auftrag E6-01 §6: globaler Betriebsschutz gilt für beide Zugangswege gleichermaßen.
    const quota = await getMinuteQuotaStatus(db, config);
    if (!quota.available) {
      reply.status(503).send(errorBody("quota", "Tages- oder Monatslimit erreicht."));
      return;
    }

    // Auftrag E7-01 §2: ein per Admin deaktiviertes Szenario lehnt jeden Sitzungsstart ab,
    // unabhängig vom Zugangsweg. Heute nur "shop" real (SCENARIOS_ENABLED-Standard), die
    // Prüfung selbst gilt bereits generisch für künftige Szenarien (Etappe 8).
    const scenariosEnabled = await getSetting(db, config, "SCENARIOS_ENABLED");
    if (scenariosEnabled[scenario] === false) {
      reply.status(503).send(errorBody("scenario_disabled", "Dieses Szenario ist derzeit nicht verfügbar."));
      return;
    }

    // Auftrag E8-01 §1: kein Agent für dieses Szenario konfiguriert -> sauberer 503, keine
    // Sitzung wird angelegt (statt später mit dem falschen, z. B. Shop-Agenten zu starten).
    // Auftrag E10-02a: je Sprache - kein Rückfall von Englisch auf den deutschen Agenten.
    const agentId = resolveAgentId(config, scenario, language);
    if (!agentId) {
      reply.status(503).send(errorBody("scenario_unavailable", "Für dieses Szenario ist derzeit kein Agent konfiguriert."));
      return;
    }

    // Auftrag E12-01 §2: ElevenLabs-Guthaben unter der Sperrschwelle lehnt JEDEN Sitzungsstart ab
    // (Bewerbercode und Testticket gleich behandelt), bevor eine Sitzung Minuten belegt - "unknown"
    // (Schlüssel ohne Leseberechtigung/nicht erreichbar) blockiert nie, siehe lib/elevenlabs-credits.ts.
    const credits = await getElevenLabsCreditsStatus(db, config);
    if (credits.status === "blocked") {
      reply.status(503).send(errorBody("service_unavailable_credits", "Die Demo ist wegen des ElevenLabs-Guthabens vorübergehend nicht verfügbar."));
      return;
    }

    if (ticketToken) {
      if (!config.TICKETING_ENABLED) {
        reply.status(503).send(errorBody("ticket_pending", "Ticketzugang derzeit nicht aktiv."));
        return;
      }

      await expireStaleSessions(db);
      const [ticketRow] = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.ticketTokenHash, hashToken(ticketToken))).limit(1);
      await abortOrphanedSessions(db, "", request.ip, ticketRow?.id);

      const token = generateSessionToken();
      const result = await beginTicketSession(db, config, {
        scenario,
        ticketToken,
        clientIp: request.ip,
        sessionTokenHash: hashToken(token),
        analysisConsent,
        consentTextVersion,
        language,
      });

      if (!result.ok) {
        switch (result.error) {
          case "ticket_invalid":
            reply.status(401).send(errorBody("ticket_invalid", "Ticket-Token ungültig."));
            return;
          case "ticket_expired":
            reply.status(410).send(errorBody("ticket_expired", "Dieses Ticket ist abgelaufen."));
            return;
          case "ticket_exhausted":
            reply.status(410).send(errorBody("ticket_exhausted", "Das Gesprächsbudget dieses Tickets ist aufgebraucht."));
            return;
          case "session_active":
            reply
              .status(409)
              .send(
                errorBody(
                  "session_active",
                  "Es läuft bereits eine Sitzung für dieses Ticket.",
                  result.expiresAt ? { expiresAt: result.expiresAt.toISOString() } : undefined,
                ),
              );
            return;
          case "capacity":
            reply.status(503).send(errorBody("capacity", "Kapazität derzeit erschöpft."));
            return;
          case "maintenance":
            reply.status(503).send(errorBody("maintenance", "Wartungsmodus aktiv."));
            return;
        }
      }

      await activateSession(db, config, request, reply, {
        sessionId: result.sessionId,
        sessionToken: token,
        budgetSeconds: result.budgetSeconds,
        reservedUntil: result.reservedUntil,
        agentId,
      });
      return;
    }

    // Testcode-Weg (Auftrag E4-01, weiterhin nur test/dev - Auftrag E6-01: Feature-Flag TICKETING_ENABLED betrifft nur den Ticketweg).
    if (config.SIMEAS_ENV === "prod") {
      reply.status(503).send(errorBody("ticket_pending", "Ticketvergabe folgt."));
      return;
    }

    if (!config.TEST_ACCESS_CODE || !testCode || !safeEqual(testCode, config.TEST_ACCESS_CODE)) {
      reply.status(401).send(errorBody("invalid_test_code", "Testcode ungültig."));
      return;
    }

    // Auftrag E6-01 §6/Konzept §12: Wartung/Kapazität wirken auf jeden Sitzungsstart,
    // nicht nur den Ticketweg (sonst liefe der Testcode-Weg an einer aktiven
    // Wartungssperre vorbei). Best-effort außerhalb einer Transaktion, wie der
    // restliche Testcode-Weg auch - die einzige harte Grenze bleibt der
    // Unique-Index auf testCodeHash/clientIp weiter unten.
    if (await getSetting(db, config, "MAINTENANCE_MODE")) {
      reply.status(503).send(errorBody("maintenance", "Wartungsmodus aktiv."));
      return;
    }
    const [{ count: concurrentCount }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
    if (Number(concurrentCount) >= (await getSetting(db, config, "MAX_CONCURRENT_SESSIONS"))) {
      reply.status(503).send(errorBody("capacity", "Kapazität derzeit erschöpft."));
      return;
    }

    const token = generateSessionToken();
    const budgetSeconds = config.SESSION_BUDGET_SECONDS;
    const reservedUntil = new Date(Date.now() + budgetSeconds * 1000);
    const testCodeHash = hashToken(testCode);

    // Auftrag E4-03 §1/§2: abgelaufenes Budget durchsetzen und verwaiste (nie
    // per SSE verbundene bzw. seit >90s getrennte) Sitzungen aus dem Weg räumen,
    // bevor der Unique-Index über eine noch tatsächlich laufende Sitzung entscheidet.
    await expireStaleSessions(db);
    await abortOrphanedSessions(db, testCodeHash, request.ip);

    // Auftrag E9-02 §B3: im Modus "off" wird analysisConsent beim Sitzungsstart immer als
    // false gespeichert, unabhängig vom gesendeten Wert.
    const qualityAnalysisMode = await getSetting(db, config, "QUALITY_ANALYSIS_MODE");
    const consentGiven = qualityAnalysisMode === "claude_api" && analysisConsent === true;
    let sessionId: string;
    try {
      const [row] = await db
        .insert(sessions)
        .values({
          env: config.SIMEAS_ENV,
          scenario,
          mode: "live",
          state: "preparing",
          sessionTokenHash: hashToken(token),
          testCodeHash,
          clientIp: request.ip,
          budgetSeconds,
          reservedUntil,
          analysisConsent: consentGiven,
          consentTextVersion: consentGiven ? (consentTextVersion ?? CONSENT_TEXT_VERSION) : null,
          consentAt: consentGiven ? new Date() : null,
          // Auftrag E8-01 §3 (Briefing §0.4): einmal beim Sitzungsstart bestimmtes Demo-Datum.
          t0Date: formatCivilDate(computeT0()),
          language,
        })
        .returning({ id: sessions.id });
      sessionId = row.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        const [blocking] = await db
          .select({ reservedUntil: sessions.reservedUntil })
          .from(sessions)
          .where(
            and(
              inArray(sessions.state, ["preparing", "active"]),
              or(eq(sessions.testCodeHash, testCodeHash), eq(sessions.clientIp, request.ip)),
            ),
          )
          .orderBy(asc(sessions.reservedUntil))
          .limit(1);
        reply
          .status(409)
          .send(
            errorBody(
              "session_active",
              "Es läuft bereits eine Sitzung für diesen Testcode oder diese IP-Adresse.",
              blocking?.reservedUntil ? { expiresAt: blocking.reservedUntil.toISOString() } : undefined,
            ),
          );
        return;
      }
      throw error;
    }

    await activateSession(db, config, request, reply, { sessionId, sessionToken: token, budgetSeconds, reservedUntil, agentId });
  });

  app.get<{ Params: { id: string } }>("/api/session/:id", { preHandler: requireUuidSessionId }, async (request, reply) => {
    const { id } = request.params;
    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session) {
      reply.status(404).send(errorBody("not_found", "Sitzung nicht gefunden."));
      return;
    }

    await checkAndExpireIfNeeded(db, id);
    const [current] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    const state = current ?? session;

    reply.send({
      id: state.id,
      scenario: state.scenario,
      state: state.state,
      remainingSeconds: remainingSeconds(state),
    });
  });

  const EndSessionBodySchema = z.object({ startFailed: z.boolean().optional() });

  app.post<{ Params: { id: string } }>("/api/session/:id/end", { preHandler: requireUuidSessionToken }, async (request, reply) => {
    const { id } = request.params;
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    // Auftrag E12-01 §3: optionales Feld, ohne/mit ungültigem Body wie "nicht gesetzt" behandelt -
    // `/end` bleibt best-effort (siehe `sessionApi.endSession`, `keepalive`-Fetch beim Seitenverlassen).
    const bodyParsed = EndSessionBodySchema.safeParse(request.body ?? {});
    const startFailed = bodyParsed.success && bodyParsed.data.startFailed === true;

    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token))) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    if (session.state === "ended" || session.state === "expired" || session.state === "aborted") {
      reply.send({ id: session.id, state: session.state });
      return;
    }

    const endedAt = new Date();
    // Auftrag E12-01 §3: "keine Ticketminuten" nur, wenn die Oberfläche das meldet UND die
    // Sitzung tatsächlich gerade erst begonnen hat (Sicherheitsdeckel, siehe lib/tickets.ts
    // START_FAILED_ZERO_BILLING_WINDOW_MS) - ein echtes Gespräch lässt sich so nicht nachträglich
    // auf 0s setzen.
    const forceZeroSeconds = startFailed && Boolean(session.startedAt) && endedAt.getTime() - session.startedAt!.getTime() <= START_FAILED_ZERO_BILLING_WINDOW_MS;
    // Auftrag E9-01 Teil C3: client_ip sofort bei Sitzungsende löschen (Reaper unten deckt den
    // Rest - abgebrochene/verwaiste Sitzungen - spätestens 24h nach Sitzungsstart ab).
    await db.update(sessions).set({ state: "ended", endedAt, clientIp: null }).where(eq(sessions.id, id));
    // Auftrag E5-01, Konzept §15.4: Sitzungsende gibt offene Warenkorb-Reservierungen frei.
    await releaseAllReservationsForSession(db, id);
    // Auftrag E6-01 §5: bei Ticket-Sitzungen die tatsächliche Verbindungsdauer verbuchen.
    await settleTicketConsumption(db, { ...session, endedAt }, "ended", { forceZeroSeconds });
    // Auftrag E8-01 §3: Rolleninstanz-Frist auf das tatsächliche Ende + 24h verkürzen.
    await tightenRoleInstanceRetention(db, id, endedAt);
    // Auftrag E8-07 §"Sitzungsisolation": dieselbe Verkürzung für Hotel-Buchungen/Angebote/Gästewünsche.
    await tightenHotelDataRetention(db, id, endedAt);
    // Auftrag E15-01 §4: dieselbe Verkürzung für die Emotive-Fachdaten.
    await tightenEmotiveDataRetention(db, id, endedAt);
    // Auftrag E8-14 §1: dieselbe Verkürzung für die Verbindungs-Telemetrie dieser Sitzung.
    await tightenClientEventRetention(db, id, endedAt);
    // Auftrag E8-14 §2: dieselbe Verkürzung für die Neuaufbau-Historie dieser Sitzung.
    await tightenReconnectHistoryRetention(db, id, endedAt);
    reply.send({ id: session.id, state: "ended" });
  });

  // Auftrag E7-03 §3: Widerruf der Analyse-Einwilligung, Sitzungstoken-authentifiziert wie
  // /end oben - bewusst ohne state==="active"-Einschränkung (ein Widerruf muss auch kurz
  // nach Gesprächsende noch möglich sein, solange der Besucher das Token noch hat).
  app.post<{ Params: { id: string } }>("/api/session/:id/consent", { preHandler: requireUuidSessionToken }, async (request, reply) => {
    const { id } = request.params;
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const parsed = SessionConsentRevokeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const result = await revokeSessionConsent(db, config, id, token);
    if (!result.ok) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }
    reply.send({ ok: true });
  });

  /**
   * Auftrag E8-14 §1: fire-and-forget Verbindungs-Telemetrie der Oberfläche
   * (SDK-Lebenszyklus-Marken). Sitzungstoken-authentifiziert wie `/consent` oben - bewusst
   * ohne `state==="active"`-Einschränkung, ein `sdk_error`/`sdk_disconnected`-Ereignis kann
   * die Sitzung selbst gerade erst beendet haben. `sessionToken` im Body ist ein Fallback für
   * `navigator.sendBeacon` (kein `Authorization`-Header möglich), der `Authorization`-Header
   * hat immer Vorrang, wenn vorhanden.
   */
  app.post<{ Params: { id: string } }>("/api/session/:id/client-events", { preHandler: requireUuidSessionToken }, async (request, reply) => {
    const { id } = request.params;
    const parsed = ClientEventsRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const auth = request.headers.authorization;
    const token = (auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined) ?? parsed.data.sessionToken;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }

    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token))) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const result = await recordClientEvents(
      db,
      session,
      parsed.data.events.map((event) => ({
        type: event.type,
        clientTimestamp: new Date(event.clientTimestamp),
        msSinceTokenReceived: event.msSinceTokenReceived,
        detail: event.detail ?? null,
      })),
    );
    reply.send({ ok: true, stored: result.stored });
  });

  /**
   * Auftrag E8-14 §2: Neuaufbau derselben Sitzung nach einer hängenden Verbindung (Watchdog der
   * Oberfläche). Sitzungstoken-authentifiziert wie `/end` oben, aber nur bei `active`/`connecting`
   * - eine bereits beendete Sitzung braucht keine neue ElevenLabs-Konversation mehr.
   */
  app.post<{ Params: { id: string } }>("/api/session/:id/reconnect", { preHandler: requireUuidSessionToken }, async (request, reply) => {
    const { id } = request.params;
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }

    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token))) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const result = await performReconnect(db, config, session);
    if (!result.ok) {
      switch (result.error) {
        case "not_active":
          reply.status(409).send(errorBody("not_active", "Neuaufbau nur bei laufender Sitzung möglich."));
          return;
        case "reconnect_limit":
          reply.status(409).send(errorBody("reconnect_limit", "Höchstzahl an Neuaufbauten für diese Sitzung erreicht."));
          return;
        case "scenario_unavailable":
          reply.status(503).send(errorBody("scenario_unavailable", "Für dieses Szenario ist derzeit kein Agent konfiguriert."));
          return;
        case "elevenlabs_error":
          reply.status(502).send(errorBody(result.code, "ElevenLabs-Token konnte nicht ausgestellt werden."));
          return;
      }
    }

    reply.send({ conversationToken: result.conversationToken, agentId: result.agentId, reconnectsUsed: result.reconnectsUsed });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string; lastEventId?: string } }>("/api/session/:id/events", { preHandler: requireUuidSessionToken }, async (request, reply) => {
    const { id } = request.params;
    const { token } = request.query;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }

    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token))) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("\n");

    // Der Last-Event-ID-Header wird vom Browser nur bei einem automatischen
    // Reconnect derselben EventSource-Instanz gesetzt (native SSE-Spezifikation).
    // Nach einem vollständigen Seiten-Neuladen (Sitzungswiederherstellung, Auftrag
    // E4-02 §4) oder für die Selbsttest-Prüfung (Auftrag E4-02, Abnahmekriterien)
    // gibt es keine solche Vorgeschichte; der Query-Parameter deckt genau diesen
    // Fall gleichwertig ab. Der Header hat Vorrang, falls beides vorhanden ist.
    const lastEventIdHeader = request.headers["last-event-id"];
    const lastEventIdRaw = Array.isArray(lastEventIdHeader) ? lastEventIdHeader[0] : lastEventIdHeader;
    const lastEventId = Number.parseInt(lastEventIdRaw ?? request.query.lastEventId ?? "", 10);
    if (Number.isFinite(lastEventId)) {
      const missed = await db
        .select()
        .from(sessionEvents)
        .where(and(eq(sessionEvents.sessionId, id), gt(sessionEvents.sequence, lastEventId)))
        .orderBy(asc(sessionEvents.sequence), asc(sessionEvents.sourceSequence));
      for (const row of missed) {
        writeWorkflowEventFrame(res, {
          eventId: row.eventId,
          sessionId: id,
          toolCallId: row.toolCallId,
          executionId: row.executionId,
          workflowVersion: row.workflowVersion,
          stepId: row.stepId,
          attempt: row.attempt,
          sequence: row.sequence,
          timestamp: row.timestamp,
          status: row.status as "requested" | "running" | "succeeded" | "failed" | "skipped",
          display: row.display,
        });
      }
    }

    // Auftrag E4-03 §2: last_seen_at markiert eine lebendige SSE-Verbindung, damit
    // ein nächster Startversuch verwaiste Sitzungen (nie verbunden bzw. seit >90s weg)
    // von echten laufenden Gesprächen unterscheiden kann.
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, id));

    addSubscriber(id, res);
    const heartbeat = setInterval(() => {
      void checkAndExpireIfNeeded(db, id);
      void db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, id));
      writeHeartbeat(res);
    }, HEARTBEAT_INTERVAL_MS);

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      removeSubscriber(id, res);
    });
  });
}
