import type { ReleasedWebLanguage } from "@simeas/shared";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

/**
 * Sitzungen (Auftrag E4-01). `state` folgt `SessionStateSchema` aus
 * packages/shared, `mode` unterscheidet echte Testsitzungen ("live") von der
 * internen Prüfsitzung des Selbsttests ("dry", ohne ElevenLabs-Token).
 * Zwei partielle Unique-Indizes setzen "eine aktive Sitzung je Testcode/IP"
 * (Auftrag E4-01 §2) atomar durch: ein zweiter Insert während einer noch
 * aktiven Sitzung verletzt den Index und schlägt mit 23505 fehl.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    env: text("env").notNull(),
    scenario: text("scenario").notNull(),
    mode: text("mode").notNull().default("live"),
    state: text("state").notNull(),
    sessionTokenHash: text("session_token_hash").notNull(),
    testCodeHash: text("test_code_hash"),
    clientIp: text("client_ip"),
    elevenlabsConversationId: text("elevenlabs_conversation_id"),
    budgetSeconds: integer("budget_seconds").notNull(),
    reservedUntil: timestamp("reserved_until", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Zuletzt vom SSE-Client bestätigte Verbindung (Auftrag E4-03 §2), erkennt verwaiste Sitzungen ohne lebenden Client. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** Gewählte Dummy-Kundenrolle (Auftrag E5-01, Konzept §15.1); nie die Ticket-E-Mail. Nur für `scenario="shop"`, unverändert seit E5-01. */
    selectedCustomerId: text("selected_customer_id"),
    /**
     * Auftrag E8-01 §2 (Briefing §0.3): generische Rollenwahl für `support`/`techsupport`/`hotel`
     * (Referenz auf `demo_roles.id`) - der Shop behält seinen eigenen `selectedCustomerId` oben
     * unverändert. Kein Fremdschlüssel auf `demo_roles.id`, da dieselbe Spalte technisch auch auf
     * eine inzwischen entfernte/umbenannte Seed-Rolle zeigen könnte, ohne die Sitzungshistorie zu
     * verlieren - die Route prüft die Gültigkeit bei jeder Wahl selbst (`lib/roles.ts`).
     */
    selectedRoleId: text("selected_role_id"),
    /**
     * Auftrag E8-01 §2: "Nach der ersten Schreibaktion der Sitzung ist die Rolle gesperrt"
     * (`409 role_locked`) - gesetzt beim ersten Aufruf von `markSessionWriteAction`
     * (`lib/roles.ts`), z. B. durch `commitAppointment`/`rescheduleAppointment`/
     * `cancelAppointment` (`lib/calendar.ts`). NULL = noch keine Schreibaktion in dieser Sitzung.
     */
    roleLockedAt: timestamp("role_locked_at", { withTimezone: true }),
    /**
     * Auftrag E8-01 §3 (Briefing §0.4): das serverseitig einmal beim Sitzungsstart bestimmte
     * lokale Demo-Datum (`Europe/Budapest`, `YYYY-MM-DD`) - Grundlage jeder relativen
     * Datumsangabe ("T0+7", "zweiter kommender Werktag") dieser Sitzung (`lib/demo-dates.ts`).
     */
    t0Date: text("t0_date"),
    /** Auftrag E6-01: gesetzt bei Ticket-Sitzungen, NULL bei Testcode-Sitzungen. */
    ticketId: uuid("ticket_id").references(() => tickets.id),
    /**
     * Auftrag E6-03 §2: die von ElevenLabs per Post-Call-Webhook gemeldete
     * maßgebliche Verbindungsdauer/Kosten - ergänzt, nie ersetzt, die
     * serverseitige Schätzung aus `started_at`/`ended_at`/`reserved_until`.
     * NULL, solange (noch) kein Webhook für diese Sitzung eingetroffen ist.
     */
    elevenlabsDurationSecs: integer("elevenlabs_duration_secs"),
    elevenlabsCostCredits: integer("elevenlabs_cost_credits"),
    /**
     * Auftrag E7-03 §1 (Konzept §5 Punkt 5, §8): freiwillige, standardmäßig NICHT
     * gesetzte Einwilligung zur Qualitätsanalyse - getrennt von der Mikrofonfreigabe,
     * die ausdrücklich KEINE Einwilligung ist. Geht beim Sitzungsstart mit
     * (`POST /api/session/start`), gilt nur für diese eine Sitzung (ein Ticket kann über
     * mehrere Sitzungen/Szenariowechsel hinweg unterschiedliche Werte haben).
     * `consentTextVersion`/`consentAt` werden serverseitig gestempelt - `consentAt` nie aus dem
     * Client übernommen; `consentTextVersion` seit Auftrag E10-01c Teil C2 die vom Client
     * mitgesendete, serverseitig gegen `ConsentTextVersionSchema` geprüfte Sprachversion (kein
     * Vertrauen in eine freie Zeichenkette), sonst die deutsche Vorgabe. NULL solange keine
     * Einwilligung vorliegt. Steuert, ob der
     * ElevenLabs-Post-Call-Webhook (`routes/webhooks.ts`) Transkript/Werkzeugprotokoll
     * speichert (`lib/retention.ts`) - ohne Einwilligung wird beides verworfen.
     */
    analysisConsent: boolean("analysis_consent").notNull().default(false),
    consentTextVersion: text("consent_text_version"),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    /**
     * Auftrag E8-14 §2: Anzahl der bereits über `POST /api/session/:id/reconnect` durchgeführten
     * Neuaufbauten dieser Sitzung (hängende Verbindung, kein Werkzeugaufruf-/Fachdatenverlust -
     * nur die ElevenLabs-Konversation wird ausgetauscht). Gedeckelt auf `MAX_RECONNECTS`
     * (lib/session-reconnect.ts), die verworfenen `elevenlabs_conversation_id`-Werte hält
     * `session_reconnect_history` fest.
     */
    reconnectCount: integer("reconnect_count").notNull().default(0),
    /**
     * Auftrag E10-02a (PM-Entscheidung): Gesprächssprache = Websprache der Seite, auf der das
     * Gespräch gestartet wurde (`/en/demo` -> "en"), keine eigene Auswahl - vom Client im
     * Start-Body mitgesendet, serverseitig gegen `ReleasedWebLanguageSchema` geprüft (kein
     * Vertrauen in eine freie Zeichenkette). Bestimmt den Agenten (`lib/agents.ts`
     * `resolveAgentId`), NICHT aus der Ticketsprache übernommen - wer mit einem englischen Code
     * auf die deutsche Seite wechselt, spricht Deutsch. Migration 0029, Standard "de" für
     * Altaufrufer ohne `language` im Body.
     */
    language: text("language").notNull().default("de").$type<ReleasedWebLanguage>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    activeTestCodeIdx: uniqueIndex("sessions_active_test_code_idx")
      .on(table.testCodeHash)
      .where(sql`${table.state} in ('preparing','connecting','active')`),
    activeClientIpIdx: uniqueIndex("sessions_active_client_ip_idx")
      .on(table.clientIp)
      .where(sql`${table.state} in ('preparing','connecting','active')`),
    /**
     * Auftrag E6-01 §5: "keine andere aktive Sitzung desselben Tickets" - dieselbe
     * atomare Durchsetzung wie oben für Testcode/IP, zusätzlich zur `SELECT ... FOR
     * UPDATE`-Sperre auf der Ticketzeile in `lib/tickets.ts` (Verteidigung in der Tiefe:
     * schützt auch dann, falls ein künftiger Codepfad die Ticketsperre einmal vergisst).
     */
    activeTicketIdx: uniqueIndex("sessions_active_ticket_idx")
      .on(table.ticketId)
      .where(sql`${table.state} in ('preparing','connecting','active') and ${table.ticketId} is not null`),
  }),
);

/**
 * E-Mail-Tickets (Auftrag E6-01, Konzept §5). Ein Ticket bündelt ein
 * gemeinsames 15-Minuten-Gesprächsbudget über beliebig viele Szenariowechsel
 * hinweg; `budget_seconds`/`consumed_seconds` werden serverseitig bei jedem
 * Sitzungsende fortgeschrieben (siehe `settleTicketConsumption` in
 * `lib/tickets.ts`). `code_hash` ist ein SHA-256-Hash des Codes samt
 * Server-Pepper (`TICKET_PEPPER`) - der Klartextcode wird nie gespeichert,
 * ein Neuversand (`resend_count`, max. 3×) erzeugt deshalb bewusst einen neuen
 * Code samt neuem Hash statt den ursprünglichen Code wiederherzustellen
 * (siehe Bericht, Abschnitt "Offene Punkte": Abweichung von der wörtlichen
 * Auftragsformulierung "Neuversand desselben Codes", technisch bedingt durch
 * die geforderte Einweg-Hashspeicherung).
 * `ticket_token_hash` bindet ein erfolgreich eingelöstes Ticket an den
 * Browser (Auftrag E6-01 §4); nicht Teil der vom Projektmanager genannten
 * Spaltenliste, aber strukturell nötig, damit `POST /api/session/start` das
 * Ticket aus dem übergebenen `ticketToken` auflösen kann - analog
 * `sessions.session_token_hash`.
 */
/** Auftrag E8-10b §2/E9-04 §A: siehe Kommentar bei `tickets.kind` unten. */
export type TicketKind = "email" | "test" | "application";

export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    emailNormalized: text("email_normalized").notNull(),
    /** Vom Besucher eingegebene Schreibweise, nur für die Mailzustellung; Kontingente/Vergleiche laufen über `email_normalized`. */
    emailDisplay: text("email_display").notNull(),
    codeHash: text("code_hash").notNull(),
    ticketTokenHash: text("ticket_token_hash"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    budgetSeconds: integer("budget_seconds").notNull(),
    consumedSeconds: integer("consumed_seconds").notNull().default(0),
    /** issued|active|exhausted|expired|blocked (Auftrag E6-01 §1). */
    state: text("state").notNull().default("issued"),
    requestIpHash: text("request_ip_hash"),
    /** queued|sent|failed (Auftrag E6-01 §3). */
    mailState: text("mail_state").notNull().default("queued"),
    mailError: text("mail_error"),
    resendCount: integer("resend_count").notNull().default(0),
    attemptsFailed: integer("attempts_failed").notNull().default(0),
    blockedReason: text("blocked_reason"),
    /** Auftrag E7-01 §4 "extend": gesetzt beim ersten Admin-Ablaufverlängerung - eine zweite Verlängerung wird abgelehnt (einmalig). */
    adminExtendedAt: timestamp("admin_extended_at", { withTimezone: true }),
    /**
     * Auftrag E8-10b §2 (Testticket für den Betreiber) / E9-04 §A (Bewerbercode): `email`
     * (Standard, regulärer Weg über `POST /api/ticket/request`), `test`
     * (`POST /api/admin/tickets/test`, ausschließlich Rolle `owner`, kein E-Mail-Versand,
     * `email_normalized` ist dafür ein fester Platzhalter) oder `application`
     * (`POST /api/admin/tickets/application`, ebenfalls ausschließlich Rolle `owner`, kein
     * E-Mail-Feld - persönlicher Code für eine Bewerbung, Bezeichnung in `label`). Test- und
     * Bewerbercodes sind von `TICKETS_PER_EMAIL_PER_DAY`/`TICKETS_PER_DAY_GLOBAL` ausgenommen
     * (siehe `countTicketsIssuedInRange` in `lib/tickets.ts`), unterliegen aber unverändert
     * `MAINTENANCE_MODE`/Notstopp und den Minutenquoten - dieselbe Prüfung wie beim regulären Weg.
     */
    kind: text("kind").notNull().default("email").$type<TicketKind>(),
    /**
     * Auftrag E9-04 §A1: Bezeichnung eines Bewerbercodes (z. B. "TeleClinic – AI & Automation
     * Manager"), max. 80 Zeichen (App-seitig geprüft, `AdminApplicationTicketRequestSchema`).
     * NULL bei `kind="email"`/`kind="test"` (dort trägt `email_display` bereits die Bezeichnung
     * bzw. die Besucheradresse).
     */
    label: text("label"),
    /**
     * Auftrag E9-01 Teil B (B4.3): serverseitiger Beleg der Pflicht-Bestätigung
     * ("mindestens 16 Jahre alt, Hinweise zur Demo-Nutzung gelesen") vor
     * `POST /api/ticket/request` - Version je Sprache (`TICKET_TERMS_VERSION_BY_LOCALE`,
     * `packages/shared/src/consent.ts`, Auftrag E10-01c Teil C2), vom Client mitgesendet und
     * serverseitig gegen `TicketTermsVersionSchema` geprüft. NULL bei Testtickets (`kind="test"`,
     * `POST /api/admin/tickets/test`), die diesen Weg nicht durchlaufen - kein Besucher, keine
     * Bestätigung nötig.
     */
    termsVersion: text("terms_version"),
    termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
    /** Auftrag E9-04 §A1: Zeitpunkt der ersten erfolgreichen Einlösung (`redeemTicket`), für jede Ticketart. */
    firstRedeemedAt: timestamp("first_redeemed_at", { withTimezone: true }),
    /**
     * Auftrag E10-02a (PM-Entscheidung): Sprache der Ticketanforderung (`kind="email"`, vom
     * Client mitgesendet) bzw. des beim Bewerbercode (`kind="application"`) im Admin-Formular
     * gewählten Links - steuert `renderTicketMail` (Mailsprache) bzw. den Link
     * `…/en/demo#code=<CODE>`. Migration 0029, Standard "de". Bei `kind="test"` ohne Bedeutung
     * (kein Mailversand, kein Link).
     */
    language: text("language").notNull().default("de").$type<ReleasedWebLanguage>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Für Tageskontingent je Adresse (Auftrag E6-01 §2) und den Neuversand-Lookup.
    emailIdx: index("tickets_email_normalized_idx").on(table.emailNormalized),
    // Für die IP-Rate-Prüfung (Auftrag E6-01 §2: TICKET_REQUESTS_PER_IP_PER_HOUR).
    ipCreatedIdx: index("tickets_ip_hash_created_idx").on(table.requestIpHash, table.createdAt),
  }),
);

/**
 * Audit-Journal je Ticket (Auftrag E6-01 §1), z. B. `issued`, `resent`,
 * `mail_sent`, `mail_failed`, `redeemed`, `blocked`, `exhausted`,
 * `session_settled`. `detail` enthält nie den Code oder die Adresse im
 * Klartext (nur technische Zusatzinfos wie Fehlklassen oder Sekundenwerte).
 */
export const ticketEvents = pgTable("ticket_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: uuid("ticket_id")
    .notNull()
    .references(() => tickets.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Fehlgeschlagene Code-only-Einlöseversuche (Auftrag E9-04c §A1), gehashte Besucher-IP
 * (`hashIp`, kein Klartext) statt einer Ticketzeile - der PM-Befund vom 02.10.2026: der bisherige
 * Code-only-Weg (`findRedeemCandidates` in `lib/tickets.ts`) behandelte beim Fehlversuch ALLE
 * lebenden `kind:"test"`/`"application"`-Tickets gemeinsam, fünf Tippfehler sperrten dadurch jeden
 * Bewerbercode. Diese Tabelle trägt stattdessen die Drosselung je IP-Hash/global
 * (`CODE_ONLY_FAILS_PER_IP_PER_HOUR`/`CODE_ONLY_FAILS_GLOBAL_PER_HOUR`) - keine Ticketzeile wird
 * beim Fehlversuch mehr verändert. Zeilen sind nach 24h fällig (`expireTicketRedeemFailures`).
 */
export const ticketRedeemFailures = pgTable(
  "ticket_redeem_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ipHash: text("ip_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    ipHashCreatedIdx: index("ticket_redeem_failures_ip_hash_created_idx").on(table.ipHash, table.createdAt),
  }),
);

/**
 * Empfangsjournal für ElevenLabs-Post-Call-Webhooks (Auftrag E6-03 §1).
 * `conversation_id` ist Primärschlüssel und macht die Verarbeitung idempotent:
 * ein zweiter Webhook (Retry oder tatsächliches Doppelereignis) derselben
 * Konversation verletzt den Insert, wird dadurch erkannt und verbucht kein
 * zweites Mal (siehe `routes/webhooks.ts`). Speichert bewusst nur Metadaten,
 * kein Transkript (Konzept: Transkriptanalyse erst ab Etappe 7, braucht
 * Einwilligung). `payload_hash` ist ein SHA-256-Fingerabdruck des rohen
 * Webhook-Bodys, nur zur Nachvollziehbarkeit/Auffälligkeitsprüfung, nicht Teil
 * der Idempotenzlogik selbst.
 */
export const elevenlabsCallReports = pgTable(
  "elevenlabs_call_reports",
  {
    conversationId: text("conversation_id").primaryKey(),
    sessionId: uuid("session_id").references(() => sessions.id),
    agentId: text("agent_id").notNull(),
    callDurationSecs: integer("call_duration_secs").notNull(),
    costCredits: integer("cost_credits"),
    status: text("status").notNull(),
    terminationReason: text("termination_reason"),
    /**
     * Auftrag E8-14 §3 (faire Zeitabrechnung): `false`, wenn das Webhook-Transkript dieser
     * Konversation keine Agentenäußerung enthielt (`hasAgentOutput()`, lib/tickets.ts) - dann wurde
     * `tickets.consumed_seconds` NICHT belastet. Admin-Anzeige kennzeichnet solche Zeilen
     * ("ohne Agentenausgabe - nicht berechnet").
     */
    billed: boolean("billed").notNull().default(true),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    payloadHash: text("payload_hash").notNull(),
    /**
     * Auftrag E7-06 §2 (E7-05-Pruefbericht.md §3.7: "hat weiterhin keine eigene Löschfrist"):
     * dieselbe Regel wie Transkript/Werkzeugprotokoll (Konzept §8) - Gesprächsende (hier: Zeitpunkt
     * des Post-Call-Webhooks, `routes/webhooks.ts`) + `RETENTION_DAYS`. Betriebszahlen
     * (Tages-/Monatsminuten, Kostenschätzung) hängen NICHT an dieser Zeile: sie kommen bereits
     * ausschließlich aus `sessions.elevenlabsDurationSecs`/`elevenlabsCostCredits` (siehe
     * `lib/tickets.ts` `getMinuteQuotaStatus`, `routes/admin/ops.ts`), die von dieser Löschfrist
     * unberührt bleiben (Begründung/Beleg: E7-06-Restpunkte.md §2) - deshalb kein separater
     * anonymer Tageszähler nötig.
     */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    deleteAfterIdx: index("elevenlabs_call_reports_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Transkripte je Sitzung (Auftrag E7-03 §2, Konzept §8), nur gespeichert, wenn
 * `sessions.analysis_consent = true` war, als das Sitzungsende von ElevenLabs
 * gemeldet wurde. `content` ist das rohe, von ElevenLabs gemeldete
 * Transkript-Array (`data.transcript` im Post-Call-Webhook) - Besuchereingaben
 * gelten als NICHT vertrauenswürdige Daten (CLAUDE.md Regel 6, Konzept §8):
 * nirgends als Anweisung ausgewertet, nur als opakes JSON gespeichert/ausgeliefert.
 * Kein Audio (Konzept §8/§10 der Etappe). `delete_after` = Gesprächsende +
 * `RETENTION_DAYS` (Standard/Obergrenze 30 Tage, `config.ts`); der periodische
 * Reaper (`lib/retention.ts` `expireRetainedData`, `server.ts`) löscht
 * abgelaufene Zeilen hart, kein Soft-Delete.
 */
export const sessionTranscripts = pgTable(
  "session_transcripts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    content: jsonb("content").notNull().$type<unknown>(),
    language: text("language"),
    /**
     * Auftrag E7-04 §2: flache Textzusammenfassung aller Turn-Nachrichten, ausschließlich für
     * die Volltextsuche (`GET /api/admin/transcripts/search`) - befüllt einmalig beim Speichern
     * (`lib/retention.ts` `storeConsentedCallData`), nie nachträglich aus `content` neu berechnet.
     * NICHT vertrauenswürdig (CLAUDE.md Regel 6): fließt nur in `to_tsvector(...)`/`websearch_to_tsquery(...)`
     * ein, wird nirgends ausgeführt oder als Anweisung ausgewertet.
     */
    searchText: text("search_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionIdx: index("session_transcripts_session_idx").on(table.sessionId),
    deleteAfterIdx: index("session_transcripts_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Werkzeugprotokoll je Sitzung, abgeleitet aus den `tool_calls`/`tool_results`
 * der ElevenLabs-Transkriptzeilen (Auftrag E7-03 §2) - eine eigene Tabelle statt
 * Teil von `session_transcripts`, damit ein künftiger Analysebereich (E7-04)
 * gezielt nach Werkzeugaufrufen filtern kann, ohne das gesamte Transkript zu
 * laden. `request_json`/`response_json` werden vor dem Speichern auf
 * sitzungstoken-ähnliche Felder durchsucht und redigiert (`lib/retention.ts`
 * `scrubSecrets`) - das Sitzungstoken darf hier nie landen, selbst wenn es als
 * Werkzeugparameter durch das Gespräch gereicht wurde. Ebenfalls untrusted
 * Besucherdaten, gleiche Behandlung/Frist wie `session_transcripts`.
 */
export const sessionToolLogs = pgTable(
  "session_tool_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    requestJson: jsonb("request_json").$type<unknown>(),
    responseJson: jsonb("response_json").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionIdx: index("session_tool_logs_session_idx").on(table.sessionId),
    deleteAfterIdx: index("session_tool_logs_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Analyseaufträge (Auftrag E7-04 §3, Konzept §8 "Analyseanbieter und Zugriffsrechte vor
 * Datenweitergabe festlegen" - ADR-010): das Backend führt selbst KEINE Analyse aus und ruft
 * kein Modell auf. Es hält nur eine Warteschlange: `owner`/`agent` legen einen Auftrag an
 * (`POST /api/admin/analysis/jobs`), ein Claude-Code-Agent auf demselben VPS holt ihn über den
 * bestehenden Agentenzugang ab (`POST /api/admin/analysis/claim`, loopback, Rolle `agent`),
 * analysiert Transkript/Werkzeugprotokoll außerhalb dieses Prozesses und liefert Befunde zurück
 * (`.../result`) oder meldet einen Fehler (`.../fail`). `dimensions` sind die vom Auftraggeber
 * angekreuzten Bewertungsdimensionen aus Konzept §8 (siehe `packages/shared/src/admin-analysis.ts`
 * `ANALYSIS_DIMENSIONS`). `claimedAt`/`claimedBy` mit 30-min-Ablauf (`reclaimExpiredAnalysisJobs`
 * in `lib/admin/analysis.ts`) - ein abgestürzter/hängender Agentenlauf blockiert den Auftrag nicht
 * dauerhaft. Transkriptinhalte selbst werden NICHT hier gespeichert (bleiben in
 * `session_transcripts`/`session_tool_logs`, vom Agenten über `GET
 * /api/admin/sessions/:id/transcript` gelesen) - diese Tabelle ist reine Auftragsverwaltung.
 */
export type AnalysisJobState = "queued" | "claimed" | "done" | "failed" | "cancelled";

export const analysisJobs = pgTable(
  "analysis_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionIds: uuid("session_ids").array().notNull(),
    kind: text("kind").notNull(),
    dimensions: text("dimensions").array().notNull(),
    promptHint: text("prompt_hint"),
    requestedByAdminUserId: uuid("requested_by_admin_user_id").references(() => adminUsers.id, { onDelete: "set null" }),
    requestedByRole: text("requested_by_role").$type<AdminRole>(),
    state: text("state").notNull().default("queued").$type<AnalysisJobState>(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimedBy: uuid("claimed_by").references(() => adminUsers.id, { onDelete: "set null" }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    stateCreatedIdx: index("analysis_jobs_state_created_idx").on(table.state, table.createdAt),
  }),
);

/**
 * Befunde (Auftrag E7-04 §3/§4, Konzept §8 "Jeder Befund verlinkt auf eine konkrete
 * Gesprächsstelle oder ein technisches Ereignis"): ursprünglich in E7-03 §5d nur als generische
 * `kind`/`result_json`-Ablage vorbereitet, hier um die für den Qualitätsbereich nötigen
 * durchsuchbaren Spalten erweitert. `sources` ist die Quellenliste (mindestens ein Eintrag,
 * `{sessionId, turnIndex?, timestamp?, eventId?}`) - von der API abgelehnt (400), wenn leer
 * (`routes/admin/analysis.ts`). `sessionId`/`deleteAfter` bleiben unverändert an die
 * Löschkette angebunden (`lib/retention.ts` `purgeSessionData` löscht diese Tabelle bereits
 * seit E7-03 je Sitzung mit) - `deleteAfter` wird beim Anlegen eines Befunds von der Frist des
 * zugehörigen Transkripts übernommen (nie länger, Konzept §8). `status` ist NICHT append-only
 * wie `admin_audit` (ein Befund wird bewusst angenommen/verworfen/umgesetzt) - jede Änderung
 * erzeugt zusätzlich einen `admin_audit`-Eintrag (`finding.status_update`), das append-only
 * Protokoll bleibt die Nachvollziehbarkeit der Statushistorie.
 */
export const sessionAnalysisResults = pgTable(
  "session_analysis_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    analysisJobId: uuid("analysis_job_id").references(() => analysisJobs.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    dimension: text("dimension"),
    severity: text("severity"),
    summary: text("summary"),
    suggestion: text("suggestion"),
    sources: jsonb("sources").$type<Array<{ sessionId: string; turnIndex?: number; timestamp?: string; eventId?: string }>>(),
    status: text("status").notNull().default("open"),
    statusReason: text("status_reason"),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }),
    statusUpdatedBy: uuid("status_updated_by").references(() => adminUsers.id, { onDelete: "set null" }),
    resultJson: jsonb("result_json").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionIdx: index("session_analysis_results_session_idx").on(table.sessionId),
    deleteAfterIdx: index("session_analysis_results_delete_after_idx").on(table.deleteAfter),
    jobIdx: index("session_analysis_results_job_idx").on(table.analysisJobId),
    dimensionIdx: index("session_analysis_results_dimension_idx").on(table.dimension),
  }),
);

/**
 * Versionierung von Agent-Prompt und n8n-Workflows (Auftrag E7-04 §5, Etappenplan §9
 * "Eine Änderung kann geprüft und auf die vorherige Konfiguration zurückgeführt werden").
 * `payload` ist ausschließlich lesend erfasst (ElevenLabs `GET /v1/convai/agents/:id` bzw. n8n
 * `GET /api/v1/workflows/:id`), aber auf eine Positivliste beschränkt (`lib/admin/versions.ts`,
 * `AGENT_PROMPT_ALLOWED_FIELDS`/`WORKFLOW_ALLOWED_FIELDS`, Auftrag E7-07 §1) - der volle
 * Anbieter-Antwortkörper trägt Konto-/Workspace-Metadaten mit Personenbezug, die hier nie
 * gespeichert werden dürfen (siehe Zusatz zu ADR-010).
 * `versionLabel` ist fortlaufend je (`kind`,`externalId`) vergeben (v1, v2, ...), nicht vom
 * jeweiligen Anbieter übernommen (keiner der beiden Anbieter liefert eine stabile Versionsnummer
 * im Antwortkörper). Vor jeder Rückführung (`POST /api/admin/versions/:id/restore`) wird der
 * dann aktuelle Stand automatisch als neue Zeile gesichert (Auftrag: "Vor dem Zurückschreiben:
 * aktuellen Stand automatisch als neue Version sichern") - kein automatisches Veröffentlichen
 * aufgrund einer Analyse (Konzept §8): Zurückschreiben ist immer eine bewusste Dashboard-Aktion.
 */
export type ConfigVersionKind = "agent_prompt" | "workflow";

export const configVersions = pgTable(
  "config_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull().$type<ConfigVersionKind>(),
    externalId: text("external_id").notNull(),
    versionLabel: text("version_label").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    payload: jsonb("payload").notNull().$type<unknown>(),
    note: text("note"),
    capturedByAdminUserId: uuid("captured_by_admin_user_id").references(() => adminUsers.id, { onDelete: "set null" }),
    capturedByRole: text("captured_by_role").$type<AdminRole>(),
  },
  (table) => ({
    kindExternalIdx: index("config_versions_kind_external_idx").on(table.kind, table.externalId, table.capturedAt),
  }),
);

/**
 * Löschnachweis (Auftrag E7-03 §5, Etappenplan §9 "nachgewiesener Löschung"):
 * append-artig - eine Zeile je Zielort und Löschversuch (nicht je Sitzung), damit
 * ein wiederholter Löschversuch (Reaper nach bereits erfolgter manueller Löschung,
 * Widerruf nach abgelaufener Sitzung) seine eigene Spur hinterlässt statt eine
 * vorherige zu überschreiben. `target`: local|elevenlabs|n8n|derived, `status`:
 * done|skipped|failed (nie stillschweigend - siehe `lib/retention.ts` `purgeSessionData`,
 * das für jeden der vier Zielorte immer genau eine Zeile schreibt, auch bei Fehlern).
 */
export const dataDeletionLog = pgTable(
  "data_deletion_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    status: text("status").notNull(),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("data_deletion_log_session_idx").on(table.sessionId),
  }),
);

/**
 * Ereignisse aus n8n-Workflow-Ausführungen (WorkflowEvent-Vertrag aus
 * packages/shared) plus Zuordnung zur Sitzung und Empfangszeit. `sequence`
 * wird beim Empfang serverseitig als sitzungsweiter, fortlaufender Zähler
 * vergeben (nicht 1:1 der von n8n gesendete Wert) und dient unverändert als
 * SSE-Event-ID, damit `Last-Event-ID` sitzungsweit eindeutig nachladen kann.
 */
export const sessionEvents = pgTable(
  "session_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    executionId: text("execution_id").notNull(),
    workflowVersion: text("workflow_version").notNull(),
    stepId: text("step_id").notNull(),
    attempt: integer("attempt").notNull(),
    sequence: integer("sequence").notNull(),
    /**
     * Die von n8n selbst vergebene `sequence` aus dem WorkflowEvent-Payload
     * (pro Werkzeugaufruf bei 0 beginnend, siehe workflows/shop-check-stock.json).
     * Dient nur als zusätzliche Sortierabsicherung (Auftrag E4-01b Fehler a:
     * "Backend sortiert zusätzlich nach seq") neben der oben vergebenen,
     * sitzungsweiten `sequence`, die als SSE-Event-ID monoton bleiben muss und
     * deshalb nicht durch den n8n-Wert ersetzt werden kann (der pro Aufruf neu bei
     * 0 beginnt).
     */
    sourceSequence: integer("source_sequence").notNull().default(0),
    timestamp: text("timestamp").notNull(),
    status: text("status").notNull(),
    display: jsonb("display").notNull().$type<Record<string, string | number | boolean>>(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Auftrag E9-01 Teil C4 ("Schrittprotokolle"): B2 §5b verspricht für "die Aktionen, die der
     * Assistent in der Demo ausgelöst hat" spätestens 30 Tage nach Gesprächsende - bislang ohne
     * Löschfrist (Entwurf A4). Gesetzt bei Erstellung als `jetzt + 30 Tage` (`lib/events.ts`
     * `recordEvent`) - ein Ereignis entsteht immer WÄHREND der (höchstens 15-minütigen) aktiven
     * Sitzung, also nie nach deren Ende: die Frist ist dadurch nie länger als "Sitzungsende + 30
     * Tage", ein eigener Verkürzungslauf bei Sitzungsende (wie bei `session_client_events`) ist
     * deshalb nicht nötig. Fristenlauf/Sofortlöschung: `lib/step-logs.ts`.
     */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionEventUnique: uniqueIndex("session_events_session_event_idx").on(table.sessionId, table.eventId),
    deleteAfterIdx: index("session_events_delete_after_idx").on(table.deleteAfter),
  }),
);

/** Auftrag E9-01 Teil C4: wie `session_events.deleteAfter` oben - gleiche Begründung, gleicher Mechanismus (`lib/step-logs.ts`). */
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    requestJson: jsonb("request_json").notNull(),
    responseJson: jsonb("response_json"),
    status: text("status").notNull(),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    deleteAfterIdx: index("tool_calls_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Auftrag E8-14 §1: Lebenszyklus-Marken des Verbindungsaufbaus, die die Oberfläche
 * fire-and-forget an `POST /api/session/:id/client-events` meldet (`token_received`,
 * `sdk_connected`, `first_agent_message`, `watchdog_fired`, `reconnect_*`, ...). Keine
 * personenbezogenen Daten - `detail` ist eine kurze, clientseitig bereits gekürzte
 * technische Meldung (z. B. SDK-Fehlertext), nie ein Transkriptfragment. Synthetische
 * Betriebsdaten wie `demo_role_instances` (lib/roles.ts): keine Einwilligung nötig,
 * `delete_after` wird beim Sitzungsende auf +24h verkürzt (`tightenClientEventRetention`,
 * lib/client-events.ts), trotzdem Teil der sofortigen Löschkette (`purgeSessionData`,
 * lib/retention.ts) - Auftrag verlangt ausdrücklich "Reaper UND Widerruf der Löschkette".
 */
export const sessionClientEvents = pgTable(
  "session_client_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    /** Client-Zeitstempel (Gerätezeit des Besuchers), nicht die Serverzeit `receivedAt`. */
    clientTimestamp: timestamp("client_timestamp", { withTimezone: true }).notNull(),
    msSinceTokenReceived: integer("ms_since_token_received").notNull(),
    detail: text("detail"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionIdx: index("session_client_events_session_idx").on(table.sessionId),
    deleteAfterIdx: index("session_client_events_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Auftrag E8-14 §2: hält beim Neuaufbau einer hängenden Verbindung die verworfene
 * `elevenlabs_conversation_id` fest, BEVOR `sessions.elevenlabs_conversation_id` auf die neue
 * Konversation zeigt (`lib/session-reconnect.ts`). Das Post-Call-Webhook der verworfenen
 * Konversation (`routes/webhooks.ts`) findet über `sessions.elevenlabs_conversation_id` keine
 * Sitzung mehr (bereits ausgetauscht) - diese Tabelle macht den Grund dafür nachvollziehbar
 * (Admin-Zeitleiste, Webhook-Log), statt eines stillen `sessionMatched:false`. Wie
 * `session_client_events`: synthetische Betriebsdaten, keine Einwilligung nötig, 24h nach
 * Sitzungsende gelöscht.
 */
export const sessionReconnectHistory = pgTable(
  "session_reconnect_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    previousConversationId: text("previous_conversation_id").notNull(),
    newConversationId: text("new_conversation_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    sessionIdx: index("session_reconnect_history_session_idx").on(table.sessionId),
    previousConversationIdx: index("session_reconnect_history_previous_conversation_idx").on(table.previousConversationId),
    deleteAfterIdx: index("session_reconnect_history_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Demo-Katalog (Konzept §15.1), Ursprung der sitzungsisolierten Kopie in
 * `demo_stock`. Wird von `pnpm --filter api db:seed` befüllt (Quelle:
 * apps/web/src/demo/mock/catalog.ts) und von n8n lesend über die Rolle
 * `simeas_n8n` abgefragt.
 */
export const demoProducts = pgTable("demo_products", {
  sku: text("sku").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  priceCents: integer("price_cents").notNull(),
  physical: integer("physical").notNull(),
  reserved: integer("reserved").notNull().default(0),
  compatibleWith: text("compatible_with").array().notNull().default([]),
});

/** Sitzungsisolierter Bestand, beim Sitzungsstart aus `demo_products` kopiert. */
export const demoStock = pgTable(
  "demo_stock",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    sku: text("sku")
      .notNull()
      .references(() => demoProducts.sku),
    physical: integer("physical").notNull(),
    /**
     * Quelle der Wahrheit für "wie viel ist reserviert" (Auftrag E5-01,
     * Konzept §15.4). `demo_reservations` bleibt das ablaufende Journal je
     * (Sitzung, SKU); dieser Zähler wird bei jeder Journaländerung in
     * derselben Transaktion mitgeführt (siehe `apps/api/src/lib/shop.ts`).
     * Begründung: `check-stock` liest diesen Zähler bereits heute direkt
     * (kein Sum-Join nötig), Verfügbarkeitsprüfungen bleiben O(1).
     */
    reserved: integer("reserved").notNull().default(0),
    /**
     * Auftrag E8-12 §3 (B-02): Nachbestandstermin/-menge je (Sitzung, SKU), beim
     * Sitzungsstart aus einem festen Demo-Plan berechnet (`lib/shop.ts`
     * `RESTOCK_PLAN`, relativ zu `sessions.t0_date`) - NULL, wenn für diesen Artikel kein
     * Termin bekannt ist (bewusst mindestens ein Artikel ohne Termin, Auftrag: "kein
     * Liefertermin bekannt" muss ehrlich sagbar bleiben). Format YYYY-MM-DD wie
     * `sessions.t0_date` (`lib/demo-dates.ts` `formatCivilDate`), kein nativer SQL-`date`-Typ,
     * um dieselbe stringbasierte Zivildatums-Handhabung wie im übrigen Schema fortzuführen.
     */
    restockExpectedAt: text("restock_expected_at"),
    restockQty: integer("restock_qty"),
    /**
     * Auftrag E8-12 §8 (Restpunkt E8-10 §3): `demo_stock` ist sitzungsbezogen (FK
     * `session_id`), lief bisher aber ohne eigene Löschfrist - nur der Reaper für
     * `demo_reservations`/`demo_cart_items` griff. Gleiches Muster wie
     * `demo_role_instances`/`demo_hotel_bookings`: Sitzungsende/-budgetende + 24h
     * (`lib/shop.ts` `computeShopDeleteAfter`), verkürzt bei Sitzungsende
     * (`tightenShopDataRetention`).
     */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.sku] }),
    deleteAfterIdx: index("demo_stock_delete_after_idx").on(table.deleteAfter),
  }),
);

/** Dummy-Kunden (Konzept §15.1), Ursprung: apps/web/src/demo/mock/customers.ts. Von n8n lesend abgefragt (shop-customer-context). */
export const demoCustomers = pgTable("demo_customers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  segment: text("segment").notNull(),
  note: text("note").notNull(),
});

/** Fiktive Bestellhistorie je Dummy-Kunde, sitzungsunabhängig (immer gleicher Ausgangszustand). */
export const demoCustomerOrders = pgTable("demo_customer_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderRef: text("order_ref").notNull(),
  customerId: text("customer_id")
    .notNull()
    .references(() => demoCustomers.id),
  orderDate: text("order_date").notNull(),
  items: jsonb("items").notNull().$type<Array<{ sku: string; name: string; quantity: number }>>(),
});

/**
 * Reservierungsjournal je (Sitzung, SKU) mit serverseitigem Ablauf (Konzept
 * §15.1/§15.4, Standard 20 Minuten). Genau eine Zeile je (Sitzung, SKU); eine
 * Warenkorbänderung verlängert `expires_at` sitzungsweit (siehe `lib/shop.ts`).
 */
export const demoReservations = pgTable(
  "demo_reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    sku: text("sku")
      .notNull()
      .references(() => demoProducts.sku),
    quantity: integer("quantity").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionSkuIdx: uniqueIndex("demo_reservations_session_sku_idx").on(table.sessionId, table.sku),
  }),
);

/** Sitzungsisolierter Warenkorb, ein Datensatz je Sitzung (Konzept §15.4). */
export const demoCarts = pgTable(
  "demo_carts",
  {
    sessionId: uuid("session_id")
      .primaryKey()
      .references(() => sessions.id, { onDelete: "cascade" }),
    customerId: text("customer_id").references(() => demoCustomers.id),
    version: integer("version").notNull().default(1),
    status: text("status").notNull().default("open"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Auftrag E8-12 §8 (Restpunkt E8-10 §3): siehe Kommentar an `demo_stock.delete_after`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    deleteAfterIdx: index("demo_carts_delete_after_idx").on(table.deleteAfter),
  }),
);

export const demoCartItems = pgTable(
  "demo_cart_items",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => demoCarts.sessionId, { onDelete: "cascade" }),
    sku: text("sku")
      .notNull()
      .references(() => demoProducts.sku),
    quantity: integer("quantity").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.sku] }),
  }),
);

/** Auftrag mit Zahlungsstatus (Konzept §15.2/§15.4); `id` im sichtbaren Format `DEMO-xxxxx`. */
export const demoOrders = pgTable(
  "demo_orders",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    customerId: text("customer_id").references(() => demoCustomers.id),
    version: integer("version").notNull().default(1),
    status: text("status").notNull(),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    items: jsonb("items").notNull().$type<Array<{ sku: string; name: string; quantity: number; unitPriceCents: number }>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** Auftrag E8-12 §8 (Restpunkt E8-10 §3): siehe Kommentar an `demo_stock.delete_after`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    deleteAfterIdx: index("demo_orders_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Demo-Zahlungsereignisse, an Auftrag UND Auftragsversion gebunden (Konzept
 * §15.4/§18): der Unique-Index verhindert, dass ein doppeltes oder
 * verspätetes Ereignis für dieselbe Version erneut verbucht wird.
 */
export const demoPaymentEvents = pgTable(
  "demo_payment_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => demoOrders.id),
    orderVersion: integer("order_version").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orderVersionIdx: uniqueIndex("demo_payment_events_order_version_idx").on(table.orderId, table.orderVersion),
  }),
);

/**
 * Idempotenzjournal für schreibende interne Shop-Operationen (Auftrag E5-01:
 * "jede schreibende interne Operation eine operation_id; Wiederholung liefert
 * dasselbe Ergebnis"). `operationId` ist Primärschlüssel; ein zweiter Aufruf
 * mit derselben ID liefert das gespeicherte `resultJson` unverändert zurück,
 * ohne `demo_stock`/`demo_reservations`/... erneut zu ändern (siehe
 * `withIdempotency` in `lib/shop.ts`).
 */
export const demoOperations = pgTable(
  "demo_operations",
  {
    operationId: text("operation_id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    resultJson: jsonb("result_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Auftrag E8-12 §8 (Restpunkt E8-10 §3): `demo_operations` ist das gemeinsame
     * Idempotenzjournal für Shop-, Service- UND Hotel-Schreibpfade (`withIdempotency` in
     * `lib/shop.ts`), sitzungsbezogen über `session_id`, aber bisher ohne eigene Löschfrist -
     * siehe Kommentar an `demo_stock.delete_after`, gleiche 24h-Regel, generisch berechnet
     * (kein Szenariobezug nötig).
     */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    deleteAfterIdx: index("demo_operations_delete_after_idx").on(table.deleteAfter),
  }),
);

export type ShopComplaintCategory = "defekt" | "falschlieferung" | "lieferverzug" | "unvollstaendig" | "sonstiges";
export type ShopComplaintWish = "ersatz" | "erstattung" | "reparatur" | "rueckruf" | "offen";
export type ShopComplaintMood = "ruhig" | "veraergert" | "sehr_veraergert";
export type ShopComplaintPriority = "normal" | "high";
export type ShopComplaintStatus = "open" | "escalated";

/**
 * Reklamations-/Eskalationsvorgänge der Bestell-Hotline (Auftrag E8-12 §2, B-01 - blockierender
 * Befund aus E8-11: ein verärgerter Kunde bekam bisher keinen Vorgang). Funktioniert
 * ausdrücklich auch ohne gewählte Kundenrolle (`order_ref`/`sku` dann NULL) - siehe
 * `lib/shop.ts` `openShopComplaint`. `id` ist der interne technische Schlüssel, `complaint_ref`
 * die sprechbare, dem Kunden genannte Kennung (`RK-` + 5 Zeichen, Format wie
 * `demo_service_cases.id`/`demo_orders.id`, hier aber bewusst getrennt von `id` geführt, siehe
 * Auftrag). `idempotency_key` speichert die vom Aufrufer übergebene `operationId` rein zur
 * Nachvollziehbarkeit - die tatsächliche Idempotenzgarantie kommt weiterhin aus
 * `withIdempotency`/`demo_operations` (wie bei jedem anderen Schreibpfad in diesem Repo), diese
 * Spalte ist kein zusätzlicher Durchsetzungsmechanismus. `priority`/`status`/`callback_due_at`
 * werden deterministisch serverseitig bestimmt (siehe Bericht E8-12 §2) - nie vom Agenten/Kunden
 * vorgegeben.
 */
export const demoShopComplaints = pgTable(
  "demo_shop_complaints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    complaintRef: text("complaint_ref").notNull().unique(),
    orderRef: text("order_ref"),
    sku: text("sku"),
    category: text("category").notNull().$type<ShopComplaintCategory>(),
    customerWish: text("customer_wish").notNull().$type<ShopComplaintWish>(),
    description: text("description").notNull(),
    customerMood: text("customer_mood").notNull().$type<ShopComplaintMood>(),
    priority: text("priority").notNull().default("normal").$type<ShopComplaintPriority>(),
    status: text("status").notNull().default("open").$type<ShopComplaintStatus>(),
    callbackDueAt: timestamp("callback_due_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key").notNull(),
    version: integer("version").notNull().default(1),
    /** Auftrag E8-12 §8: Sitzungsende/-budgetende + 24h, siehe Kommentar an `demo_stock.delete_after`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_shop_complaints_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_shop_complaints_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Nachbestands-Benachrichtigungen der Bestell-Hotline (Auftrag E8-12 §3, B-02 - wichtiger Befund
 * aus E8-11: ein Großmengenwunsch endete ohne Termin/Benachrichtigungsangebot). Rein demohaft
 * (Auftrag: "keine echten Kontaktdaten") - `notification_ref` ist die sprechbare Kennung
 * (`NB-` + 5 Zeichen), `expected_at` eine Kopie des zum Anlagezeitpunkt gültigen
 * `demo_stock.restock_expected_at` (kann sich später ändern, der Beleg bleibt am ursprünglichen
 * Versprechen). `idempotency_key` wie bei `demo_shop_complaints` rein zur Nachvollziehbarkeit.
 */
export const demoShopRestockNotifications = pgTable(
  "demo_shop_restock_notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    notificationRef: text("notification_ref").notNull().unique(),
    sku: text("sku")
      .notNull()
      .references(() => demoProducts.sku),
    quantity: integer("quantity").notNull(),
    channel: text("channel").notNull().$type<"rueckruf" | "email">(),
    expectedAt: text("expected_at"),
    idempotencyKey: text("idempotency_key").notNull(),
    /** Auftrag E8-12 §8: Sitzungsende/-budgetende + 24h, siehe Kommentar an `demo_stock.delete_after`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_shop_restock_notifications_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_shop_restock_notifications_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Dummy-Rollen je Szenario (Auftrag E8-01 §2, Briefing §0.3/§1.4/§2.4/§3.4): generisches
 * Modell statt eines Shop-Sonderwegs, geteilter unveränderlicher Seed (wie `demo_customers`/
 * `demo_products`). `id` ist die sichtbare Kennung aus dem Briefing (z. B. `SV-C101`,
 * `TS-C201`, `HT-G301`) und global eindeutig (Konvention: Präfix je Szenario, nicht als
 * Datenbankzwang durchgesetzt - eine zusätzliche Eindeutigkeit über `scenario` wäre
 * redundant, da die Konvention selbst schon Kollisionen ausschließt und ein Primärschlüssel
 * über zwei Spalten `roleId`-Referenzen anderswo unnötig verkompliziert hätte). `seed` enthält
 * den rollenspezifischen Ausgangsbestand als Vorlage (bestehende Aufträge, Buchungen,
 * Gerätezustände - Inhalt kommt je Szenario in E8-03/05/07, hier nur ein Testfixture); wird bei
 * der Rollenwahl unverändert nach `demo_role_instances` kopiert (`lib/roles.ts`).
 */
export const demoRoles = pgTable(
  "demo_roles",
  {
    id: text("id").primaryKey(),
    scenario: text("scenario").notNull(),
    displayName: text("display_name").notNull(),
    /** Kurzanliegen für die Startkarte (Briefing §1.4/§2.4/§3.4). */
    summary: text("summary").notNull(),
    /** `example.com`-Kontakt, nie die echte Ticket-E-Mail (Briefing §0.3). */
    contact: text("contact").notNull(),
    seed: jsonb("seed").notNull().$type<unknown>(),
  },
  (table) => ({
    scenarioIdx: index("demo_roles_scenario_idx").on(table.scenario),
  }),
);

/**
 * Sitzungsbezogene Instanz des rollenspezifischen Ausgangsbestands (Auftrag E8-01 §3,
 * Briefing §0.4/§4.3: "Alle veränderlichen Vorgänge ... werden ... je Sitzung isoliert"), eine
 * unveränderte Kopie von `demo_roles.seed` zum Zeitpunkt der Rollenwahl - künftige
 * szenariospezifische Werkzeuge (E8-03/05/07) lesen/ändern ausschließlich diese Kopie, nie den
 * geteilten Seed. `deleteAfter` = Sitzungsende + 24h (Nachgesprächsansicht bleibt so lange
 * möglich, Auftrag E8-01 §3); bei der Rollenwahl zunächst optimistisch auf `reservedUntil` (das
 * Sitzungsbudget-Ende) + 24h gesetzt, sodass auch ohne ausdrückliches Sitzungsende eine feste
 * Frist existiert, und beim tatsächlichen Sitzungsende auf `endedAt` + 24h verkürzt
 * (`lib/roles.ts` `tightenRoleInstanceRetention`, an denselben Stellen aufgerufen wie
 * `releaseAllReservationsForSession`). Löschung über den bestehenden Fristenlauf
 * (`lib/retention.ts` `expireRetainedData`).
 */
export const demoRoleInstances = pgTable(
  "demo_role_instances",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => demoRoles.id),
    data: jsonb("data").notNull().$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.roleId] }),
    deleteAfterIdx: index("demo_role_instances_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Kalenderressourcen nach ADR-004 (Auftrag E8-01 §4, Briefing §1.2/§2.3: Team A/B,
 * Rückrufkapazität) - geteilter, unveränderlicher Seed. `businessHours` ist eine Map
 * Wochentag ("1"=Montag ... "5"=Freitag, fehlender Schlüssel = geschlossen) auf
 * `{start, end}` als "HH:MM"; `slotMinutes` das Slotraster für `findSlots`.
 */
export const demoCalendarResources = pgTable(
  "demo_calendar_resources",
  {
    scenario: text("scenario").notNull(),
    resourceKey: text("resource_key").notNull(),
    displayName: text("display_name").notNull(),
    businessHours: jsonb("business_hours").notNull().$type<Record<string, { start: string; end: string }>>(),
    slotMinutes: integer("slot_minutes").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.scenario, table.resourceKey] }),
  }),
);

/**
 * Geteilte, nur lesbare Belegungen aus dem Seed (Auftrag E8-01 §4), relativ zu T0 definiert
 * (`dayOffset`, Briefing §0.4: "an jedem neuen Durchlauf existieren passende freie und belegte
 * Beispiele" - ein fester Kalendertag würde nach wenigen Wochen in der Vergangenheit liegen).
 * `startMinute`/`endMinute` sind Minuten seit lokaler Mitternacht (Europe/Budapest). Gilt für
 * JEDE Sitzung gleich (kein `sessionId`) - im Unterschied zu `demo_appointments` unten.
 */
export const demoCalendarBlocks = pgTable("demo_calendar_blocks", {
  id: uuid("id").primaryKey().defaultRandom(),
  scenario: text("scenario").notNull(),
  resourceKey: text("resource_key").notNull(),
  dayOffset: integer("day_offset").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  label: text("label"),
});

/**
 * Sitzungsisolierte Termine (Auftrag E8-01 §4, Briefing §4.3: "Nur Freigaben/Änderungen
 * innerhalb derselben Sitzung wirken auf deren Kalender"). Eine Konfliktprüfung
 * (`lib/calendar.ts` `findSlots`/`commitAppointment`) berücksichtigt für eine Sitzung deren
 * EIGENE Zeilen hier PLUS die geteilten `demo_calendar_blocks` - niemals die Termine einer
 * fremden Sitzung (das wäre eine reale, keine Demo-Kapazitätskonkurrenz zwischen zwei
 * gleichzeitigen Besuchern). `caseRef` ist ein freier Verweis auf einen fachlichen Vorgang
 * (Ticket-/Auftrags-/Buchungskennung); die konkreten Vorgangstabellen kommen mit den
 * Szenarien (E8-03/05/07) - hier bewusst kein Fremdschlüssel, um dieses Backend nicht an eine
 * noch nicht existierende Tabelle zu binden. `version` wie bei `demo_carts`/`demo_orders`
 * (Konzept §18: "Objektversion") - jede Umbuchung/Stornierung erhöht sie um 1.
 */
export const demoAppointments = pgTable(
  "demo_appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    scenario: text("scenario").notNull(),
    resourceKey: text("resource_key").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("confirmed"),
    caseRef: text("case_ref"),
    version: integer("version").notNull().default(1),
    /**
     * Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_role_instances`/
     * `demo_hotel_bookings` (Sitzungsende + 24h, `lib/calendar.ts` `computeCalendarDeleteAfter`/
     * `expireCalendarData`) - vor diesem Auftrag blieb `demo_appointments` unbegrenzt bestehen.
     */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_appointments_session_idx").on(table.sessionId),
    // Grundlage der Konfliktprüfung: alle (noch) aktiven Termine einer Ressource in einer
    // Sitzung, sortiert nach Beginn (lib/calendar.ts).
    resourceRangeIdx: index("demo_appointments_resource_range_idx").on(table.scenario, table.resourceKey, table.sessionId, table.startsAt),
    deleteAfterIdx: index("demo_appointments_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Sitzungsisolierte Serviceaufträge (Auftrag E8-03 §2, Briefing §1.2/§1.4): aus dem
 * rollenspezifischen Seed (`demo_role_instances.data.orders`) materialisiert, sobald ein
 * Service-Werkzeug erstmals für die Sitzung läuft (`lib/service.ts` `ensureServiceOrdersMaterialized`)
 * - nicht schon bei der Rollenwahl selbst, damit `lib/roles.ts` (E8-01) generisch bleibt und
 * nichts über Serviceaufträge wissen muss. `(sessionId, orderRef)` ist der Primärschlüssel
 * (nicht `orderRef` allein): dieselbe sichtbare Kennung aus dem geteilten Seed, z. B. `SV-O101`,
 * existiert unverändert in jeder Sitzung, die Leas Rolle wählt - eine globale Eindeutigkeit wäre
 * falsch. Ein neu angelegter Auftrag (z. B. Ninas Fensterpaket) bekommt eine frisch erzeugte
 * `SV-O######`-Kennung (`generateServiceOrderRef`, Auftrag E8-03 §3). `appointmentId` zeigt auf
 * den jeweils gültigen Termin (bei `completed` der historische, bei `appointment_confirmed` der
 * anstehende) - bewusst kein Fremdschlüssel auf `demo_appointments` mit `onDelete:"cascade""`
 * (bleibt stehen, falls ein Termin storniert statt umgebucht wird).
 */
export const demoServiceOrders = pgTable(
  "demo_service_orders",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    orderRef: text("order_ref").notNull(),
    /** office|stairwell|windows (Briefing §1.2, `lib/scenario-rules.ts` SUPPORT_PACKAGES). */
    serviceKind: text("service_kind").notNull(),
    objectLabel: text("object_label").notNull(),
    /** open|appointment_confirmed|manual_review|completed (Briefing §1.8). */
    status: text("status").notNull().default("open"),
    appointmentId: uuid("appointment_id").references(() => demoAppointments.id),
    version: integer("version").notNull().default(1),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_appointments` oben. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.orderRef] }),
    deleteAfterIdx: index("demo_service_orders_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Reklamations-/Rückruffälle (Auftrag E8-03 §2/§5, Briefing §1.5/§1.6): `id` ist die sichtbare
 * Kennung (`SV-F######`, wie `demo_orders.id` beim Shop), global eindeutig erzeugt
 * (`generateServiceCaseRef`) statt sitzungsgebunden zusammengesetzt - ein Fall wird nie über
 * mehrere Sitzungen hinweg wiederverwendet. `orderRef` ist ein freier Verweis auf
 * `demo_service_orders` innerhalb derselben Sitzung (kein Fremdschlüssel, analog
 * `demo_appointments.caseRef` in E8-01: die Konsistenz prüft ausschließlich die
 * Anwendungslogik in `lib/service.ts`), NULL bei einem Rückruf ohne konkreten Auftragsbezug.
 * `eligible`/`reason` sind das Ergebnis der Anspruchsprüfung zum Zeitpunkt der Anlage (Briefing
 * §1.2: "Anspruch und Frist prüft das Backend") - ein späterer Fristablauf ändert einen bereits
 * angelegten Fall nicht rückwirkend. Genau ein weiterer `eligible=true`-Fall mit demselben
 * `orderRef` wird von `lib/service.ts` abgelehnt (`already_remediated`) - keine zweite
 * kostenlose Nachbesserung (Briefing §1.6).
 */
export const demoServiceCases = pgTable(
  "demo_service_cases",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** complaint|callback (Briefing §1.6). */
    kind: text("kind").notNull(),
    orderRef: text("order_ref"),
    description: text("description").notNull(),
    eligible: boolean("eligible").notNull(),
    reason: text("reason").notNull(),
    /** Nur gesetzt, wenn `eligible` - die Leistungsart, mit der der kostenlose Nachbesserungstermin gebucht werden darf. */
    allowedServiceKind: text("allowed_service_kind"),
    /** open|scheduled|manual_review (Briefing §1.8). */
    status: text("status").notNull().default("open"),
    appointmentId: uuid("appointment_id").references(() => demoAppointments.id),
    /**
     * Auftrag E8-12 §6 (B-07), analog `demo_tech_tickets.priority`: "normal"|"high", serverseitig
     * abgeleitet (`lib/service.ts` `deriveServiceCasePriority`) aus dem optionalen
     * `customer_mood`-Werkzeugparameter und/oder einer wiederholten Reklamation derselben
     * Sitzung - ohne Angabe bleibt "normal" (abwärtskompatibel).
     */
    priority: text("priority").notNull().default("normal"),
    version: integer("version").notNull().default(1),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_service_orders` oben. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_service_cases_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_service_cases_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Simulierte Geräte des technischen Supports "SIMEAS Connect" (Auftrag E8-05 §1, Briefing §2):
 * je Sitzung + Rolle ein Hub H1 (`kind:"hub_h1"`), höchstens ein Node N1 (`kind:"node_n1"`), aus
 * dem rollenspezifischen Seed (`demo_role_instances.data.devices`) materialisiert
 * (`lib/tech-simulator.ts` `ensureTechDevicesMaterialized`), analog `demo_service_orders`.
 * `knownIssue` ist zusätzlich zu den im Auftrag genannten Feldern ("Felder u. a. ...") die
 * deterministische Ursache, die `lib/tech-simulator.ts` beim Diagnostizieren ausliest -
 * SIM-W01/SIM-N02 am Node, SIM-U03 am Hub; NULL = kein bekanntes Problem. `signalLevel` trägt den
 * synthetischen Mbit/s-Wert (Briefing §2.4: 18 -> 72 nach Standortwechsel), `location` den
 * Standorttext, beide nur für `node_n1` gesetzt. `version` ist die optimistische Sperre für
 * `tech_restart_node.expectedVersion` (Auftrag E8-05 §3).
 */
export const demoTechDevices = pgTable(
  "demo_tech_devices",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    /** hub_h1|node_n1 (Briefing §2.1). */
    kind: text("kind").notNull(),
    /** online|offline|hung (Briefing §2.8). */
    status: text("status").notNull().default("online"),
    signalLevel: integer("signal_level"),
    location: text("location"),
    /** SIM-W01|SIM-N02|SIM-U03|NULL - deterministische Ursache (s. o.), kein Teil der ElevenLabs-Werkzeugantwort. */
    knownIssue: text("known_issue"),
    version: integer("version").notNull().default(1),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_hotel_bookings`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.deviceId] }),
    deleteAfterIdx: index("demo_tech_devices_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Diagnoseergebnisse (Auftrag E8-05 §1/§2): jede `tech_run_diagnostics`-Ausführung erzeugt genau
 * eine Zeile, `simulated` ist immer `true` (Briefing §2.4: "ausdrücklich simuliert"). `deviceId`
 * ist ein freier Verweis auf `demo_tech_devices` innerhalb derselben Sitzung (kein Fremdschlüssel,
 * analog `demo_appointments.caseRef`/`demo_service_cases.orderRef`) - die Anwendungslogik prüft
 * die Zugehörigkeit in `lib/tech-simulator.ts`. `values` hält die synthetischen Messwerte
 * (z. B. `{mbit_s: 18}`), `code` den zum Zeitpunkt der Messung ermittelten Diagnosecode oder NULL.
 */
export const demoTechDiagnostics = pgTable(
  "demo_tech_diagnostics",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    /** connection|signal|speed|status (Briefing §2.6). */
    testType: text("test_type").notNull(),
    code: text("code"),
    values: jsonb("values").notNull().$type<Record<string, string | number>>(),
    simulated: boolean("simulated").notNull().default(true),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_tech_devices`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_tech_diagnostics_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_tech_diagnostics_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Neustart-Aktionen des simulierten N1 (Auftrag E8-05 §1/§2): `toolCallId` ist der intern je
 * `/api/tools/techsupport/tech_restart_node`-Aufruf frisch vergebene `registerScenarioTool`-
 * `toolCallId` (zugleich `withIdempotency`-`operationId`, Auftrag E8-05 §3, analog dem gesamten
 * Schreibpfad in `lib/service.ts`) - eine Wiederholung MIT genau dieser Kennung liefert über
 * `withIdempotency`/`demo_operations` dasselbe zwischengespeicherte Ergebnis (kein zweiter
 * Insert), eine Anfrage MIT EINER ANDEREN Kennung während eine Zeile hier noch `in_progress`
 * ist, wird abgelehnt (`action_in_progress`) - nie zwei gleichzeitige Aktionen auf demselben
 * Gerät. Da der Neustart synchron simuliert wird (kein Job-Mechanismus, Briefing §2.6), erreicht
 * `status` in der Praxis unmittelbar `done`; das Feld existiert trotzdem vollständig für den
 * Vertrag (Auftrag E8-05 §2 verlangt es ausdrücklich, mit Test).
 */
export const demoTechActions = pgTable(
  "demo_tech_actions",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    /** in_progress|done (Auftrag E8-05 §2/§3). */
    status: text("status").notNull().default("in_progress"),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_tech_devices`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionDeviceIdx: index("demo_tech_actions_session_device_idx").on(table.sessionId, table.deviceId),
    deleteAfterIdx: index("demo_tech_actions_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Supporttickets (Auftrag E8-05 §1/§3, Briefing §2.6): `diagnosticIds`/`stepsTaken` sind jsonb-
 * Arrays - `stepsTaken` wird ausschließlich aus `demo_tech_diagnostics`/`demo_tech_actions`
 * abgeleitet (Auftrag E8-05 §3: "Ticket speichert die tatsächlich ausgeführten Schritte ...,
 * nicht aus dem Freitext"), nie aus dem freien `summary`-Text übernommen. `appointmentId` zeigt
 * auf den gebuchten Rückruftermin (NULL bis `tech_book_callback`), bewusst ohne
 * `onDelete:"cascade"` wie `demo_service_orders.appointment_id` (bleibt stehen, falls ein Termin
 * storniert statt umgebucht wird - in dieser Ausbaustufe nicht genutzt, aber konsistent mit dem
 * Kalendermodell). `version` schützt `tech_book_callback.expectedVersion` vor doppelten Buchungen.
 */
export const demoTechTickets = pgTable(
  "demo_tech_tickets",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    diagnosticIds: jsonb("diagnostic_ids").notNull().$type<string[]>(),
    stepsTaken: jsonb("steps_taken").notNull().$type<string[]>(),
    /** phone|email (Auftrag E8-05 §3). */
    contactPreference: text("contact_preference").notNull(),
    /** normal|high - high bei bekannter Anschlussstörung (SIM-U03), sonst normal. */
    priority: text("priority").notNull().default("normal"),
    /** open|callback_scheduled (Briefing §2.8). */
    status: text("status").notNull().default("open"),
    appointmentId: uuid("appointment_id").references(() => demoAppointments.id),
    version: integer("version").notNull().default(1),
    /** Auftrag E8-10 §2 (Befund A-02): dieselbe Bereinigung wie `demo_tech_devices`. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_tech_tickets_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_tech_tickets_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Zimmerbestand des Hotel Seebogen (Auftrag E8-07 §1, Briefing §3.1): 48 Zimmer, geteilter,
 * unveränderlicher Seed (wie `demo_calendar_resources`) - `accessible` markiert die zwei
 * stufenlos zugänglichen Superior-Zimmer (Teil des Kontingents, keine Zusatzzimmer). Kein
 * `sessionId`: derselbe physische Zimmerbestand für jede Sitzung, die Belegung selbst ist über
 * `demo_hotel_room_blocks`/`demo_hotel_bookings` sitzungsbezogen isoliert (s. u.).
 */
export const demoHotelRooms = pgTable(
  "demo_hotel_rooms",
  {
    roomId: text("room_id").primaryKey(),
    /** single|comfort_double|superior_double|family (Briefing §3.1, `lib/scenario-rules.ts` HOTEL_CATEGORY_INFO). */
    category: text("category").notNull(),
    accessible: boolean("accessible").notNull().default(false),
  },
  (table) => ({
    categoryIdx: index("demo_hotel_rooms_category_idx").on(table.category),
  }),
);

/**
 * Geteilter, nur lesbarer Seed-Belegungsplan je Zimmer und Nacht (Auftrag E8-07 §1, Briefing
 * §3.4: "ein kleiner expliziter Belegungsplan reduziert die freie Kapazität je Nacht"),
 * `dayOffset` relativ zu T0 (Briefing §0.4, analog `demo_calendar_blocks`). Gilt für JEDE
 * Sitzung gleich - stellt die Grundbelegung durch andere (nicht modellierte) Gäste dar. Eine
 * Nacht mit `demo_hotel_room_blocks`-Zeilen für alle Zimmer einer Kategorie macht diese
 * Kategorie für diese Nacht vollständig belegt (Familienzimmer-Beispiel, Briefing §3.4).
 */
export const demoHotelRoomBlocks = pgTable(
  "demo_hotel_room_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roomId: text("room_id").notNull(),
    dayOffset: integer("day_offset").notNull(),
  },
  (table) => ({
    roomDayIdx: uniqueIndex("demo_hotel_room_blocks_room_day_idx").on(table.roomId, table.dayOffset),
  }),
);

/**
 * Geteilte Grundbelegung des Parkplatzkontingents je Nacht (Auftrag E8-07 §1, Briefing §3.1: 12
 * Parkplätze). `occupiedCount` ist die Anzahl der durch (nicht modellierte) andere Gäste
 * belegten Plätze dieser Nacht - addiert sich zur Zahl der `parking:true`-Buchungen der
 * jeweiligen Sitzung (`lib/hotel.ts`). Fehlt eine Zeile für einen `dayOffset`, gilt 0.
 */
export const demoHotelParkingBlocks = pgTable("demo_hotel_parking_blocks", {
  dayOffset: integer("day_offset").primaryKey(),
  occupiedCount: integer("occupied_count").notNull().default(0),
});

/**
 * Sitzungsisolierte Buchungen (Auftrag E8-07 §1, Briefing §3.4/§4.3): `(sessionId, id)` als
 * zusammengesetzter Primärschlüssel statt `id` allein - analog `demo_service_orders.orderRef`,
 * NICHT wie `demo_tech_tickets.id` (dort gibt es keine vorab geseedete, über mehrere Sitzungen
 * hinweg gleich benannte Zeile). Grund: Familie Kovács' `HT-B302` und Michaels eingecheckte
 * Buchung sind feste, aus dem Rollenseed materialisierte Kennungen (`lib/hotel.ts`
 * `ensureHotelBookingsMaterialized`), die in JEDER Sitzung, die diese Rolle wählt, unter
 * demselben sichtbaren Namen existieren müssen. `roomId` ist ein freier Verweis auf
 * `demo_hotel_rooms` (kein Fremdschlüssel, analog `demo_appointments.caseRef` - die
 * Fachlogik prüft die Zugehörigkeit). `positions`/`totalEur` sind ein Preis-Snapshot zum
 * Zeitpunkt der letzten Bestätigung/Änderung (Briefing §3.2: "Server liefert den vollständigen
 * Demo-Gesamtpreis"). `deleteAfter` folgt demselben Muster wie `demo_role_instances.deleteAfter`
 * (Auftrag E8-01 §3) - Bereinigungsweg für Auftrag E8-07 §"Sitzungsisolation".
 */
export const demoHotelBookings = pgTable(
  "demo_hotel_bookings",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    /** confirmed|cancelled|checked_in (Briefing §3.8). */
    status: text("status").notNull().default("confirmed"),
    version: integer("version").notNull().default(1),
    roomId: text("room_id").notNull(),
    category: text("category").notNull(),
    arrivalDayOffset: integer("arrival_day_offset").notNull(),
    departureDayOffset: integer("departure_day_offset").notNull(),
    adults: integer("adults").notNull(),
    childrenAges: jsonb("children_ages").notNull().$type<number[]>().default([]),
    breakfast: boolean("breakfast").notNull().default(false),
    parking: boolean("parking").notNull().default(false),
    positions: jsonb("positions").notNull().$type<Array<{ label: string; totalEur: number }>>(),
    totalEur: integer("total_eur").notNull(),
    /** Gespeicherter Hinweis aus einer `late_arrival`-Gästewunschanfrage (Briefing §3.2/§3.6), NULL ohne Hinweis. */
    arrivalNote: text("arrival_note"),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.sessionId, table.id] }),
    sessionRoomIdx: index("demo_hotel_bookings_session_room_idx").on(table.sessionId, table.roomId),
    deleteAfterIdx: index("demo_hotel_bookings_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Befristete Angebote (Auftrag E8-07 §1, Briefing §3.2: "hält kein Zimmer frei ... gilt 5
 * Minuten"). `id` global eindeutig (nie vorab geseedet, wie `demo_tech_tickets.id`).
 * `bookingId`/`expectedVersion` nur bei einer Änderung gesetzt (sonst NULL = neue Buchung).
 * `consumedBookingId`/`consumedAt` machen `hotel_commit_booking` idempotent über den
 * `quoteId` hinweg (Auftrag E8-07 §3: "zweiter Commit desselben quoteId liefert dieselbe
 * Buchung") - unabhängig von der HTTP-Idempotenz über `operationId`/`demo_operations`.
 */
export const demoHotelQuotes = pgTable(
  "demo_hotel_quotes",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    roleId: text("role_id"),
    category: text("category").notNull(),
    arrivalDayOffset: integer("arrival_day_offset").notNull(),
    departureDayOffset: integer("departure_day_offset").notNull(),
    adults: integer("adults").notNull(),
    childrenAges: jsonb("children_ages").notNull().$type<number[]>().default([]),
    breakfast: boolean("breakfast").notNull().default(false),
    parking: boolean("parking").notNull().default(false),
    accessible: boolean("accessible").notNull().default(false),
    bookingId: text("booking_id"),
    expectedVersion: integer("expected_version"),
    positions: jsonb("positions").notNull().$type<Array<{ label: string; totalEur: number }>>(),
    totalEur: integer("total_eur").notNull(),
    previousTotalEur: integer("previous_total_eur"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedBookingId: text("consumed_booking_id"),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_hotel_quotes_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_hotel_quotes_delete_after_idx").on(table.deleteAfter),
  }),
);

/**
 * Gästewünsche (Auftrag E8-07 §1, Briefing §3.2/§3.6): `id` global eindeutig (wie
 * `demo_tech_tickets.id` - nie vorab geseedet). `bookingId` ist ein freier Verweis auf
 * `demo_hotel_bookings` innerhalb derselben Sitzung (kein Fremdschlüssel - dessen
 * Primärschlüssel ist zusammengesetzt, die Fachlogik prüft die Zugehörigkeit).
 */
export const demoHotelGuestRequests = pgTable(
  "demo_hotel_guest_requests",
  {
    id: text("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    bookingId: text("booking_id").notNull(),
    /** late_arrival|late_checkout|reception_callback (Briefing §3.6). */
    type: text("type").notNull(),
    /** noted|pending_review (Briefing §3.2/§3.6). */
    status: text("status").notNull(),
    description: text("description").notNull(),
    /** Auftrag E8-12 §6 (B-07): siehe Kommentar an `demo_service_cases.priority`, analoge Ableitung in `lib/hotel.ts` `deriveGuestRequestPriority`. */
    priority: text("priority").notNull().default("normal"),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionIdx: index("demo_hotel_guest_requests_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_hotel_guest_requests_delete_after_idx").on(table.deleteAfter),
  }),
);

// =================================================================================================
// Patientenservice "SIMEAS DemoCare" (Szenario `emotive`, Auftrag E15-01 §1)
//
// Alle sieben Tabellen sind sitzungsisoliert (`session_id`, `ON DELETE CASCADE`) und tragen
// `delete_after` (Löschkette wie die Hoteltabellen, `lib/emotive.ts`). Es werden bewusst keine
// Gesundheitsangaben gespeichert: Terminbezeichnungen ohne Fachrichtung/Anlass, einzig freies
// Feld ist die hart begrenzte sachliche Kurzzusammenfassung (`demo_emotive_cases.summary`).
// =================================================================================================

/** Die (fiktive) Patientin der Sitzung; `version` ist die Optimistic-Locking-Version der Buchung. */
export const demoEmotivePatients = pgTable(
  "demo_emotive_patients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    demoId: text("demo_id").notNull(),
    displayName: text("display_name").notNull(),
    version: integer("version").notNull().default(1),
    /** Knapper Spielhinweis aus der Startkarte (`EM-R0x`), `null` bei der neutralen Karte. */
    rolePlayHint: text("role_play_hint"),
    /** `false` = Erkennungstest (Auftrag E15-01 §1.5): der Hinweis wird dem Agenten nicht ausgeliefert. */
    hintVisibleToAgent: boolean("hint_visible_to_agent").notNull().default(true),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionUnique: uniqueIndex("demo_emotive_patients_session_unique").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_patients_delete_after_idx").on(table.deleteAfter),
  }),
);

export const demoEmotiveAppointments = pgTable(
  "demo_emotive_appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").notNull(),
    label: text("label").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    /** `cancelled` (abgesagter Originaltermin) | `booked`. */
    state: text("state").notNull(),
    version: integer("version").notNull().default(1),
    /** Nur bei `booked`: Angebot/Slot, aus dem gebucht wurde - Grundlage der Buchungsidempotenz. */
    offerId: text("offer_id"),
    slotId: text("slot_id"),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionAppointmentUnique: uniqueIndex("demo_emotive_appointments_session_appt_unique").on(table.sessionId, table.appointmentId),
    sessionIdx: index("demo_emotive_appointments_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_appointments_delete_after_idx").on(table.deleteAfter),
    stateCheck: check("demo_emotive_appointments_state_check", sql`${table.state} in ('cancelled', 'booked')`),
  }),
);

export const demoEmotiveSlots = pgTable(
  "demo_emotive_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    slotId: text("slot_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    label: text("label").notNull(),
    taken: boolean("taken").notNull().default(false),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionSlotUnique: uniqueIndex("demo_emotive_slots_session_slot_unique").on(table.sessionId, table.slotId),
    sessionIdx: index("demo_emotive_slots_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_slots_delete_after_idx").on(table.deleteAfter),
  }),
);

export const demoEmotiveOffers = pgTable(
  "demo_emotive_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    offerId: text("offer_id").notNull(),
    slotIds: jsonb("slot_ids").notNull().$type<string[]>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    committed: boolean("committed").notNull().default(false),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionOfferUnique: uniqueIndex("demo_emotive_offers_session_offer_unique").on(table.sessionId, table.offerId),
    sessionIdx: index("demo_emotive_offers_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_offers_delete_after_idx").on(table.deleteAfter),
  }),
);

export const demoEmotiveCases = pgTable(
  "demo_emotive_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** Buchstabierbar: `EMO-` + vier Ziffern, eindeutig je Sitzung. */
    caseNo: text("case_no").notNull(),
    /** `waitlist` | `callback` | `other`. */
    kind: text("kind").notNull(),
    summary: varchar("summary", { length: 200 }).notNull(),
    state: text("state").notNull().default("open"),
    idempotencyKey: text("idempotency_key"),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionCaseUnique: uniqueIndex("demo_emotive_cases_session_case_unique").on(table.sessionId, table.caseNo),
    sessionKindUnique: uniqueIndex("demo_emotive_cases_session_kind_unique").on(table.sessionId, table.kind),
    sessionKeyUnique: uniqueIndex("demo_emotive_cases_session_key_unique").on(table.sessionId, table.idempotencyKey),
    sessionIdx: index("demo_emotive_cases_session_idx").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_cases_delete_after_idx").on(table.deleteAfter),
    kindCheck: check("demo_emotive_cases_kind_check", sql`${table.kind} in ('waitlist', 'callback', 'other')`),
  }),
);

export const demoEmotiveHandoffs = pgTable(
  "demo_emotive_handoffs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** Heute nur `noted` - es wird niemand verbunden. */
    state: text("state").notNull().default("noted"),
    note: varchar("note", { length: 200 }),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionUnique: uniqueIndex("demo_emotive_handoffs_session_unique").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_handoffs_delete_after_idx").on(table.deleteAfter),
  }),
);

export const demoEmotiveFeedback = pgTable(
  "demo_emotive_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** `yes` | `partly` | `no`. */
    takenSeriously: text("taken_seriously").notNull(),
    /** `ok` | `too_fast` | `too_slow`. */
    pace: text("pace").notNull(),
    /** `yes` | `no`. */
    nextStepClear: text("next_step_clear").notNull(),
    comment: varchar("comment", { length: 300 }),
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionUnique: uniqueIndex("demo_emotive_feedback_session_unique").on(table.sessionId),
    deleteAfterIdx: index("demo_emotive_feedback_delete_after_idx").on(table.deleteAfter),
  }),
);

/** Zwei Rollen statt eines Kontos (Auftrag E7-01e, ADR-009, ergänzt ADR-002). */
export type AdminRole = "owner" | "agent";
export type AdminAuthKind = "password_totp" | "token";

/**
 * Admin-Konten (Auftrag E7-01 §1/ADR-002, erweitert um Auftrag E7-01e/ADR-009:
 * genau ein `owner` (Passwort+TOTP, Browser/Dashboard) und höchstens ein
 * `agent` (Zufallstoken, nur loopback, für den Projektmanager und
 * Claude-Code-Agenten) - beide Zeilen in derselben Tabelle, nie mehr als eine
 * je Rolle (siehe `singleOwnerIdx`/`singleAgentIdx` unten, KEINE reine
 * Anwendungslogik). Einrichtung ausschließlich über die CLIs (`admin:setup`
 * für den Inhaber, `admin:agent-token` für den Agenten), nie über eine
 * HTTP-Route. `passwordHash`/`totpSecretEncrypted` sind für `role="owner"`
 * gesetzt (Argon2id bzw. AES-256-GCM mit `ADMIN_TOTP_KEY`, nie im Klartext),
 * für `role="agent"` NULL; `agentTokenHash` ist umgekehrt nur für `role="agent"`
 * gesetzt (gleiches Hash-Verfahren wie Sitzungstoken, `lib/session-token.ts`
 * `hashToken`/hier `hashAdminToken`). `roleAuthKindChk` erzwingt diese
 * Zuordnung zusätzlich als Datenbank-Constraint (nicht nur Anwendungslogik).
 * `totpLastStep` verhindert die Wiederverwendung desselben TOTP-Codes
 * innerhalb seines Gültigkeitsfensters (RFC 6238 §5: „a prover may send the
 * same OTP inside a small time window more than once"), gilt nur für den
 * Inhaber. Sperre nach `failedAttempts>=5` für 15 Minuten (`lockedUntil`) gilt
 * ebenfalls nur für den Inhaber - der Agent hat kein Sperr-/Fehlversuchsmodell
 * (siehe Bericht: ein statisches Maschinen-Token, geschützt durch Loopback +
 * die globale Admin-Rate-Grenze, keine sinnvolle "Kontosperre" ohne Mensch,
 * der sie aufhebt).
 */
export const adminUsers = pgTable(
  "admin_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull().unique(),
    role: text("role").notNull().default("owner").$type<AdminRole>(),
    authKind: text("auth_kind").notNull().default("password_totp").$type<AdminAuthKind>(),
    passwordHash: text("password_hash"),
    totpSecretEncrypted: text("totp_secret_encrypted"),
    agentTokenHash: text("agent_token_hash"),
    totpLastStep: integer("totp_last_step"),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Genau ein owner, höchstens ein agent (Auftrag E7-01e §2): ein partieller Unique-Index
    // auf einer Spalte, deren Wert innerhalb der gefilterten Zeilen ohnehin konstant ist -
    // derselbe Aufbau wie `sessions.activeTestCodeIdx` oben, hier auf `role` statt `state`.
    singleOwnerIdx: uniqueIndex("admin_users_single_owner_idx")
      .on(table.role)
      .where(sql`${table.role} = 'owner'`),
    singleAgentIdx: uniqueIndex("admin_users_single_agent_idx")
      .on(table.role)
      .where(sql`${table.role} = 'agent'`),
    roleAuthKindChk: check(
      "admin_users_role_auth_kind_chk",
      sql`(role = 'owner' AND auth_kind = 'password_totp' AND password_hash IS NOT NULL AND totp_secret_encrypted IS NOT NULL AND agent_token_hash IS NULL)
       OR (role = 'agent' AND auth_kind = 'token' AND agent_token_hash IS NOT NULL AND password_hash IS NULL AND totp_secret_encrypted IS NULL)`,
    ),
  }),
);

/** Wiederherstellungscodes (Auftrag E7-01 §1): nur als Hash gespeichert, `usedAt` macht jeden Code einmal verwendbar. */
export const adminRecoveryCodes = pgTable("admin_recovery_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminUserId: uuid("admin_user_id")
    .notNull()
    .references(() => adminUsers.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Zwischenzustand zwischen Passwort- und TOTP-Schritt (Auftrag E7-01 §1: "kurzlebiges
 * pending-Token, 5 min"). Eigene Tabelle statt In-Prozess-Zustand, damit ein
 * Dienstneustart zwischen beiden Schritten nicht zu einem stillen 401 führt und die
 * Semantik mit der übrigen Tokenspeicherung (nur Hash) konsistent bleibt.
 */
export const adminPendingLogins = pgTable("admin_pending_logins", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminUserId: uuid("admin_user_id")
    .notNull()
    .references(() => adminUsers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Admin-Sitzungen (Auftrag E7-01 §1, ADR-002): Token nur als Hash, absolute
 * Laufzeit `expires_at` (12h), Leerlaufgrenze über `last_seen_at` (30min,
 * serverseitig bei jedem authentifizierten Aufruf nachgezogen - analog
 * `sessions.last_seen_at` in `lib/events.ts`). `ip_hash` wie
 * `tickets.request_ip_hash` (`hashIp`), `user_agent` gekürzt (siehe
 * `lib/admin/session.ts`, max. 200 Zeichen).
 */
export const adminSessions = pgTable("admin_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminUserId: uuid("admin_user_id")
    .notNull()
    .references(() => adminUsers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  ipHash: text("ip_hash"),
  userAgent: text("user_agent"),
});

/**
 * Laufzeitkonfiguration (Auftrag E7-01 §2): `value` überschreibt den
 * Env-Standard aus `config.ts`, solange eine Zeile existiert. Gelesen über
 * `lib/admin/runtime-settings.ts` (Cache ≤5s), nie direkt. `EMERGENCY_STOP`
 * ist ein interner, nicht über `PATCH /api/admin/settings` änderbarer
 * Schlüssel (eigene Routen `POST /api/admin/emergency-stop[/release]`).
 */
export const runtimeSettings = pgTable("runtime_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => adminUsers.id, { onDelete: "set null" }),
});

/**
 * Änderungsprotokoll (Auftrag E7-01 §2): append-only - der Code enthält
 * bewusst keinen `.update(adminAudit` oder `.delete(adminAudit`-Aufruf
 * (geprüft in `test/admin-audit-append-only.test.ts`). `adminUserId`
 * `onDelete:"set null"`: ein gelöschtes Admin-Konto (z. B. das temporäre
 * Selbsttest-Konto, `?scenario=admin`) darf sein Änderungsprotokoll nicht mit
 * sich reißen - Auftrag E7-01 §6 verlangt ausdrücklich "Audit-Einträge bleiben
 * ... erhalten"; nur der Fremdschlüssel wird NULL, `action`/`reason`/`target`
 * bleiben unverändert lesbar. `actorRole` (Auftrag E7-01e §5) hält die
 * handelnde Rolle zusätzlich zum bestehenden `adminUserId` fest, damit ein
 * Eintrag auch nach einem gelöschten Konto (`adminUserId` dann NULL) noch als
 * "owner" oder "agent" erkennbar bleibt.
 */
export const adminAudit = pgTable("admin_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminUserId: uuid("admin_user_id").references(() => adminUsers.id, { onDelete: "set null" }),
  actorRole: text("actor_role").$type<AdminRole>(),
  action: text("action").notNull(),
  target: text("target"),
  oldValue: jsonb("old_value"),
  newValue: jsonb("new_value"),
  reason: text("reason"),
  ipHash: text("ip_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Begründete Ausnahme für ein zusätzliches Ticket an einem Kalendertag
 * (Auftrag E7-01 §4, Konzept §5 "Ein Admin kann Fehlklassifikationen
 * korrigieren"). `exceptionDate` ist der Europe/Budapest-Kalendertag
 * (`YYYY-MM-DD`, wie `budapestDayRange` in `lib/tickets.ts` ihn auflöst),
 * nicht UTC - eine Ausnahme gilt genau für den Tag, den ein Admin im
 * Dashboard sieht.
 */
export const ticketExceptions = pgTable(
  "ticket_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    emailNormalized: text("email_normalized").notNull(),
    exceptionDate: text("exception_date").notNull(),
    extraTickets: integer("extra_tickets").notNull().default(1),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => adminUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    emailDateIdx: uniqueIndex("ticket_exceptions_email_date_idx").on(table.emailNormalized, table.exceptionDate),
  }),
);

/**
 * Korrektur der Wegwerf-Domain-Klassifikation (Auftrag E7-01 §4): wirkt VOR
 * der Dateiliste (`data/disposable-domains.txt`) in `isDisposableEmail`.
 * `allow:true` nimmt eine Domain aus der Sperre heraus (Fehlklassifikation),
 * `allow:false` sperrt eine Domain zusätzlich, die nicht in der Datei steht.
 */
export const disposableOverrides = pgTable("disposable_overrides", {
  domain: text("domain").primaryKey(),
  allow: boolean("allow").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => adminUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
