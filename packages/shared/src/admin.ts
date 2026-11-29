import { z } from "zod";
import { ADMIN_SETTING_KEYS } from "./admin-constants.js";
import { ReleasedWebLanguageSchema } from "./language.js";
import { ScenarioIdSchema } from "./scenario.js";
import { ScenarioModeStatusSchema } from "./session.js";
import { TicketKindSchema, TicketStateSchema } from "./ticket.js";

/**
 * Vertragstypen für `/api/admin/*` (Auftrag E7-01/E7-01e, Schnittstellenvertrag
 * `Docs/Etappen/E7-01-Admin-Backend.md` Abschnitt 3, Rollen `Docs/Etappen/E7-01e-Admin-Zugaenge.md`).
 * Dient E7-02 (Admin-Oberfläche) als einzige Quelle für die Formen der Admin-API-Antworten;
 * die eigentlichen Zod-Definitionen/Grenzen im Backend (`apps/api/src/lib/admin/runtime-settings.ts`,
 * `apps/api/src/routes/admin/*.ts`) bleiben die materielle Wahrheit - bei Abweichung gewinnt das
 * Backend, dies hier ist eine nachgezogene Abschrift und muss bei Vertragsänderungen mitgepflegt werden.
 *
 * Reine Laufzeitkonstanten (Cookie-/Header-Namen, Settings-Grenzen) stehen bewusst NICHT hier,
 * sondern in `./admin-constants.js` (kein Zod-Import) - siehe Kommentar dort (Bundle-Befund E7-02).
 */

export const AdminRoleSchema = z.enum(["owner", "agent"]);
export type AdminRole = z.infer<typeof AdminRoleSchema>;

export { ADMIN_CSRF_COOKIE, ADMIN_CSRF_HEADER, ADMIN_SESSION_COOKIE } from "./admin-constants.js";

// --- Anmeldung (Vertrag §3.1) ----------------------------------------------

export const AdminLoginRequestSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});
export type AdminLoginRequest = z.infer<typeof AdminLoginRequestSchema>;

export const AdminLoginResponseSchema = z.object({
  ok: z.literal(true),
  pendingToken: z.string(),
  expiresAt: z.string(),
});
export type AdminLoginResponse = z.infer<typeof AdminLoginResponseSchema>;

export const AdminTotpRequestSchema = z
  .object({
    pendingToken: z.string().min(1),
    code: z.string().min(1).optional(),
    recoveryCode: z.string().min(1).optional(),
  })
  .refine((data) => Boolean(data.code) !== Boolean(data.recoveryCode), {
    message: "Entweder code oder recoveryCode angeben, nicht beides.",
  });
export type AdminTotpRequest = z.infer<typeof AdminTotpRequestSchema>;

export const AdminTotpResponseSchema = z.object({
  ok: z.literal(true),
  username: z.string(),
});
export type AdminTotpResponse = z.infer<typeof AdminTotpResponseSchema>;

export const AdminLogoutResponseSchema = z.object({ ok: z.literal(true) });
export type AdminLogoutResponse = z.infer<typeof AdminLogoutResponseSchema>;

export const AdminMeResponseSchema = z.object({
  username: z.string().optional(),
  role: AdminRoleSchema.optional(),
});
export type AdminMeResponse = z.infer<typeof AdminMeResponseSchema>;

// --- Laufzeitkonfiguration (Vertrag §3.2) ----------------------------------

export { ADMIN_MAINTENANCE_MESSAGE_MAX_LENGTH, ADMIN_NUMERIC_SETTING_BOUNDS, ADMIN_SETTING_KEYS } from "./admin-constants.js";
export type { AdminSettingKey } from "./admin-constants.js";

export const AdminSettingKeySchema = z.enum(ADMIN_SETTING_KEYS);

export const ScenarioEnabledMapSchema = z.record(ScenarioIdSchema, z.boolean());
export type ScenarioEnabledMap = z.infer<typeof ScenarioEnabledMapSchema>;
/** Eingabe-/Speicherform (Auftrag E15-01): ältere Werte kennen das später hinzugekommene Szenario nicht - fehlende Schlüssel füllt die Vorgabe (`runtime-settings.ts`). */
export const ScenarioEnabledPatchSchema = z.partialRecord(ScenarioIdSchema, z.boolean());

export const AdminSettingEntrySchema = z.object({
  key: AdminSettingKeySchema,
  value: z.unknown(),
  default: z.unknown(),
  source: z.enum(["db", "env"]),
  bounds: z.string(),
});
export type AdminSettingEntry = z.infer<typeof AdminSettingEntrySchema>;

export const AdminSettingsListResponseSchema = z.object({
  settings: z.array(AdminSettingEntrySchema),
});
export type AdminSettingsListResponse = z.infer<typeof AdminSettingsListResponseSchema>;

/** `reason` min. 5 Zeichen (Vertrag §3.2, überall gleich - siehe `AdminReasonSchema` unten). */
export const AdminSettingsPatchRequestSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
  reason: z.string().trim().min(5),
});
export type AdminSettingsPatchRequest = z.infer<typeof AdminSettingsPatchRequestSchema>;

export const AdminSettingsPatchResponseSchema = z.object({
  ok: z.literal(true),
  key: z.string(),
  oldValue: z.unknown(),
  newValue: z.unknown(),
});
export type AdminSettingsPatchResponse = z.infer<typeof AdminSettingsPatchResponseSchema>;

/** Gemeinsame Begründungspflicht (min. 5 Zeichen) für Betriebs-/Ticketaktionen (Vertrag §3.2/§3.3/§3.4). */
export const AdminReasonSchema = z.object({ reason: z.string().trim().min(5) });
export type AdminReasonRequest = z.infer<typeof AdminReasonSchema>;

// --- Änderungsprotokoll (Vertrag §3.2) --------------------------------------

export const AdminAuditEntrySchema = z.object({
  id: z.string(),
  adminUserId: z.string().nullable(),
  actorRole: AdminRoleSchema.nullable(),
  action: z.string(),
  target: z.string().nullable(),
  oldValue: z.unknown(),
  newValue: z.unknown(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminAuditEntry = z.infer<typeof AdminAuditEntrySchema>;

export const AdminAuditListResponseSchema = z.object({
  entries: z.array(AdminAuditEntrySchema),
  nextCursor: z.string().nullable(),
});
export type AdminAuditListResponse = z.infer<typeof AdminAuditListResponseSchema>;

// --- Wartung/Notstopp/Übersicht (Vertrag §3.3/§3.4) -------------------------

export const AdminDemoStateSchema = z.enum(["normal", "maintenance", "emergency_stop"]);
export type AdminDemoState = z.infer<typeof AdminDemoStateSchema>;

export const AdminEmergencyStopResponseSchema = z.object({
  ok: z.literal(true),
  terminatedSessions: z.number().int().nonnegative(),
  alreadyActive: z.boolean(),
});
export type AdminEmergencyStopResponse = z.infer<typeof AdminEmergencyStopResponseSchema>;

export const AdminEmergencyReleaseResponseSchema = z.object({
  ok: z.literal(true),
  wasActive: z.boolean(),
});
export type AdminEmergencyReleaseResponse = z.infer<typeof AdminEmergencyReleaseResponseSchema>;

export const AdminOverviewResponseSchema = z.object({
  demoState: AdminDemoStateSchema,
  emergency: z.object({ reason: z.string(), since: z.string() }).nullable(),
  scenariosEnabled: ScenarioEnabledMapSchema,
  /** Auftrag E8-01 §7: je Szenario zusätzlich, ob ein Agent konfiguriert ist (nur Anzeige). */
  scenarios: z.record(ScenarioIdSchema, ScenarioModeStatusSchema),
  activeSessions: z.number().int().nonnegative(),
  /** Auftrag E8-10b §2: Teilmenge von `activeSessions`, deren Ticket `kind:"test"` trägt (eigene Hotline-Tests des Betreibers). */
  activeSessionsTest: z.number().int().nonnegative(),
  ticketsToday: z.object({
    requested: z.number().int().nonnegative(),
    issued: z.number().int().nonnegative(),
    redeemed: z.number().int().nonnegative(),
    mailFailed: z.number().int().nonnegative(),
    dayRange: z.object({ start: z.string(), end: z.string() }),
  }),
  minutes: z.object({
    today: z.number().nonnegative(),
    month: z.number().nonnegative(),
    limitPerDay: z.number().nonnegative(),
    limitPerMonth: z.number().nonnegative(),
  }),
  errorsLast24h: z.object({
    toolCallsFailed: z.number().int().nonnegative(),
    mailFailed: z.number().int().nonnegative(),
    /** Auftrag E9-04c §A3: wie oft die globale Bremse des Code-only-Wegs protokolliert wurde (höchstens einmal je Stunde). */
    codeOnlyGlobalThrottled: z.number().int().nonnegative(),
    /** Auftrag E14-01 §3: von POST /api/internal/events mit 400 abgewiesene Ereignismeldungen. */
    eventsRejected: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    source: z.string(),
  }),
  costEstimate: z.object({
    note: z.string(),
    creditsToday: z.number().nonnegative(),
    creditsMonth: z.number().nonnegative(),
    eurPer1000Credits: z.number().nullable(),
    eurEstimateToday: z.number().nullable(),
    eurEstimateMonth: z.number().nullable(),
  }),
  /** Auftrag E12-01 §4: Admin-Karte "ElevenLabs-Guthaben". */
  credits: z.object({
    status: z.enum(["ok", "warn", "blocked", "unknown"]),
    usedCredits: z.number().nullable(),
    totalCredits: z.number().nullable(),
    remainingCredits: z.number().nullable(),
    percentRemaining: z.number().nullable(),
    tier: z.string().nullable(),
    nextResetAt: z.string().nullable(),
    fetchedAt: z.string(),
    warnPercent: z.number(),
    blockRemaining: z.number(),
  }),
  /** Auftrag E16-02 §5: letzter ElevenLabs-Aufräumlauf (null = noch nie gelaufen). */
  elevenlabsRetention: z
    .object({
      at: z.string(),
      scope: z.enum(["account", "simeas"]),
      found: z.number().int().nonnegative(),
      deleted: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      state: z.enum(["ok", "partial", "failed", "unknown"]),
      cause: z.string().nullable(),
      moreRemaining: z.boolean(),
      dryRun: z.boolean(),
    })
    .nullable(),
  /** Auftrag E16-02 §5: letzter Konfigurationswächter-Lauf (null = noch nie gelaufen). */
  elevenlabsAgentConfig: z
    .object({
      at: z.string(),
      checkedAgents: z.number().int().nonnegative(),
      state: z.enum(["ok", "deviations", "unknown"]),
      cause: z.string().nullable(),
      deviations: z.array(z.object({ agent: z.string(), field: z.string(), expected: z.string(), actual: z.string() })),
    })
    .nullable(),
});
export type AdminOverviewResponse = z.infer<typeof AdminOverviewResponseSchema>;

// --- Sitzungen (Vertrag §3.4) ------------------------------------------------

export const AdminSessionListItemSchema = z.object({
  id: z.string(),
  env: z.string(),
  scenario: z.string(),
  mode: z.string(),
  state: z.string(),
  budgetSeconds: z.number().int().nonnegative(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  elevenlabsDurationSecs: z.number().nullable(),
  elevenlabsCostCredits: z.number().nullable(),
  ticketEmailMasked: z.string().nullable(),
  /** Auftrag E8-10b §2: `null` ohne Ticket (Testcode-Sitzung), sonst `tickets.kind` des zugehörigen Tickets. */
  ticketKind: TicketKindSchema.nullable(),
  endReason: z.string(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminSessionListItem = z.infer<typeof AdminSessionListItemSchema>;

export const AdminSessionsListResponseSchema = z.object({
  items: z.array(AdminSessionListItemSchema),
  nextCursor: z.string().nullable(),
});
export type AdminSessionsListResponse = z.infer<typeof AdminSessionsListResponseSchema>;

export const AdminSessionEventSchema = z.object({
  sequence: z.number().int(),
  stepId: z.string(),
  status: z.string(),
  display: z.unknown(),
  timestamp: z.string(),
  receivedAt: z.string(),
});
export type AdminSessionEvent = z.infer<typeof AdminSessionEventSchema>;

/** Auftrag E8-14 §1: eine Zeile der Verbindungsaufbau-Zeitleiste im Sitzungsdetail. */
export const AdminSessionClientEventSchema = z.object({
  type: z.string(),
  clientTimestamp: z.string(),
  msSinceTokenReceived: z.number().int(),
  detail: z.string().nullable(),
  receivedAt: z.string(),
});
export type AdminSessionClientEvent = z.infer<typeof AdminSessionClientEventSchema>;

/** Auftrag E8-14 §3: der zu dieser Sitzung gehörende ElevenLabs-Gesprächsbericht, `null` ohne Webhook-Treffer. */
export const AdminSessionCallReportSchema = z.object({
  conversationId: z.string(),
  callDurationSecs: z.number().int().nonnegative(),
  costCredits: z.number().nullable(),
  /** `false`: "ohne Agentenausgabe - nicht berechnet" (leeres Transkript/keine Agentennachricht). */
  billed: z.boolean(),
  terminationReason: z.string().nullable(),
});
export type AdminSessionCallReport = z.infer<typeof AdminSessionCallReportSchema>;

export const AdminSessionDetailResponseSchema = z.object({
  id: z.string(),
  env: z.string(),
  scenario: z.string(),
  mode: z.string(),
  state: z.string(),
  budgetSeconds: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  reservedUntil: z.string().nullable(),
  elevenlabsDurationSecs: z.number().nullable(),
  elevenlabsCostCredits: z.number().nullable(),
  ticketEmailMasked: z.string().nullable(),
  /** Auftrag E8-10b §2: wie `AdminSessionListItemSchema.ticketKind`. */
  ticketKind: TicketKindSchema.nullable(),
  /** Auftrag E8-10 §3 (Befund A-03): `sessions.selected_role_id` unverändert, `null` für Shop/ohne Rollenwahl. */
  selectedRoleId: z.string().nullable(),
  /** Anzeigename aus der Rollendefinition, z. B. "Anna Seidel (HT-G301)"; `null` wie `selectedRoleId`. */
  roleLabel: z.string().nullable(),
  events: z.array(AdminSessionEventSchema),
  /** Auftrag E8-14 §1: Rohdaten für die "Verbindungsaufbau"-Zeitleiste, chronologisch. */
  clientEvents: z.array(AdminSessionClientEventSchema),
  /** Auftrag E8-14 §3: `null`, solange (noch) kein Post-Call-Webhook für diese Sitzung eingetroffen ist. */
  callReport: AdminSessionCallReportSchema.nullable(),
});
export type AdminSessionDetailResponse = z.infer<typeof AdminSessionDetailResponseSchema>;

// --- Tickets (Vertrag §3.4) --------------------------------------------------

export const AdminTicketListItemSchema = z.object({
  id: z.string(),
  email: z.string(),
  issuedAt: z.string(),
  expiresAt: z.string(),
  budgetSeconds: z.number().int().nonnegative(),
  consumedSeconds: z.number().int().nonnegative(),
  state: TicketStateSchema,
  mailState: z.string(),
  mailError: z.string().nullable(),
  resendCount: z.number().int().nonnegative(),
  attemptsFailed: z.number().int().nonnegative(),
  blockedReason: z.string().nullable(),
  adminExtended: z.boolean(),
  /** Auftrag E8-10b §2: `test` für ein ohne E-Mail-Versand ausgestelltes Ticket, sonst `email`. */
  kind: TicketKindSchema,
  /** Auftrag E9-04 §A1: Bezeichnung eines Bewerbercodes, sonst `null` (`email`/`test`-Tickets tragen sie in `email`). */
  label: z.string().nullable(),
});
export type AdminTicketListItem = z.infer<typeof AdminTicketListItemSchema>;

export const AdminTicketsListResponseSchema = z.object({
  items: z.array(AdminTicketListItemSchema),
  nextCursor: z.string().nullable(),
});
export type AdminTicketsListResponse = z.infer<typeof AdminTicketsListResponseSchema>;

/** `GET /api/admin/tickets/:id` - dieselbe Form, maskiert (Agent) oder voll (Inhaber, Vertrag §3.4). */
export const AdminTicketDetailResponseSchema = AdminTicketListItemSchema;
export type AdminTicketDetailResponse = AdminTicketListItem;

export const AdminTicketActionResponseSchema = z.object({ ok: z.literal(true) });
export type AdminTicketActionResponse = z.infer<typeof AdminTicketActionResponseSchema>;

export const AdminTicketExtendResponseSchema = z.object({
  ok: z.literal(true),
  expiresAt: z.string(),
});
export type AdminTicketExtendResponse = z.infer<typeof AdminTicketExtendResponseSchema>;

/**
 * `POST /api/admin/tickets/test` (Auftrag E8-10b §2): ausschließlich Rolle `owner` - der
 * Betreiber stellt sich selbst ein Ticket ohne E-Mail-Versand aus, um alle vier Hotlines
 * ausgiebig zu testen, ohne die öffentlichen Tageskontingente zu berühren.
 */
export const AdminTestTicketRequestSchema = z.object({
  label: z.string().trim().min(1).max(60),
  budgetMinutes: z.number().int().min(15).max(240),
  validDays: z.number().int().min(1).max(7),
  reason: z.string().trim().min(5),
});
export type AdminTestTicketRequest = z.infer<typeof AdminTestTicketRequestSchema>;

/** Der Klartextcode erscheint hier einmalig - danach ist nur noch der Hash gespeichert (wie beim regulären Ticketweg). */
export const AdminTestTicketResponseSchema = z.object({
  ticketId: z.string(),
  code: z.string(),
  expiresAt: z.string(),
  budgetSeconds: z.number().int().positive(),
});
export type AdminTestTicketResponse = z.infer<typeof AdminTestTicketResponseSchema>;

/**
 * `POST /api/admin/tickets/application` (Auftrag E9-04 §A2): ausschließlich Rolle `owner` -
 * persönlicher Zugangscode für eine Bewerbung, kein E-Mail-Versand.
 */
export const AdminApplicationTicketRequestSchema = z.object({
  label: z.string().trim().min(1).max(80),
  validDays: z.number().int().min(1).max(60).default(14),
  budgetMinutes: z.number().int().min(5).max(60).default(30),
  reason: z.string().trim().min(5),
  /** Auftrag E10-02a: Sprache des Links (`.../demo#code=…` bzw. `.../en/demo#code=…`), Standard Deutsch. */
  language: ReleasedWebLanguageSchema.default("de"),
});
export type AdminApplicationTicketRequest = z.infer<typeof AdminApplicationTicketRequestSchema>;

/** Der Klartextcode UND der fertige Link erscheinen hier einmalig - danach ist nur noch der Hash gespeichert. */
export const AdminApplicationTicketResponseSchema = z.object({
  ticketId: z.string(),
  code: z.string(),
  link: z.string(),
  expiresAt: z.string(),
  budgetSeconds: z.number().int().positive(),
});
export type AdminApplicationTicketResponse = z.infer<typeof AdminApplicationTicketResponseSchema>;

/** `GET /api/admin/tickets/application` (Auftrag E9-04 §A5): angereicherte Liste für die Admin-Karte "Bewerbercodes". */
export const AdminApplicationTicketListItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  issuedAt: z.string(),
  expiresAt: z.string(),
  state: TicketStateSchema,
  firstRedeemedAt: z.string().nullable(),
  consumedSeconds: z.number().int().nonnegative(),
  budgetSeconds: z.number().int().nonnegative(),
  scenariosUsed: z.array(z.string()),
  conversationCount: z.number().int().nonnegative(),
  /** Auftrag E10-02a: Sprache des ausgestellten Links. */
  language: ReleasedWebLanguageSchema,
});
export type AdminApplicationTicketListItem = z.infer<typeof AdminApplicationTicketListItemSchema>;

export const AdminApplicationTicketsListResponseSchema = z.object({
  items: z.array(AdminApplicationTicketListItemSchema),
});
export type AdminApplicationTicketsListResponse = z.infer<typeof AdminApplicationTicketsListResponseSchema>;

export const AdminTicketExceptionRequestSchema = z.object({
  email: z.string().trim().min(3).max(254),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date muss YYYY-MM-DD sein."),
  extraTickets: z.literal(1).default(1),
  reason: z.string().trim().min(5),
});
export type AdminTicketExceptionRequest = z.infer<typeof AdminTicketExceptionRequestSchema>;

export const AdminDisposableOverrideRequestSchema = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "domain muss eine gültige Domain sein."),
  allow: z.boolean(),
  reason: z.string().trim().min(5),
});
export type AdminDisposableOverrideRequest = z.infer<typeof AdminDisposableOverrideRequestSchema>;

/** `201 {ok:true}` für `ticket-exceptions` und `disposable-overrides` (Vertrag §3.4). */
export const AdminCreateOkResponseSchema = z.object({ ok: z.literal(true) });
export type AdminCreateOkResponse = z.infer<typeof AdminCreateOkResponseSchema>;
