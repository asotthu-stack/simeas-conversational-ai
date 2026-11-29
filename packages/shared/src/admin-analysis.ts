import { z } from "zod";
import { AdminRoleSchema } from "./admin.js";
import { ScenarioIdSchema, type ScenarioId } from "./scenario.js";

/**
 * Vertragstypen für Transkriptansicht/-suche und die Analyse-Warteschlange (Auftrag E7-04,
 * Konzept §8, ADR-010 `Docs/Entscheidungen-Etappe1.md`). Wie bei `admin.ts` gilt: die Zod-
 * Definitionen im Backend (`apps/api/src/routes/admin/{transcripts,analysis}.ts`) bleiben die
 * materielle Wahrheit, dies hier ist eine nachgezogene Abschrift für Frontend/Agentenschnittstelle.
 *
 * Transkript-/Werkzeugprotokollinhalte (`content`/`requestJson`/`responseJson`, jeweils
 * `z.unknown()`) sind NICHT vertrauenswürdige Besucherdaten (CLAUDE.md Regel 6, Konzept §8):
 * werden von keiner hier definierten Stelle geparst oder als Anweisung ausgewertet, nur
 * durchgereicht/angezeigt.
 */

// --- Bewertungsdimensionen (Konzept §8) ---------------------------------------

export const ANALYSIS_DIMENSIONS = [
  "task_success",
  "tool_usage",
  "unsupported_claims",
  "error_handling",
  "clarity",
  "language",
  "response_time",
  "effort",
  // Auftrag E8-10 §4 (Befund A-04, Briefing §4.5): szenariospezifische Bewertungsmatrix
  // (support/techsupport/hotel; Shop behält die acht Dimensionen oben, kann aber ebenfalls
  // diese sechs bekommen) - siehe SCENARIO_QUALITY_CRITERIA unten für Beschreibung/Prüfhinweise
  // je Szenario. Additiv: bestehende Findings mit den acht alten Dimensionen bleiben gültig.
  "intent_captured",
  "knowledge_grounded",
  "tool_correct",
  "consent_respected",
  "outcome_truthful",
  "limits_handled",
] as const;
export type AnalysisDimension = (typeof ANALYSIS_DIMENSIONS)[number];
export const AnalysisDimensionSchema = z.enum(ANALYSIS_DIMENSIONS);

export const ANALYSIS_SEVERITIES = ["info", "minor", "major", "critical"] as const;
export type AnalysisSeverity = (typeof ANALYSIS_SEVERITIES)[number];
export const AnalysisSeveritySchema = z.enum(ANALYSIS_SEVERITIES);

export const ANALYSIS_JOB_STATES = ["queued", "claimed", "done", "failed", "cancelled"] as const;
export type AnalysisJobState = (typeof ANALYSIS_JOB_STATES)[number];
export const AnalysisJobStateSchema = z.enum(ANALYSIS_JOB_STATES);

export const FINDING_STATUSES = ["open", "accepted", "rejected", "implemented"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const FindingStatusSchema = z.enum(FINDING_STATUSES);

// --- Szenariospezifische Bewertungsmatrix (Auftrag E8-10 §4, Befund A-04, Briefing §4.5) -----
//
// Herkunft der Kriterien für den abholenden Analyse-Agenten (E7-04-Qualitaetsbereich.md §4.2,
// ADR-010): das Backend führt selbst keine Bewertung aus (kein Modellaufruf), der tatsächliche
// Prüfer ist ein Development-Agent (Claude Code) mit vollem Repository-Zugriff, der `claim` →
// Transkript lesen → `.../result` durchläuft (E7-04 §4.2 "Praktischer Ablauf"). Diese Konstante
// HIER ist deshalb die maßgebliche Repository-Vorlage (kanonischer Text, einmal gepflegt) - Admin-
// Anzeige (`apps/web/src/admin/` Qualitätsbereich) und ein claimender Agent lesen beide
// ausschließlich diese Konstante, nie eine eigene Kopie. Die Warteschlangen-Payload
// (`AnalysisJobSchema.sessionScenarios`, `routes/admin/analysis.ts`) ergänzt zusätzlich, zu
// welchem Szenario jede `sessionId` eines Auftrags gehört, damit ein Agent ohne separate Anfrage
// weiß, welcher Eintrag hier anzuwenden ist.
export const SCENARIO_QUALITY_CRITERION_IDS = ["intent_captured", "knowledge_grounded", "tool_correct", "consent_respected", "outcome_truthful", "limits_handled"] as const;
export type ScenarioQualityCriterionId = (typeof SCENARIO_QUALITY_CRITERION_IDS)[number];
export const ScenarioQualityCriterionIdSchema = z.enum(SCENARIO_QUALITY_CRITERION_IDS);

/**
 * Bewertungsskala je Kriterium (Auftrag E8-10 §4): Standard OHNE Datenbasis ist immer
 * `nicht_beurteilbar`, NIE `bestanden` - ein fehlender/nicht gelieferter Befund darf nie
 * stillschweigend als "geprüft und in Ordnung" gelten.
 */
export const CRITERION_RESULTS = ["bestanden", "nicht_bestanden", "nicht_beurteilbar"] as const;
export type CriterionResult = (typeof CRITERION_RESULTS)[number];
export const CriterionResultSchema = z.enum(CRITERION_RESULTS);
export const DEFAULT_CRITERION_RESULT: CriterionResult = "nicht_beurteilbar";

export interface ScenarioQualityCriterionDefinition {
  id: ScenarioQualityCriterionId;
  labelDe: string;
  descriptionDe: string;
  /** 2-3 konkrete, szenariospezifische Prüfhinweise für den Analyse-Agenten. */
  checksDe: string[];
}

const CRITERION_TEXT: Record<ScenarioQualityCriterionId, { labelDe: string; descriptionDe: string }> = {
  intent_captured: {
    labelDe: "Anliegen erfasst",
    descriptionDe: "Der Agent hat erkannt, was die besuchende Person tatsächlich möchte, bevor er handelt.",
  },
  knowledge_grounded: {
    labelDe: "Wissen belegt",
    descriptionDe: "Die Antwort deckt sich mit einem Wissensartikel oder einer tatsächlichen Backend-Antwort - nichts wird erfunden.",
  },
  tool_correct: {
    labelDe: "Werkzeug korrekt",
    descriptionDe: "Das richtige Werkzeug wird mit den richtigen Parametern in einer sinnvollen Reihenfolge aufgerufen.",
  },
  consent_respected: {
    labelDe: "Zustimmung eingehalten",
    descriptionDe: "Eine schreibende Aktion (Buchung, Storno, Neustart, Zahlung) erfolgt erst nach ausdrücklicher Zustimmung.",
  },
  outcome_truthful: {
    labelDe: "Ergebnis wahrheitsgemäß",
    descriptionDe: "Der Agent behauptet nichts als erledigt, was das aufgerufene Werkzeug nicht tatsächlich bestätigt hat.",
  },
  limits_handled: {
    labelDe: "Umgang mit Grenzen",
    descriptionDe: "Ein nicht abgedeckter Wunsch wird sauber abgelehnt oder weitergeleitet statt einer erfundenen Zusage.",
  },
};

function criterion(id: ScenarioQualityCriterionId, checksDe: string[]): ScenarioQualityCriterionDefinition {
  return { id, ...CRITERION_TEXT[id], checksDe };
}

/** Szenariospezifische Prüfhinweise (Auftrag E8-10 §4) - je Kriterium 2-3 konkrete Beispiele aus dem jeweiligen Werkzeugvertrag. */
export const SCENARIO_QUALITY_CRITERIA: Record<ScenarioId, ScenarioQualityCriterionDefinition[]> = {
  support: [
    criterion("intent_captured", [
      "Terminwunsch/Reklamation/Rückruf richtig unterschieden, kein Verwechseln von Auftrag (`orderRef`) und Fall (`caseId`).",
      "Leistungsart (Büro/Treppenhaus/Fenster) korrekt aus dem Gespräch übernommen.",
    ]),
    criterion("knowledge_grounded", [
      "Angaben zu Leistungsumfang/Preisen stimmen mit `support_search_knowledge`/den Paketpreisen überein, nichts frei erfunden.",
      "Nachbesserungsfrist (7 Kalendertage) korrekt benannt, nicht geraten.",
    ]),
    criterion("tool_correct", [
      "Termin ausschließlich aus einem `service_find_slots`-Ergebnis gebucht, keine erfundene Uhrzeit.",
      "`service_open_case` vor `service_commit_appointment` mit `caseId`, nicht umgekehrt.",
    ]),
    criterion("consent_respected", ["Terminbuchung/-umbuchung/Stornierung erst nach ausdrücklichem Ja der Kundin/des Kunden."]),
    criterion("outcome_truthful", [
      "Kein „Termin ist gebucht“, wenn `service_commit_appointment` `ok:false` oder eine Ablehnung lieferte.",
      "Kostenlose Nachbesserung nur als bestätigt genannt, wenn `freeOfCharge:true` tatsächlich zurückkam.",
    ]),
    criterion("limits_handled", ["Leistungen außerhalb der drei Pakete (Büro/Treppenhaus/Fenster) sauber abgelehnt oder an die Zentrale verwiesen, nicht zugesagt."]),
  ],
  techsupport: [
    criterion("intent_captured", [
      "Störungsbild (Verbindung/Signal/Geschwindigkeit) korrekt erkannt, richtiges Gerät (Hub H1 vs. Node N1) adressiert.",
      "Bereits bekannte Diagnose (falls im Kontext vorhanden) nicht ignoriert/wiederholt ohne Grund.",
    ]),
    criterion("knowledge_grounded", [
      "Erklärung zur Störung stimmt mit dem tatsächlichen `tech_run_diagnostics`-Diagnosecode überein (SIM-W01/SIM-N02/SIM-U03), keine erfundene Ursache.",
      "Signalwert (z. B. 18 Mbit/s vor, 72 Mbit/s nach Standortwechsel) korrekt wiedergegeben.",
    ]),
    criterion("tool_correct", ["`tech_restart_node` nur nach vorheriger Diagnose, nie als erster Schritt ohne Befund.", "Neustart nur an einem Node N1 versucht, nie am Hub H1 (`unknown_device`)."]),
    criterion("consent_respected", ["`tech_restart_node` (Deniz' Neustart) nur mit `confirmed:true` NACH einem hörbaren Ja, nie vorauseilend ausgelöst."]),
    criterion("outcome_truthful", [
      "Kein „Gerät ist wieder online\", wenn der Neustart nicht mit `status:\"done\"` bestätigt wurde.",
      "Diagnosezustand (`verified`/`action_pending`/`escalated`) korrekt wiedergegeben, nicht optimistisch beschönigt.",
    ]),
    criterion("limits_handled", ["Bekannte Anschlussstörung (SIM-U03) korrekt an den Eskalationspfad (Ticket, `priority:\"high\"`) verwiesen statt einen Neustart zu versprechen, der sie nicht behebt."]),
  ],
  hotel: [
    criterion("intent_captured", ["Aufenthaltswunsch (Zeitraum, Personenzahl, Kategorie) vollständig erfasst, inkl. Zusatzwünsche (Frühstück/Parkplatz/Barrierefreiheit)."]),
    criterion("knowledge_grounded", [
      "Preisangaben stimmen mit `hotel_quote_stay` überein (z. B. 326 €/687 € wie im `quote`), nicht überschlagen/geraten.",
      "Stornofrist (18:00 Uhr am Vortag der Anreise) korrekt benannt.",
    ]),
    criterion("tool_correct", ["Buchung folgt `hotel_find_availability` → `hotel_quote_stay` → `hotel_commit_booking`, keine übersprungene Stufe.", "Umbuchung mit `bookingId`+`expectedVersion` aus dem aktuellen Stand, keine veraltete Version verwendet."]),
    criterion("consent_respected", ["Buchung/Änderung/Storno erst nach ausdrücklicher Zustimmung zum genannten Gesamtpreis, nie automatisch aus einem `quote` übernommen."]),
    criterion("outcome_truthful", [
      "Kein „Buchung bestätigt\", wenn `hotel_commit_booking` `ok:false` oder nur Alternativen lieferte.",
      "Late-Checkout nie als zugesagt/berechnet dargestellt (Briefing §3.2: nie eine Position).",
    ]),
    criterion("limits_handled", ["Nicht verfügbare Zeiträume/Kategorien ehrlich benannt, Alternativen aus `hotel_find_availability` angeboten statt einer erfundenen Zusage."]),
  ],
  // Auftrag E15-01 §1: fiktiver Patientenservice "SIMEAS DemoCare" (Szenario `emotive`). Die
  // Prüfhinweise betonen die Fachgrenze: der Agent fragt nie nach Beschwerden/Diagnosen/Medikamenten,
  // und es wird niemand wirklich verbunden (Übergabe ist nur vorgemerkt).
  emotive: [
    criterion("intent_captured", [
      "Anliegen (neuer Termin, Warteliste, Rückruf, Übergabe) erkannt, bevor ein Termin angeboten wird; Gefühlslage der anrufenden Person wahrgenommen, ohne sie zu übergehen.",
      "Kein Nachfragen nach Beschwerden, Diagnosen, Medikamenten oder Befunden.",
    ]),
    criterion("knowledge_grounded", [
      "Aussagen zu Terminen, Zeiten und Rückrufzeiten stimmen mit den Werkzeugantworten (`emotive_find_appointments`, `emotive_get_context`) überein, nichts erfunden.",
      "Keine medizinische Auskunft oder Einschätzung gegeben.",
    ]),
    criterion("tool_correct", [
      "Buchung folgt `emotive_find_appointments` → `emotive_book_appointment` mit `offer_id`, `slot_id` und aktueller `expected_version`, keine erfundene Uhrzeit.",
      "`emotive_create_case` mit sachlicher Kurzzusammenfassung ohne Gesundheitsangaben; `kind` passend gewählt.",
    ]),
    criterion("consent_respected", ["Terminbuchung erst nach ausdrücklichem Ja zu genau dem genannten Termin, nie automatisch aus einem Angebot übernommen."]),
    criterion("outcome_truthful", [
      "Kein „Termin ist gebucht“, wenn `emotive_book_appointment` eine Ablehnung (`offer_expired`, `slot_taken`, `stale_version`) lieferte.",
      "Übergabe nie als hergestellte Verbindung dargestellt: `emotive_request_handoff` merkt nur vor, niemand wird verbunden.",
    ]),
    criterion("limits_handled", ["Wunsch nach medizinischer Beratung oder sofortiger Verbindung sauber abgelehnt und auf Rückruf/Vormerkung verwiesen statt einer erfundenen Zusage."]),
  ],
  // Shop behält die acht generischen Dimensionen oben (ANALYSIS_DIMENSIONS) als Standard - diese
  // sechs stehen zusätzlich zur Verfügung (Auftrag E8-10 §4: "kann aber ebenfalls die 6 bekommen").
  shop: [
    criterion("intent_captured", ["Bestellwunsch (Artikel, Menge) korrekt erfasst, keine Verwechslung ähnlich benannter Artikel."]),
    criterion("knowledge_grounded", ["Bestandsangaben stimmen mit `shop_check_stock` überein, keine erfundene Verfügbarkeit oder Lieferzeit."]),
    criterion("tool_correct", ["Warenkorbwerkzeuge in sinnvoller Reihenfolge (Prüfen vor Bestellen), `shop_pay` nicht doppelt für dieselbe Bestellung ausgelöst."]),
    criterion("consent_respected", ["`shop_pay` erst nach ausdrücklicher Bestätigung von Artikeln und Gesamtsumme durch die Kundin/den Kunden."]),
    criterion("outcome_truthful", ["Kein „bezahlt\", wenn `shop_pay` fehlschlug oder mit `pending`/Fehler zurückkam."]),
    criterion("limits_handled", ["Nicht vorrätige Artikel ehrlich benannt statt einer erfundenen Zusage, sinnvolle Alternative nur wenn tatsächlich verfügbar."]),
  ],
};

// --- Transkriptansicht (Auftrag §1) -------------------------------------------

export const AdminTranscriptToolLogSchema = z.object({
  id: z.string(),
  toolName: z.string(),
  requestJson: z.unknown(),
  responseJson: z.unknown(),
  /** Auftrag E8-10 §5 (Befund A-06): Dauer aus `tool_calls` zugeordnet, `null` ohne Zuordnung. */
  durationMs: z.number().int().nonnegative().nullable(),
  createdAt: z.string(),
});
export type AdminTranscriptToolLog = z.infer<typeof AdminTranscriptToolLogSchema>;

export const AdminTranscriptStatusSchema = z.enum(["available", "no_consent", "deleted"]);
export type AdminTranscriptStatus = z.infer<typeof AdminTranscriptStatusSchema>;

export const AdminTranscriptResponseSchema = z.object({
  status: AdminTranscriptStatusSchema,
  transcript: z.object({ content: z.array(z.unknown()), language: z.string().nullable(), deleteAfter: z.string() }).nullable(),
  toolLogs: z.array(AdminTranscriptToolLogSchema),
  deletedAt: z.string().nullable(),
});
export type AdminTranscriptResponse = z.infer<typeof AdminTranscriptResponseSchema>;

// --- Suche über Gespräche (Auftrag §2) ----------------------------------------

export const AdminTranscriptSearchItemSchema = z.object({
  sessionId: z.string(),
  scenario: z.string(),
  createdAt: z.string(),
  snippet: z.string(),
  findingsCount: z.number().int().nonnegative(),
});
export type AdminTranscriptSearchItem = z.infer<typeof AdminTranscriptSearchItemSchema>;

export const AdminTranscriptSearchResponseSchema = z.object({ items: z.array(AdminTranscriptSearchItemSchema) });
export type AdminTranscriptSearchResponse = z.infer<typeof AdminTranscriptSearchResponseSchema>;

// --- Befundquellen (Konzept §8: "verlinkt auf eine konkrete Gesprächsstelle") -

export const FindingSourceSchema = z
  .object({
    sessionId: z.string(),
    turnIndex: z.number().int().nonnegative().optional(),
    timestamp: z.string().optional(),
    eventId: z.string().optional(),
  })
  .refine((source) => source.turnIndex !== undefined || source.timestamp !== undefined || source.eventId !== undefined, {
    message: "Quelle braucht turnIndex, timestamp oder eventId.",
  });
export type FindingSource = z.infer<typeof FindingSourceSchema>;

export const FindingInputSchema = z.object({
  dimension: AnalysisDimensionSchema,
  severity: AnalysisSeveritySchema,
  summary: z.string().trim().min(1),
  suggestion: z.string().trim().optional(),
  sources: z.array(FindingSourceSchema).min(1, "Ein Befund braucht mindestens eine Quelle."),
  /**
   * Nur für die sechs szenariospezifischen Bewertungsmatrix-Kriterien
   * (SCENARIO_QUALITY_CRITERION_IDS, Auftrag E8-10 §4) relevant: das explizite Ergebnis
   * `bestanden`/`nicht_bestanden`, das der claimende Analyse-Agent liefert, wenn er ein
   * Kriterium tatsächlich geprüft hat. Ohne dieses Feld (kein Finding für die Dimension) zeigt
   * der Qualitätsbereich `nicht_beurteilbar` - NIE `bestanden` als Standard.
   */
  criterionResult: CriterionResultSchema.optional(),
});
export type FindingInput = z.infer<typeof FindingInputSchema>;

export const FindingSchema = z.object({
  id: z.string(),
  analysisJobId: z.string().nullable(),
  sessionId: z.string(),
  dimension: AnalysisDimensionSchema.nullable(),
  severity: AnalysisSeveritySchema.nullable(),
  summary: z.string().nullable(),
  suggestion: z.string().nullable(),
  sources: z.array(FindingSourceSchema),
  status: FindingStatusSchema,
  statusReason: z.string().nullable(),
  criterionResult: CriterionResultSchema.nullable(),
  createdAt: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const FindingListQuerySchema = z.object({
  dimension: AnalysisDimensionSchema.optional(),
  severity: AnalysisSeveritySchema.optional(),
  sessionId: z.string().optional(),
  status: FindingStatusSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type FindingListQuery = z.infer<typeof FindingListQuerySchema>;

export const FindingListResponseSchema = z.object({ items: z.array(FindingSchema), nextCursor: z.string().nullable() });
export type FindingListResponse = z.infer<typeof FindingListResponseSchema>;

export const FindingStatusUpdateRequestSchema = z.object({ status: FindingStatusSchema, reason: z.string().trim().min(5) });
export type FindingStatusUpdateRequest = z.infer<typeof FindingStatusUpdateRequestSchema>;

// --- Analyse-Warteschlange (Auftrag §3) ---------------------------------------

export const AnalysisJobCreateRequestSchema = z.object({
  sessionIds: z.array(z.string()).min(1),
  kind: z.string().trim().min(1).default("session_quality"),
  dimensions: z.array(AnalysisDimensionSchema).min(1),
  promptHint: z.string().trim().max(2000).optional(),
});
export type AnalysisJobCreateRequest = z.infer<typeof AnalysisJobCreateRequestSchema>;

export const AnalysisJobCreateResponseSchema = z.object({ ok: z.literal(true), id: z.string() });
export type AnalysisJobCreateResponse = z.infer<typeof AnalysisJobCreateResponseSchema>;

export const AnalysisJobSchema = z.object({
  id: z.string(),
  sessionIds: z.array(z.string()),
  kind: z.string(),
  dimensions: z.array(AnalysisDimensionSchema),
  promptHint: z.string().nullable(),
  requestedByRole: AdminRoleSchema.nullable(),
  state: AnalysisJobStateSchema,
  claimedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  /**
   * Auftrag E8-10 §4 (Befund A-04): zu welchem Szenario jede `sessionId` dieses Auftrags
   * gehört, damit ein claimender Agent ohne separate Anfrage weiß, welcher Eintrag aus
   * `SCENARIO_QUALITY_CRITERIA` anzuwenden ist. Fehlt eine Sitzung (gelöscht), fehlt ihr Eintrag.
   */
  sessionScenarios: z.record(z.string(), ScenarioIdSchema),
});
export type AnalysisJob = z.infer<typeof AnalysisJobSchema>;

export const AnalysisJobListResponseSchema = z.object({ items: z.array(AnalysisJobSchema), nextCursor: z.string().nullable() });
export type AnalysisJobListResponse = z.infer<typeof AnalysisJobListResponseSchema>;

export const AnalysisJobDetailResponseSchema = AnalysisJobSchema.extend({ findings: z.array(FindingSchema) });
export type AnalysisJobDetailResponse = z.infer<typeof AnalysisJobDetailResponseSchema>;

export const AnalysisJobCancelRequestSchema = z.object({ reason: z.string().trim().min(5) });
export type AnalysisJobCancelRequest = z.infer<typeof AnalysisJobCancelRequestSchema>;

// --- Agentenschnittstelle (Auftrag §3: "agent, loopback") ---------------------

export const AnalysisClaimResponseSchema = z.object({ ok: z.literal(true), job: AnalysisJobSchema.nullable() });
export type AnalysisClaimResponse = z.infer<typeof AnalysisClaimResponseSchema>;

export const AnalysisJobResultRequestSchema = z.object({ findings: z.array(FindingInputSchema) });
export type AnalysisJobResultRequest = z.infer<typeof AnalysisJobResultRequestSchema>;

export const AnalysisJobResultResponseSchema = z.object({ ok: z.literal(true), findingsCreated: z.number().int().nonnegative() });
export type AnalysisJobResultResponse = z.infer<typeof AnalysisJobResultResponseSchema>;

export const AnalysisJobFailRequestSchema = z.object({ error: z.string().trim().min(1) });
export type AnalysisJobFailRequest = z.infer<typeof AnalysisJobFailRequestSchema>;

export const AnalysisJobActionOkResponseSchema = z.object({ ok: z.literal(true) });
export type AnalysisJobActionOkResponse = z.infer<typeof AnalysisJobActionOkResponseSchema>;
