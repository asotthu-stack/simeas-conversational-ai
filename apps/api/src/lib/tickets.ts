import { randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONSENT_TEXT_VERSION, TICKET_TERMS_VERSION, type ConsentTextVersion, type ReleasedWebLanguage, type TicketTermsVersion } from "@simeas/shared";
import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db, DbOrTx } from "../db/client.js";
import { disposableOverrides, runtimeSettings, sessions, ticketEvents, ticketRedeemFailures, tickets, ticketExceptions } from "../db/schema.js";
import { insertAudit } from "./admin/audit.js";
import { getSetting } from "./admin/runtime-settings.js";
import { computeT0, formatCivilDate } from "./demo-dates.js";
import { getElevenLabsCreditsStatus } from "./elevenlabs-credits.js";
import { purgeSessionData } from "./retention.js";
import { hashToken, safeEqual } from "./session-token.js";

export type TicketRow = typeof tickets.$inferSelect;

/**
 * E-Mail-Normalisierung (Auftrag E6-01 §1, Konzept §5: "vorsichtig"): trim,
 * lowercase. Punkte/"+tag"-Zusätze werden NUR bei den beiden bekannten
 * Google-Domains ignoriert (dort technisch garantiert bedeutungslos); bei
 * jedem anderen Anbieter bleibt die Adresse unverändert, weil "localpart+tag"
 * oder "local.part" dort tatsächlich unterschiedliche Postfächer sein können.
 */
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

export function normalizeEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at === -1) {
    return trimmed;
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!GMAIL_DOMAINS.has(domain)) {
    return `${local}@${domain}`;
  }
  const withoutTag = local.split("+")[0];
  const withoutDots = withoutTag.replace(/\./g, "");
  return `${withoutDots}@${domain}`;
}

/** Bewusst kein volles RFC 5322 - ausreichend, um Tippfehler/Unsinn als 400 abzuweisen (Auftrag E6-01 §2). */
const EMAIL_SYNTAX_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailSyntax(raw: string): boolean {
  return EMAIL_SYNTAX_RE.test(raw.trim());
}

// Kein 0/O/1/I (Auftrag E6-01 §2: Verwechslungsgefahr beim Abtippen aus der Mail).
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

/** 256 ist durch 32 (Alphabetlänge) teilbar - kein Modulo-Bias. */
export function generateTicketCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

/** SHA-256 des Codes samt Server-Pepper (Auftrag E6-01 §1) - der Klartextcode wird nie gespeichert. */
export function hashTicketCode(code: string, pepper: string): string {
  return createHash("sha256").update(`${code}:${pepper}`, "utf8").digest("hex");
}

/** Hash der Besucher-IP (kein Klartext, Auftrag E6-01 §2); dieselbe Hashfunktion wie für Token, kein Pepper nötig (keine niedrige Entropie zu schützen). */
export const hashIp = hashToken;

/** Maskiert eine Adresse für Logs (Auftrag E6-01 §3: "email maskieren zu a***@domain"). */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) {
    return "***";
  }
  return `${email[0]}***@${email.slice(at + 1)}`;
}

let cachedDisposableDomains: ReadonlySet<string> | undefined;

/**
 * Wegwerf-Domainliste (Auftrag E6-01 §2). Quelle:
 * https://github.com/disposable-email-domains/disposable-email-domains
 * (Stand 21.09.2026, Lizenz CC0 - gemeinfrei, uneingeschränkte Nutzung),
 * ca. 8900 Domains statt der geforderten Mindestmenge von 200: eine
 * größere, gepflegte Liste schützt strenger und kostet zur Laufzeit nur
 * einen Set-Lookup. Datei liegt unter apps/api/data/disposable-domains.txt,
 * ein Eintrag je Zeile, keine Kommentare (siehe Bericht für Details/Lizenztext).
 */
export function loadDisposableDomains(): ReadonlySet<string> {
  if (!cachedDisposableDomains) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const filePath = path.join(here, "..", "..", "data", "disposable-domains.txt");
    const lines = readFileSync(filePath, "utf8").split("\n");
    cachedDisposableDomains = new Set(lines.map((line) => line.trim().toLowerCase()).filter((line) => line.length > 0));
  }
  return cachedDisposableDomains;
}

export function isDisposableEmail(normalizedEmail: string, domains: ReadonlySet<string> = loadDisposableDomains()): boolean {
  const at = normalizedEmail.lastIndexOf("@");
  if (at === -1) {
    return false;
  }
  return domains.has(normalizedEmail.slice(at + 1));
}

/**
 * Wie `isDisposableEmail`, aber prüft zuerst eine Admin-Korrektur (Auftrag
 * E7-01 §4: "wirkt vor der Dateiliste"). `allow:true` nimmt eine Domain aus
 * der Sperre heraus, `allow:false` sperrt eine, die nicht in der Datei steht.
 */
export async function isDisposableEmailWithOverrides(db: DbOrTx, normalizedEmail: string, domains: ReadonlySet<string> = loadDisposableDomains()): Promise<boolean> {
  const at = normalizedEmail.lastIndexOf("@");
  if (at === -1) {
    return false;
  }
  const domain = normalizedEmail.slice(at + 1);
  const [override] = await db.select({ allow: disposableOverrides.allow }).from(disposableOverrides).where(eq(disposableOverrides.domain, domain)).limit(1);
  if (override) {
    return !override.allow;
  }
  return domains.has(domain);
}

const BUDAPEST_TZ = "Europe/Budapest";

function budapestOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: BUDAPEST_TZ, timeZoneName: "shortOffset" }).formatToParts(instant);
  const offsetPart = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT+1";
  const match = /GMT([+-]\d+)(?::(\d+))?/.exec(offsetPart);
  const hours = match ? Number(match[1]) : 1;
  const minutes = match?.[2] ? Number(match[2]) : 0;
  return hours * 60 + Math.sign(hours || 1) * minutes;
}

function budapestMidnightUtc(instant: Date): Date {
  const offsetMinutes = budapestOffsetMinutes(instant);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: BUDAPEST_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - offsetMinutes * 60_000);
}

/**
 * Tagesgrenze für Kontingente nach Europe/Budapest (Auftrag E6-01 §1, Konzept
 * §5). Berechnet den Offset jeweils am gegebenen Zeitpunkt neu (nicht fest
 * codiert), damit die Sommer-/Winterzeitumstellung korrekt berücksichtigt wird.
 */
export function budapestDayRange(instant: Date = new Date()): { start: Date; end: Date } {
  const start = budapestMidnightUtc(instant);
  const tomorrow = new Date(instant.getTime() + 24 * 60 * 60 * 1000);
  const end = budapestMidnightUtc(tomorrow);
  return { start, end };
}

/** Europe/Budapest-Kalendertag als `YYYY-MM-DD` (Auftrag E7-01 §4: `ticket_exceptions.exception_date`). */
export function budapestDateString(instant: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: BUDAPEST_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/** Zusätzlich erlaubte Tickets für eine Adresse an diesem Kalendertag (Auftrag E7-01 §4, `POST /api/admin/ticket-exceptions`). */
async function getTicketExceptionExtra(db: DbOrTx, emailNormalized: string, instant: Date): Promise<number> {
  const [row] = await db
    .select({ extraTickets: ticketExceptions.extraTickets })
    .from(ticketExceptions)
    .where(and(eq(ticketExceptions.emailNormalized, emailNormalized), eq(ticketExceptions.exceptionDate, budapestDateString(instant))))
    .limit(1);
  return row?.extraTickets ?? 0;
}

/** Restbudget unterhalb dieser Schwelle gilt als aufgebraucht (Auftrag E6-01 §5). */
const EXHAUSTED_THRESHOLD_SECONDS = 30;

/** Nach dieser Zeit ohne SSE-Lebenszeichen gilt eine Ticket-Sitzung als verwaist (analog Auftrag E4-03 §2, siehe lib/events.ts). */
const ORPHAN_GRACE_MS = 90 * 1000;

/**
 * Auftrag E8-10b §2: schließt `kind="test"` immer aus - Testtickets sind von
 * `TICKETS_PER_EMAIL_PER_DAY`/`TICKETS_PER_DAY_GLOBAL` ausgenommen (eigene Ausstellung über
 * `issueTestTicket`, nie über diese Zählung selbst betroffen, da die feste Platzhalteradresse
 * nie mit einer echten Besucheradresse übereinstimmt) - wichtiger ist die globale Zählung: sie
 * darf nicht durch die eigenen Hotline-Tests des Betreibers das Tageskontingent realer
 * Besucher aufbrauchen.
 */
async function countTicketsIssuedInRange(db: DbOrTx, emailNormalized: string | undefined, start: Date, end: Date): Promise<number> {
  // Auftrag E9-04 §A3: "application" zählt wie "test" nicht gegen das Tageskontingent - beide
  // werden ausschließlich über eigene Admin-Routen ausgestellt, nie über `requestTicket` selbst.
  // `eq("email")` statt `ne("test")`, damit eine künftige weitere Ticketart nicht versehentlich
  // mitgezählt wird, ohne dass dieser Zähler explizit dafür geöffnet wurde.
  const conditions = [gte(tickets.issuedAt, start), lte(tickets.issuedAt, end), eq(tickets.kind, "email")];
  if (emailNormalized) {
    conditions.push(eq(tickets.emailNormalized, emailNormalized));
  }
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(tickets)
    .where(and(...conditions));
  return Number(row?.count ?? 0);
}

async function countTicketsFromIpLastHour(db: DbOrTx, ipHash: string): Promise<number> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(tickets)
    .where(and(eq(tickets.requestIpHash, ipHash), gte(tickets.createdAt, cutoff)));
  return Number(row?.count ?? 0);
}

async function logTicketEvent(db: DbOrTx, ticketId: string, type: string, detail?: Record<string, unknown>): Promise<void> {
  await db.insert(ticketEvents).values({ ticketId, type, detail: detail ?? {} });
}

export type RequestTicketOutcome =
  | { kind: "maintenance" }
  | { kind: "capacity" }
  | { kind: "dropped"; reason: "disposable_domain" | "ip_rate" | "email_quota" | "global_quota" | "resend_exhausted" }
  | { kind: "issued"; ticketId: string; code: string; expiresAt: Date; emailNormalized: string; language: ReleasedWebLanguage }
  | { kind: "resent"; ticketId: string; code: string; expiresAt: Date; emailNormalized: string; language: ReleasedWebLanguage };

export interface RequestTicketInput {
  emailRaw: string;
  ip: string;
  disposableDomains?: ReadonlySet<string>;
  /**
   * Auftrag E9-01 Teil B (B4.3): Zeitpunkt der serverseitig bereits geprüften Pflicht-Bestätigung
   * (`acceptTerms: true`, `routes/ticket.ts`) - stempelt `tickets.terms_version`/`terms_accepted_at`
   * bei Erstausstellung UND bei jedem Neuversand (der Besucher bestätigt bei jedem Formularabsenden
   * erneut, das Kästchen ist nicht vorausgewählt).
   */
  termsAcceptedAt: Date;
  /**
   * Auftrag E10-01c Teil C2: Version der angezeigten Sprachfassung (`TicketTermsVersionSchema`
   * in `routes/ticket.ts` bereits geprüft - nur erlaubte Werte kommen hier an). Fehlt der Wert
   * (interne Wege ohne Sprachbezug: Selbsttest/Bewerbungscode in `routes/internal.ts`), gilt die
   * deutsche Fassung als Vorgabe.
   */
  termsVersion?: TicketTermsVersion;
  /**
   * Auftrag E10-02a (PM-Entscheidung): Sprache der Anfrage (`ReleasedWebLanguageSchema` in
   * `routes/ticket.ts` bereits geprüft) - stempelt `tickets.language`, steuert `renderTicketMail`.
   * Fehlt der Wert (interne Wege ohne Sprachbezug: Selbsttest), gilt Deutsch als Vorgabe.
   */
  language?: ReleasedWebLanguage;
}

/**
 * Kernlogik von `POST /api/ticket/request` (Auftrag E6-01 §2), unabhängig vom
 * HTTP-Layer aufrufbar (wird auch vom Selbsttest genutzt, siehe
 * `routes/internal.ts`). Prüfreihenfolge exakt wie im Auftrag: Wegwerf-Domain
 * → IP-Rate → Tageskontingent je E-Mail → globales Tageskontingent →
 * Kapazität/Wartung. Die Syntaxprüfung (400) läuft bewusst VOR dieser
 * Funktion im Routenhandler, weil sie als einzige der genannten Prüfungen
 * eine sichtbare Fehlerantwort statt eines stillen 202 auslöst.
 */
export async function requestTicket(db: Db, config: Config, input: RequestTicketInput): Promise<RequestTicketOutcome> {
  if (await getSetting(db, config, "MAINTENANCE_MODE")) {
    return { kind: "maintenance" };
  }
  const quota = await getMinuteQuotaStatus(db, config);
  if (!quota.available) {
    return { kind: "capacity" };
  }

  const emailNormalized = normalizeEmail(input.emailRaw);
  const emailDisplay = input.emailRaw.trim();
  const ipHash = hashIp(input.ip);
  const domains = input.disposableDomains ?? loadDisposableDomains();

  if (await isDisposableEmailWithOverrides(db, emailNormalized, domains)) {
    return { kind: "dropped", reason: "disposable_domain" };
  }

  const now = new Date();
  const [existing] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.emailNormalized, emailNormalized), inArray(tickets.state, ["issued", "active"]), gte(tickets.expiresAt, now)))
    .orderBy(sql`${tickets.issuedAt} desc`)
    .limit(1);

  if (existing) {
    if (existing.resendCount >= 3) {
      return { kind: "dropped", reason: "resend_exhausted" };
    }
    if ((await countTicketsFromIpLastHour(db, ipHash)) >= config.TICKET_REQUESTS_PER_IP_PER_HOUR) {
      return { kind: "dropped", reason: "ip_rate" };
    }
    // Auftrag E6-01 §1 (Bericht, "Offene Punkte"): der Klartextcode ist nicht
    // rekonstruierbar (nur SHA-256+Pepper gespeichert) - ein Neuversand
    // erzeugt deshalb bewusst einen neuen Code für dasselbe Ticket
    // (gleiche Gültigkeit/gleiches Budget, kein neues Kontingent).
    const code = generateTicketCode();
    const language = input.language ?? "de";
    await db
      .update(tickets)
      .set({
        codeHash: hashTicketCode(code, requirePepper(config)),
        resendCount: existing.resendCount + 1,
        mailState: "queued",
        mailError: null,
        termsVersion: input.termsVersion ?? TICKET_TERMS_VERSION,
        termsAcceptedAt: input.termsAcceptedAt,
        // Auftrag E10-02a: ein Neuversand übernimmt die Sprache der NEUEN Anfrage (der Besucher
        // fordert gerade von dieser Sprachseite aus an) - nicht die Sprache der Erstausstellung.
        language,
      })
      .where(eq(tickets.id, existing.id));
    await logTicketEvent(db, existing.id, "resent", { resendCount: existing.resendCount + 1 });
    return { kind: "resent", ticketId: existing.id, code, expiresAt: existing.expiresAt, emailNormalized, language };
  }

  if ((await countTicketsFromIpLastHour(db, ipHash)) >= config.TICKET_REQUESTS_PER_IP_PER_HOUR) {
    return { kind: "dropped", reason: "ip_rate" };
  }

  const { start: dayStart, end: dayEnd } = budapestDayRange(now);
  const emailQuota = await getSetting(db, config, "TICKETS_PER_EMAIL_PER_DAY");
  // Auftrag E7-01 §4: eine begründete Admin-Ausnahme erlaubt ein zusätzliches Ticket an
  // genau diesem Kalendertag (Europe/Budapest), unabhängig vom sonst geltenden Kontingent.
  const exceptionExtra = await getTicketExceptionExtra(db, emailNormalized, now);
  if ((await countTicketsIssuedInRange(db, emailNormalized, dayStart, dayEnd)) >= emailQuota + exceptionExtra) {
    return { kind: "dropped", reason: "email_quota" };
  }
  if ((await countTicketsIssuedInRange(db, undefined, dayStart, dayEnd)) >= (await getSetting(db, config, "TICKETS_PER_DAY_GLOBAL"))) {
    return { kind: "dropped", reason: "global_quota" };
  }

  const code = generateTicketCode();
  const expiresAt = new Date(now.getTime() + config.TICKET_TTL_HOURS * 60 * 60 * 1000);
  const language = input.language ?? "de";
  const [row] = await db
    .insert(tickets)
    .values({
      emailNormalized,
      emailDisplay,
      codeHash: hashTicketCode(code, requirePepper(config)),
      issuedAt: now,
      expiresAt,
      budgetSeconds: await getSetting(db, config, "TICKET_BUDGET_SECONDS"),
      requestIpHash: ipHash,
      termsVersion: input.termsVersion ?? TICKET_TERMS_VERSION,
      termsAcceptedAt: input.termsAcceptedAt,
      language,
    })
    .returning({ id: tickets.id });
  await logTicketEvent(db, row.id, "issued", {});

  return { kind: "issued", ticketId: row.id, code, expiresAt, emailNormalized, language };
}

function requirePepper(config: Config): string {
  if (!config.TICKET_PEPPER) {
    throw new Error("TICKET_PEPPER ist nicht konfiguriert.");
  }
  return config.TICKET_PEPPER;
}

/**
 * Fester interner Platzhalter (Auftrag E8-10b §2) statt einer echten Besucheradresse - ein
 * Testticket verschickt nie eine E-Mail, `email_normalized` dient hier nur noch dazu, dieselbe
 * Spalte wie beim regulären Weg zu füllen (NOT NULL), nicht der Kontingent-/Neuversandlogik
 * (die für Testtickets ohnehin nicht greift, siehe `countTicketsIssuedInRange`).
 */
export const TEST_TICKET_EMAIL_PLACEHOLDER = "test-ticket@simeas.internal";

/** Auftrag E9-04 §A1: derselbe Zweck wie `TEST_TICKET_EMAIL_PLACEHOLDER`, eigener Wert, damit die beiden Ticketarten in `tickets.email_normalized` unterscheidbar bleiben. */
export const APPLICATION_TICKET_EMAIL_PLACEHOLDER = "application-ticket@simeas.internal";

export type IssueTestTicketOutcome =
  | { kind: "maintenance" }
  | { kind: "capacity" }
  | { kind: "issued"; ticketId: string; code: string; expiresAt: Date; budgetSeconds: number };

export interface IssueTestTicketInput {
  label: string;
  budgetMinutes: number;
  validDays: number;
}

/**
 * `POST /api/admin/tickets/test` (Auftrag E8-10b §2): wie `requestTicket`, aber ohne
 * Wegwerf-Domain-/IP-/Tageskontingentprüfung (kein Enumeration-Schutz nötig, ausschließlich
 * Rolle `owner` über den Routen-Guard) und ohne E-Mail-Versand. `budgetSeconds` darf über dem
 * per-Sitzung-Deckel `TICKET_BUDGET_SECONDS` liegen (Andreas testet ausgiebig über mehrere
 * Sitzungen/Szenariowechsel hinweg) - `beginTicketSession` deckelt jede einzelne Sitzung
 * ohnehin unverändert auf `min(Restbudget, TICKET_BUDGET_SECONDS)`. `mailState` wird explizit
 * auf `"sent"` gesetzt (statt des Spaltenstandards `"queued"`), damit die Ticketliste nicht
 * dauerhaft einen scheinbar hängenden Mailversand anzeigt, der hier nie stattfindet.
 */
export async function issueTestTicket(db: Db, config: Config, input: IssueTestTicketInput): Promise<IssueTestTicketOutcome> {
  if (await getSetting(db, config, "MAINTENANCE_MODE")) {
    return { kind: "maintenance" };
  }
  const quota = await getMinuteQuotaStatus(db, config);
  if (!quota.available) {
    return { kind: "capacity" };
  }

  const now = new Date();
  const code = generateTicketCode();
  const budgetSeconds = input.budgetMinutes * 60;
  const expiresAt = new Date(now.getTime() + input.validDays * 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(tickets)
    .values({
      emailNormalized: TEST_TICKET_EMAIL_PLACEHOLDER,
      emailDisplay: input.label,
      codeHash: hashTicketCode(code, requirePepper(config)),
      issuedAt: now,
      expiresAt,
      budgetSeconds,
      kind: "test",
      mailState: "sent",
    })
    .returning({ id: tickets.id });
  await logTicketEvent(db, row.id, "issued", { kind: "test", label: input.label });

  return { kind: "issued", ticketId: row.id, code, expiresAt, budgetSeconds };
}

export type IssueApplicationTicketOutcome =
  | { kind: "maintenance" }
  | { kind: "capacity" }
  | { kind: "issued"; ticketId: string; code: string; expiresAt: Date; budgetSeconds: number };

export interface IssueApplicationTicketInput {
  label: string;
  budgetMinutes: number;
  validDays: number;
  /** Auftrag E10-02a (PM-Entscheidung): Sprache des Links (`.../demo#code=…` bzw. `.../en/demo#code=…`), Standard Deutsch. */
  language?: ReleasedWebLanguage;
}

/**
 * `POST /api/admin/tickets/application` (Auftrag E9-04 §A2): persönlicher Zugangscode für eine
 * Bewerbung, ausschließlich Rolle `owner`. Wie `issueTestTicket` ohne E-Mail-Versand und ohne
 * Tageskontingent-Prüfung, aber mit eigenem `kind`/Platzhalter und der sichtbaren `label`-Spalte
 * (statt `email_display` als Bezeichnung zu zweckentfremden). `mailState` wird wie beim
 * Testticket explizit auf `"sent"` gesetzt (kein tatsächlicher Versand, kein scheinbar
 * hängender Mailstatus in der Ticketliste).
 */
export async function issueApplicationTicket(db: Db, config: Config, input: IssueApplicationTicketInput): Promise<IssueApplicationTicketOutcome> {
  if (await getSetting(db, config, "MAINTENANCE_MODE")) {
    return { kind: "maintenance" };
  }
  const quota = await getMinuteQuotaStatus(db, config);
  if (!quota.available) {
    return { kind: "capacity" };
  }

  const now = new Date();
  const code = generateTicketCode();
  const budgetSeconds = input.budgetMinutes * 60;
  const expiresAt = new Date(now.getTime() + input.validDays * 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(tickets)
    .values({
      emailNormalized: APPLICATION_TICKET_EMAIL_PLACEHOLDER,
      emailDisplay: APPLICATION_TICKET_EMAIL_PLACEHOLDER,
      label: input.label,
      codeHash: hashTicketCode(code, requirePepper(config)),
      issuedAt: now,
      expiresAt,
      budgetSeconds,
      kind: "application",
      mailState: "sent",
      language: input.language ?? "de",
    })
    .returning({ id: tickets.id });
  await logTicketEvent(db, row.id, "issued", { kind: "application", label: input.label });

  return { kind: "issued", ticketId: row.id, code, expiresAt, budgetSeconds };
}

export type RedeemOutcome =
  | { kind: "ok"; ticketToken: string; budgetRemainingSeconds: number; expiresAt: Date }
  | { kind: "invalid_code" }
  | { kind: "expired" }
  | { kind: "blocked" };

export interface RedeemInput {
  /** Auftrag E8-10d: optional - fehlt/leer bei Testtickets (kein Besucher kennt die Platzhalteradresse). */
  emailRaw?: string;
  code: string;
  /** Auftrag E9-04c §A1: Client-IP des Einlöseversuchs - nur gehasht (`hashIp`) für die Drosselung des Code-only-Wegs verwendet, nie im Klartext gespeichert. */
  ip: string;
}

const CODE_ONLY_FAILS_WINDOW_MS = 60 * 60 * 1000;

async function countRedeemFailuresLastHour(db: DbOrTx, ipHash?: string): Promise<number> {
  const cutoff = new Date(Date.now() - CODE_ONLY_FAILS_WINDOW_MS);
  const conditions = [gte(ticketRedeemFailures.createdAt, cutoff)];
  if (ipHash) {
    conditions.push(eq(ticketRedeemFailures.ipHash, ipHash));
  }
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(ticketRedeemFailures)
    .where(and(...conditions));
  return Number(row?.count ?? 0);
}

/** Interner `runtime_settings`-Schlüssel, analog `RETENTION_REAPER_LAST_RUN_KEY` (lib/retention.ts). */
const CODE_ONLY_GLOBAL_THROTTLE_LOG_KEY = "CODE_ONLY_GLOBAL_THROTTLE_LAST_LOGGED";

/**
 * Auftrag E9-04c §A3: "einmal je Stunde ein Ereignis protokolliert" - kein neuer
 * Warnmechanismus, sondern das bestehende Änderungsprotokoll (`admin_audit`, über
 * `insertAudit` wie bei `admin.agent_auth_failed` in `routes/admin/guards.ts` bereits für
 * automatische, nicht admin-ausgelöste Ereignisse genutzt) - sichtbar über
 * `GET /api/admin/audit` und fließt in `GET /api/admin/overview` (`errorsLast24h`) als Warnung
 * ein (`routes/admin/ops.ts`). `runtime_settings` merkt sich den letzten Logzeitpunkt, damit
 * während einer andauernden globalen Bremse nicht bei jedem Versuch ein neuer Eintrag entsteht.
 */
async function logGlobalThrottleOncePerHour(db: Db, failuresLastHour: number, limit: number): Promise<void> {
  const [row] = await db.select({ value: runtimeSettings.value }).from(runtimeSettings).where(eq(runtimeSettings.key, CODE_ONLY_GLOBAL_THROTTLE_LOG_KEY)).limit(1);
  const lastLoggedAt = row && typeof row.value === "object" && row.value && typeof (row.value as { at?: unknown }).at === "string" ? new Date((row.value as { at: string }).at) : null;
  if (lastLoggedAt && Date.now() - lastLoggedAt.getTime() < CODE_ONLY_FAILS_WINDOW_MS) {
    return;
  }
  const now = new Date();
  await db
    .insert(runtimeSettings)
    .values({ key: CODE_ONLY_GLOBAL_THROTTLE_LOG_KEY, value: { at: now.toISOString() }, updatedAt: now, updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: { at: now.toISOString() }, updatedAt: now, updatedBy: null } });
  await insertAudit(db, {
    adminUserId: null,
    actorRole: null,
    action: "ticket.code_only_global_throttle",
    reason: `${failuresLastHour} Fehlversuche/Stunde über alle IPs (Grenzwert ${limit}) - Code-only-Weg vorübergehend für alle gesperrt.`,
  });
}

/**
 * Kandidatensuche für `redeemTicket` (Auftrag E8-10d, erweitert in E9-04 §A3 um `kind="application"`):
 * mit E-Mail exakt wie bisher (Kandidaten dieser Adresse) - beide Platzhalteradressen sind hier
 * explizit gesperrt, ein Test-/Bewerbercode ist über diesen Weg nicht erreichbar. Ohne E-Mail
 * (Code-only-Weg) werden ausschließlich `kind="test"`/`kind="application"`-Tickets betrachtet,
 * unabhängig von einer Adresse.
 */
async function findRedeemCandidates(tx: DbOrTx, emailRaw: string | undefined): Promise<TicketRow[]> {
  if (!emailRaw) {
    return tx
      .select()
      .from(tickets)
      .where(and(inArray(tickets.kind, ["test", "application"]), inArray(tickets.state, ["issued", "active", "blocked"])))
      .orderBy(sql`${tickets.issuedAt} desc`);
  }
  const emailNormalized = normalizeEmail(emailRaw);
  if (emailNormalized === TEST_TICKET_EMAIL_PLACEHOLDER || emailNormalized === APPLICATION_TICKET_EMAIL_PLACEHOLDER) {
    return [];
  }
  return tx
    .select()
    .from(tickets)
    .where(and(eq(tickets.emailNormalized, emailNormalized), inArray(tickets.state, ["issued", "active", "blocked"])))
    .orderBy(sql`${tickets.issuedAt} desc`);
}

/**
 * Kernlogik von `POST /api/ticket/redeem` (Auftrag E6-01 §4, erweitert in E8-10d §1 um den
 * Code-only-Weg für Testtickets, in E9-04c §A1 um dessen Drosselung je IP-Hash/global). Beim
 * E-Mail-Weg unverändert: prüft den Code gegen alle noch nicht abgelaufenen Ticket-Kandidaten
 * dieser Adresse (siehe `findRedeemCandidates`), zeitkonstant je Kandidat, ein falscher Code
 * erhöht `attempts_failed` auf allen noch lebenden Kandidaten gemeinsam (kein gezieltes
 * "Freikaufen" einzelner Ticket-Slots durch Rateversuche).
 *
 * Beim Code-only-Weg (ohne E-Mail, `kind="test"`/`"application"`) NICHT mehr so: ein falscher
 * Code verändert seit E9-04c keine Ticketzeile mehr (PM-Befund 02.10.2026: fünf Tippfehler
 * irgendeines Besuchers sperrten vorher ALLE lebenden Test-/Bewerbercodes gemeinsam). Stattdessen
 * wird jeder Fehlversuch nur noch (gehasht) in `ticket_redeem_failures` vermerkt und PRO IP-Hash
 * sowie GLOBAL je Stunde gedrosselt (`CODE_ONLY_FAILS_PER_IP_PER_HOUR`/`_GLOBAL_PER_HOUR`) -
 * dieser Check läuft VOR jedem Codevergleich, blockt also auch den an sich richtigen Code einer
 * bereits gedrosselten IP (siehe Bericht E9-04c, Testfall a).
 */
export async function redeemTicket(db: Db, config: Config, input: RedeemInput): Promise<RedeemOutcome> {
  if (!config.TICKET_PEPPER) {
    return { kind: "invalid_code" };
  }
  const emailRaw = input.emailRaw?.trim();
  const submittedHash = hashTicketCode(input.code.trim(), config.TICKET_PEPPER);
  const isCodeOnly = !emailRaw;
  const ipHash = hashIp(input.ip);

  if (isCodeOnly) {
    const ipFailuresLastHour = await countRedeemFailuresLastHour(db, ipHash);
    if (ipFailuresLastHour >= config.CODE_ONLY_FAILS_PER_IP_PER_HOUR) {
      return { kind: "blocked" };
    }
    const globalFailuresLastHour = await countRedeemFailuresLastHour(db);
    if (globalFailuresLastHour >= config.CODE_ONLY_FAILS_GLOBAL_PER_HOUR) {
      await logGlobalThrottleOncePerHour(db, globalFailuresLastHour, config.CODE_ONLY_FAILS_GLOBAL_PER_HOUR);
      return { kind: "blocked" };
    }
  }

  return db.transaction(async (tx) => {
    const candidates = await findRedeemCandidates(tx, emailRaw);
    if (candidates.length === 0) {
      if (isCodeOnly) {
        await tx.insert(ticketRedeemFailures).values({ ipHash });
      }
      return { kind: "invalid_code" };
    }

    await tx.execute(sql`select id from ${tickets} where id in (${sql.join(candidates.map((c) => sql`${c.id}`), sql`, `)}) for update`);

    let matched: TicketRow | undefined;
    for (const candidate of candidates) {
      if (safeEqual(candidate.codeHash, submittedHash)) {
        matched = candidate;
      }
    }

    if (!matched) {
      if (isCodeOnly) {
        // Auftrag E9-04c §A1: keine Ticketzeile wird hier mehr verändert - nur der
        // Fehlversuch selbst zählt für die Drosselung oben. Ob einer der Kandidaten
        // zufällig bereits (z. B. von einem Admin) gesperrt ist, bleibt für die Antwort
        // ohne Bedeutung: ohne passenden Code lässt sich nicht feststellen, welcher der
        // vielen Code-only-Kandidaten gemeint war.
        await tx.insert(ticketRedeemFailures).values({ ipHash });
        return { kind: "invalid_code" };
      }
      // E-Mail-Weg unverändert: bereits vor diesem Versuch gesperrte Kandidaten zählen als
      // "gesperrt" (429), auch wenn der übergebene Code zu keinem von ihnen passt.
      let anyBlocked = candidates.some((candidate) => candidate.state === "blocked");
      for (const candidate of candidates) {
        if (candidate.state === "blocked") continue;
        const nextAttempts = candidate.attemptsFailed + 1;
        const blocked = nextAttempts >= config.CODE_ATTEMPTS_PER_TICKET;
        await tx
          .update(tickets)
          .set({ attemptsFailed: nextAttempts, ...(blocked ? { state: "blocked", blockedReason: "too_many_attempts" } : {}) })
          .where(eq(tickets.id, candidate.id));
        if (blocked) {
          anyBlocked = true;
          await logTicketEvent(tx, candidate.id, "blocked", { attemptsFailed: nextAttempts });
        }
      }
      return anyBlocked ? { kind: "blocked" } : { kind: "invalid_code" };
    }

    if (matched.state === "blocked") {
      return { kind: "blocked" };
    }
    if (matched.expiresAt <= new Date()) {
      return { kind: "expired" };
    }

    const ticketToken = randomBytes(32).toString("hex");
    // Auftrag E9-04 §A1: Zeitpunkt der ERSTEN erfolgreichen Einlösung, für die Admin-Anzeige
    // "erste Nutzung" - bei jeder weiteren Einlösung (Test-/Bewerbercodes dürfen beliebig oft
    // eingelöst werden) bleibt der Wert unverändert.
    await tx
      .update(tickets)
      .set({ ticketTokenHash: hashToken(ticketToken), ...(matched.firstRedeemedAt ? {} : { firstRedeemedAt: new Date() }) })
      .where(eq(tickets.id, matched.id));
    await logTicketEvent(tx, matched.id, "redeemed", { kind: matched.kind });

    const budgetRemainingSeconds = Math.max(0, matched.budgetSeconds - matched.consumedSeconds);
    return { kind: "ok", ticketToken, budgetRemainingSeconds, expiresAt: matched.expiresAt };
  });
}

export type AdminTicketActionResult = { ok: true } | { ok: false; error: "not_found" | "already_blocked" | "not_blocked" };

/** `POST /api/admin/tickets/:id/block` (Auftrag E7-01 §4). */
export async function adminBlockTicket(db: Db, ticketId: string, reason: string): Promise<AdminTicketActionResult> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    return { ok: false, error: "not_found" };
  }
  if (ticket.state === "blocked") {
    return { ok: false, error: "already_blocked" };
  }
  await db.update(tickets).set({ state: "blocked", blockedReason: "admin_blocked" }).where(eq(tickets.id, ticketId));
  await logTicketEvent(db, ticketId, "blocked", { actor: "admin", reason });
  return { ok: true };
}

/** `POST /api/admin/tickets/:id/unblock` (Auftrag E7-01 §4): stellt den Zustand her, den der Reaper/die Einlösung sonst gesetzt hätte. */
export async function adminUnblockTicket(db: Db, ticketId: string, reason: string): Promise<AdminTicketActionResult> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    return { ok: false, error: "not_found" };
  }
  if (ticket.state !== "blocked") {
    return { ok: false, error: "not_blocked" };
  }
  const remaining = ticket.budgetSeconds - ticket.consumedSeconds;
  const nextState = ticket.expiresAt <= new Date() ? "expired" : remaining <= EXHAUSTED_THRESHOLD_SECONDS ? "exhausted" : "issued";
  await db.update(tickets).set({ state: nextState, blockedReason: null, attemptsFailed: 0 }).where(eq(tickets.id, ticketId));
  await logTicketEvent(db, ticketId, "unblocked", { actor: "admin", reason, nextState });
  return { ok: true };
}

export type AdminResendResult =
  | { ok: true; code: string; expiresAt: Date; emailDisplay: string }
  | { ok: false; error: "not_found" | "ticket_expired" | "ticket_exhausted" };

/**
 * `POST /api/admin/tickets/:id/resend` (Auftrag E7-01 §4): erzeugt wie der
 * reguläre Neuversand (`requestTicket`) einen neuen Code - der alte wird
 * ungültig - aber ohne die Grenzen `resendCount<3`/IP-Rate, die für den
 * öffentlichen Weg gelten (Admin-Handlung, begründet und protokolliert).
 * Zählt nicht als neues Kontingent (derselbe Ticket-Datensatz).
 */
export async function adminResendTicket(db: Db, config: Config, ticketId: string, reason: string): Promise<AdminResendResult> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    return { ok: false, error: "not_found" };
  }
  if (ticket.state === "expired" || ticket.expiresAt <= new Date()) {
    return { ok: false, error: "ticket_expired" };
  }
  if (ticket.state === "exhausted") {
    return { ok: false, error: "ticket_exhausted" };
  }
  const code = generateTicketCode();
  await db
    .update(tickets)
    .set({ codeHash: hashTicketCode(code, requirePepper(config)), resendCount: ticket.resendCount + 1, mailState: "queued", mailError: null })
    .where(eq(tickets.id, ticketId));
  await logTicketEvent(db, ticketId, "resent", { actor: "admin", reason });
  return { ok: true, code, expiresAt: ticket.expiresAt, emailDisplay: ticket.emailDisplay };
}

export type AdminExtendResult = { ok: true; expiresAt: Date } | { ok: false; error: "not_found" | "already_extended" };

/** `POST /api/admin/tickets/:id/extend` (Auftrag E7-01 §4): Ablauf höchstens +24h, einmalig (`admin_extended_at`). */
export async function adminExtendTicket(db: Db, ticketId: string, reason: string, extraHours = 24): Promise<AdminExtendResult> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    return { ok: false, error: "not_found" };
  }
  if (ticket.adminExtendedAt) {
    return { ok: false, error: "already_extended" };
  }
  const expiresAt = new Date(ticket.expiresAt.getTime() + extraHours * 60 * 60 * 1000);
  // Eine rein zeitlich abgelaufene Ticketzeile wird durch die Verlängerung wieder nutzbar
  // (Sinn der Aktion); gesperrte/aufgebrauchte Tickets bleiben unverändert - "extend"
  // verlängert nur die Zeit, keine Budget-/Sperrgründe.
  const nextState = ticket.state === "expired" ? "issued" : ticket.state;
  await db.update(tickets).set({ expiresAt, adminExtendedAt: new Date(), state: nextState }).where(eq(tickets.id, ticketId));
  await logTicketEvent(db, ticketId, "extended", { actor: "admin", reason, newExpiresAt: expiresAt.toISOString() });
  return { ok: true, expiresAt };
}

export interface TicketStatus {
  state: "issued" | "active" | "exhausted" | "expired" | "blocked";
  budgetRemainingSeconds: number;
  expiresAt: Date;
}

/**
 * Für `GET /api/ticket/status` (Auftrag E6-02 §3): liest den aktuellen Zustand
 * eines Tickets über sein Bearer-Token, ohne es einzulösen oder eine Sitzung
 * zu reservieren. `expiresAt<=now()` gilt auch dann als "expired", wenn der
 * periodische Reaper (`expireStaleTickets`) die Spalte `state` noch nicht
 * nachgezogen hat (derselbe Live-Check wie in `beginTicketSession`/`redeemTicket`).
 * `budgetRemainingSeconds` ist `0` in jedem Zustand, der keinen neuen Start
 * mehr zulässt, unabhängig vom rechnerischen Rest.
 */
export async function getTicketStatusByToken(db: Db, ticketToken: string): Promise<TicketStatus | null> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.ticketTokenHash, hashToken(ticketToken))).limit(1);
  if (!ticket) {
    return null;
  }
  const liveExpired = ticket.expiresAt <= new Date() && (ticket.state === "issued" || ticket.state === "active");
  const state = liveExpired ? "expired" : (ticket.state as TicketStatus["state"]);
  const budgetRemainingSeconds = state === "issued" || state === "active" ? Math.max(0, ticket.budgetSeconds - ticket.consumedSeconds) : 0;
  return { state, budgetRemainingSeconds, expiresAt: ticket.expiresAt };
}

export type BeginTicketSessionResult =
  | { ok: true; sessionId: string; budgetSeconds: number; reservedUntil: Date }
  | { ok: false; error: "ticket_invalid" }
  | { ok: false; error: "ticket_expired" }
  | { ok: false; error: "ticket_exhausted" }
  | { ok: false; error: "session_active"; expiresAt: Date | null }
  | { ok: false; error: "capacity" }
  | { ok: false; error: "maintenance" };

export interface BeginTicketSessionInput {
  scenario: string;
  ticketToken: string;
  clientIp: string;
  sessionTokenHash: string;
  mode?: string;
  /** Auftrag E7-03 §1: freiwillige Einwilligung zur Qualitätsanalyse, gilt nur für diese eine Sitzung. */
  analysisConsent?: boolean;
  /**
   * Auftrag E10-01c Teil C2: Version der angezeigten Sprachfassung des Einwilligungstexts
   * (`ConsentTextVersionSchema` in `routes/session.ts` bereits geprüft). Fehlt der Wert, gilt die
   * deutsche Fassung als Vorgabe.
   */
  consentTextVersion?: ConsentTextVersion;
  /**
   * Auftrag E10-02a (PM-Entscheidung): Gesprächssprache dieser Sitzung (Websprache der Seite, auf
   * der das Gespräch gestartet wird) - stempelt `sessions.language`. Fehlt der Wert (Selbsttest,
   * `mode: "dry"`), gilt Deutsch.
   */
  language?: ReleasedWebLanguage;
}

/**
 * Kernlogik von `POST /api/session/start` mit Ticket (Auftrag E6-01 §5): eine
 * Transaktion, `SELECT ... FOR UPDATE` auf die Ticketzeile, dann Ticket gültig
 * → keine andere aktive Sitzung (409) → Restbudget > 30s → Kapazität →
 * Wartung, dann Sitzung anlegen und Ticket auf `active` setzen. Die
 * Reihenfolge der letzten zwei Prüfungen vertauscht gegenüber der
 * Auftragsformulierung (dort: Restbudget vor "keine andere aktive Sitzung") -
 * siehe Kommentar unten und Bericht, Abschnitt "Offene Punkte". Der aufrufende
 * Routenhandler übernimmt danach (außerhalb der Transaktion) den
 * ElevenLabs-Tokenaustausch, analog zum bestehenden Testcode-Weg in
 * `routes/session.ts`.
 */
export async function beginTicketSession(db: Db, config: Config, input: BeginTicketSessionInput): Promise<BeginTicketSessionResult> {
  const tokenHash = hashToken(input.ticketToken);

  return db.transaction(async (tx) => {
    const [found] = await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.ticketTokenHash, tokenHash)).limit(1);
    if (!found) {
      return { ok: false, error: "ticket_invalid" };
    }
    await tx.execute(sql`select id from ${tickets} where ${tickets.id} = ${found.id} for update`);
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, found.id)).limit(1);
    if (!ticket || ticket.state === "blocked") {
      return { ok: false, error: "ticket_invalid" };
    }
    if (ticket.state !== "issued" && ticket.state !== "active") {
      return { ok: false, error: ticket.state === "exhausted" ? "ticket_exhausted" : "ticket_invalid" };
    }
    if (ticket.expiresAt <= new Date()) {
      return { ok: false, error: "ticket_expired" };
    }

    // Reihenfolge bewusst abweichend von der wörtlichen Auftragsformulierung (erst
    // Restbudget, dann "keine andere aktive Sitzung"): eine bereits laufende Sitzung
    // reserviert ihr eigenes Budget aus genau demselben Ticket - würde man das
    // Restbudget zuerst prüfen, verbrauchte diese Reservierung das Restbudget
    // rechnerisch bis auf 0 und meldete fälschlich "ticket_exhausted" (410) statt
    // "session_active" (409). Der Auftrag verlangt selbst genau diesen 409-Fall als
    // Prüfung (§7: "paralleler Doppelstart ... genau einer gewinnt") - siehe Bericht,
    // Abschnitt "Offene Punkte".
    const otherSessions = await tx
      .select({ budgetSeconds: sessions.budgetSeconds, reservedUntil: sessions.reservedUntil })
      .from(sessions)
      .where(and(eq(sessions.ticketId, ticket.id), inArray(sessions.state, ["preparing", "connecting", "active"])));

    if (otherSessions.length > 0) {
      const expiresAt = otherSessions.reduce<Date | null>((min, row) => {
        if (!row.reservedUntil) return min;
        return !min || row.reservedUntil < min ? row.reservedUntil : min;
      }, null);
      return { ok: false, error: "session_active", expiresAt };
    }

    const remaining = ticket.budgetSeconds - ticket.consumedSeconds;
    if (remaining <= EXHAUSTED_THRESHOLD_SECONDS) {
      await tx.update(tickets).set({ state: "exhausted" }).where(eq(tickets.id, ticket.id));
      return { ok: false, error: "ticket_exhausted" };
    }

    const [{ count: concurrentCount }] = await tx
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
    if (Number(concurrentCount) >= (await getSetting(tx, config, "MAX_CONCURRENT_SESSIONS"))) {
      return { ok: false, error: "capacity" };
    }

    if (await getSetting(tx, config, "MAINTENANCE_MODE")) {
      return { ok: false, error: "maintenance" };
    }

    const budgetSeconds = Math.min(remaining, await getSetting(tx, config, "TICKET_BUDGET_SECONDS"));
    const reservedUntil = new Date(Date.now() + budgetSeconds * 1000);
    // Auftrag E9-02 §B3: im Modus "off" wird analysisConsent beim Sitzungsstart immer als
    // false gespeichert, unabhängig vom gesendeten Wert.
    const qualityAnalysisMode = await getSetting(tx, config, "QUALITY_ANALYSIS_MODE");
    const consentGiven = qualityAnalysisMode === "claude_api" && input.analysisConsent === true;
    const [row] = await tx
      .insert(sessions)
      .values({
        env: config.SIMEAS_ENV,
        scenario: input.scenario,
        mode: input.mode ?? "live",
        state: "preparing",
        sessionTokenHash: input.sessionTokenHash,
        ticketId: ticket.id,
        clientIp: input.clientIp,
        budgetSeconds,
        reservedUntil,
        // Auftrag E8-01 §3 (Briefing §0.4): einmal beim Sitzungsstart bestimmtes Demo-Datum.
        t0Date: formatCivilDate(computeT0()),
        // Auftrag E7-03 §1: consentTextVersion/consentAt werden serverseitig gestempelt,
        // nie aus dem Client übernommen (CONSENT_TEXT_VERSION aus packages/shared).
        analysisConsent: consentGiven,
        consentTextVersion: consentGiven ? (input.consentTextVersion ?? CONSENT_TEXT_VERSION) : null,
        consentAt: consentGiven ? new Date() : null,
        language: input.language ?? "de",
      })
      .returning({ id: sessions.id });
    await tx.update(tickets).set({ state: "active" }).where(eq(tickets.id, ticket.id));

    return { ok: true, sessionId: row.id, budgetSeconds, reservedUntil };
  });
}

export interface MinuteQuotaStatus {
  available: boolean;
  dayMinutes: number;
  monthMinutes: number;
}

async function sumSessionSecondsSince(db: DbOrTx, since: Date): Promise<number> {
  const [row] = await db
    .select({ seconds: sql<number>`coalesce(sum(extract(epoch from (coalesce(${sessions.endedAt}, now()) - ${sessions.startedAt}))), 0)` })
    .from(sessions)
    .where(gte(sessions.startedAt, since));
  return Number(row?.seconds ?? 0);
}

/**
 * Betriebsschutz-Zähler (Auftrag E6-01 §6): summiert die tatsächliche
 * Verbindungsdauer aller Sitzungen (Ticket- und Testcode-Sitzungen
 * gleichermaßen) seit Tages-/Monatsbeginn (Europe/Budapest). Laufende
 * Sitzungen zählen mit ihrer bisherigen Dauer (bis jetzt), nicht mit ihrem
 * vollen reservierten Budget - Zähler bleibt dadurch nah an der Realität,
 * ohne Sitzungen künstlich vorzeitig zu begrenzen ("laufende Sitzungen
 * laufen aus", siehe Auftrag).
 */
export async function getMinuteQuotaStatus(db: DbOrTx, config: Config): Promise<MinuteQuotaStatus> {
  const now = new Date();
  const { start: dayStart } = budapestDayRange(now);
  const monthStart = budapestMidnightUtc(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));

  const [daySeconds, monthSeconds, maxDay, maxMonth] = await Promise.all([
    sumSessionSecondsSince(db, dayStart),
    sumSessionSecondsSince(db, monthStart),
    getSetting(db, config, "MAX_MINUTES_PER_DAY"),
    getSetting(db, config, "MAX_MINUTES_PER_MONTH"),
  ]);
  const dayMinutes = daySeconds / 60;
  const monthMinutes = monthSeconds / 60;
  return {
    available: dayMinutes < maxDay && monthMinutes < maxMonth,
    dayMinutes,
    monthMinutes,
  };
}

export interface OperationalStatus {
  maintenance: boolean;
  maintenanceMessage: string;
  capacityAvailable: boolean;
  /** Auftrag E12-01 §2: Grund der Kapazitätssperre, `null` solange `capacityAvailable` true ist. */
  capacityUnavailableReason: "concurrency" | "quota" | "credits" | null;
}

/** Für `GET /api/session/mode` (Auftrag E6-01 §6, erweitert in E7-01 §2/E12-01 §2) - keine internen Zahlen, nur Booleans + Wartungstext. */
export async function getOperationalStatus(db: DbOrTx, config: Config): Promise<OperationalStatus> {
  const [quota, maintenance, maintenanceMessage, maxConcurrent, credits] = await Promise.all([
    getMinuteQuotaStatus(db, config),
    getSetting(db, config, "MAINTENANCE_MODE"),
    getSetting(db, config, "MAINTENANCE_MESSAGE"),
    getSetting(db, config, "MAX_CONCURRENT_SESSIONS"),
    getElevenLabsCreditsStatus(db, config),
  ]);
  const [{ count: concurrentCount }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(sessions)
    .where(inArray(sessions.state, ["preparing", "connecting", "active"]));
  const concurrentFree = Number(concurrentCount) < maxConcurrent;
  // Auftrag E12-01 §1: "unknown" blockiert nie - nur ein bestätigtes "blocked" sperrt den Start.
  const creditsBlocked = credits.status === "blocked";
  const capacityAvailable = quota.available && concurrentFree && !creditsBlocked;
  const capacityUnavailableReason: OperationalStatus["capacityUnavailableReason"] = !quota.available
    ? "quota"
    : !concurrentFree
      ? "concurrency"
      : creditsBlocked
        ? "credits"
        : null;
  return {
    maintenance,
    maintenanceMessage,
    capacityAvailable,
    capacityUnavailableReason,
  };
}

/**
 * Auftrag E8-14 §3: "leeres Transkript bzw. keine Agentennachricht" - tolerante
 * Mehrfeld-Erkennung (das genaue ElevenLabs-Turn-Schema war per WebFetch nicht unabhängig
 * bestätigbar, siehe Bericht E7-03 Restpunkt 6, analog `extractToolName`/`extractTranscriptSearchText`
 * in `lib/retention.ts`). Ein leerer String zählt NICHT als Ausgabe (der PM-Befund
 * `conv_demo_empty_transcript`: 0 TTS-Zeichen). Im Zweifel (unbekanntes Feldformat) lieber
 * NICHT berechnen als fälschlich berechnen - das entspricht der Absicht des Auftrags.
 */
function isAgentTranscriptTurn(turn: unknown): boolean {
  if (!turn || typeof turn !== "object") return false;
  const record = turn as Record<string, unknown>;
  const roleValue = ["role", "speaker", "source"].map((key) => record[key]).find((value) => typeof value === "string");
  if (typeof roleValue !== "string" || !/agent|assistant/i.test(roleValue)) return false;
  return ["message", "text", "content"].some((key) => {
    const value = record[key];
    return typeof value === "string" && value.trim().length > 0;
  });
}

/** Auftrag E8-14 §3: `true`, sobald mindestens eine Transkriptzeile eine tatsächliche Agentenäußerung enthält. */
export function hasAgentOutput(transcript: unknown[] | null | undefined): boolean {
  if (!transcript || transcript.length === 0) return false;
  return transcript.some(isAgentTranscriptTurn);
}

export interface SessionForBilling {
  id: string;
  ticketId: string | null;
  budgetSeconds: number;
  startedAt: Date | null;
  reservedUntil: Date | null;
  lastSeenAt: Date | null;
  endedAt?: Date | null;
}

/**
 * Bucht die tatsächliche Verbindungsdauer einer beendeten/abgelaufenen
 * Ticket-Sitzung auf `tickets.consumed_seconds` (Auftrag E6-01 §5,
 * "Abrechnung"). Kein Effekt bei Testcode-Sitzungen (`ticket_id` NULL). Nie
 * mehr als das für diese Sitzung reservierte Budget; Ticket wechselt zu
 * `exhausted`, sobald der Rest ≤ 30s ist, sonst zurück zu `issued` (bereit für
 * einen Szenariowechsel mit dem verbleibenden Budget).
 */
/**
 * Auftrag E12-01 §3: Sicherheitsdeckel für `forceZeroSeconds` oben - großzügig über
 * `CONNECT_WATCHDOG_MS`+`AGENT_WATCHDOG_MS` der Oberfläche (10s+8s) hinaus, damit ein
 * tatsächlicher Fehlstart (serverseitig gemessen vom Token-Erhalt bis `/end`) sicher darunter
 * bleibt, ein echtes Gespräch aber strukturell nie darunterfällt.
 */
export const START_FAILED_ZERO_BILLING_WINDOW_MS = 30_000;

export async function settleTicketConsumption(
  db: Db,
  session: SessionForBilling,
  reason: "ended" | "expired" | "orphaned",
  options?: {
    /**
     * Auftrag E12-01 §3: Der Besucher/die Oberfläche hat erkannt, dass die Verbindung abbrach,
     * bevor je eine Agentenausgabe eintraf (z. B. ElevenLabs-Guthaben erschöpft) - bucht 0s statt
     * der verstrichenen Wartezeit. Serverseitig gedeckelt (`forceZeroSeconds` wird nur in
     * `routes/session.ts` gesetzt, wenn `session.startedAt` höchstens `STARTED_RECENTLY_MS` alt
     * ist) - ein echtes mehrminütiges Gespräch lässt sich damit nicht nachträglich auf 0 setzen.
     */
    forceZeroSeconds?: boolean;
  },
): Promise<void> {
  if (!session.ticketId) {
    return;
  }
  const actualSeconds = options?.forceZeroSeconds ? 0 : computeActualDurationSeconds(session, reason);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from ${tickets} where ${tickets.id} = ${session.ticketId} for update`);
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, session.ticketId!)).limit(1);
    if (!ticket) {
      return;
    }
    const consumedSeconds = Math.min(ticket.budgetSeconds, ticket.consumedSeconds + actualSeconds);
    const remaining = ticket.budgetSeconds - consumedSeconds;
    const nextState = remaining <= EXHAUSTED_THRESHOLD_SECONDS ? "exhausted" : ticket.state === "active" ? "issued" : ticket.state;
    await tx.update(tickets).set({ consumedSeconds, state: nextState }).where(eq(tickets.id, ticket.id));
    await logTicketEvent(tx, ticket.id, "session_settled", { sessionId: session.id, seconds: actualSeconds, reason });
  });
}

function computeActualDurationSeconds(session: SessionForBilling, reason: "ended" | "expired" | "orphaned"): number {
  if (!session.startedAt) {
    return 0;
  }
  let endMoment: Date;
  if (reason === "expired") {
    endMoment = session.reservedUntil ?? new Date();
  } else if (reason === "orphaned") {
    endMoment = session.lastSeenAt ? new Date(session.lastSeenAt.getTime() + ORPHAN_GRACE_MS) : new Date(session.startedAt.getTime());
  } else {
    endMoment = session.endedAt ?? new Date();
  }
  const seconds = Math.round((endMoment.getTime() - session.startedAt.getTime()) / 1000);
  return Math.max(0, Math.min(session.budgetSeconds, seconds));
}

const ACTIVE_SESSION_STATES: string[] = ["preparing", "connecting", "active"];

/** Sitzungsfelder, die der ElevenLabs-Dauerabgleich (Auftrag E6-03 §2) braucht - ein vollständiges `sessions`-Zeilenobjekt erfüllt das strukturell. */
export interface SessionForReconciliation extends SessionForBilling {
  state: string;
}

export interface ReconcileDurationResult {
  /** true, wenn eine noch aktive (verwaiste) Sitzung durch diesen Webhook beendet wurde. */
  sessionEndedNow: boolean;
  /** Serverseitig geschätzte Dauer vor dem Abgleich (0, falls die Sitzung gerade erst beendet wurde). */
  estimatedSeconds: number;
  /** Tatsächlich auf das Ticket nachgebuchte Differenz (nie negativ, nie gutgeschrieben). */
  deltaSeconds: number;
  /** Auftrag E8-14 §3: `false`, wenn diese Konversation keine Agentenausgabe enthielt - dann bleibt `deltaSeconds` 0 (nicht berechnet). */
  billed: boolean;
}

function reasonForSessionState(state: string): "ended" | "expired" | "orphaned" {
  if (state === "expired") return "expired";
  if (state === "aborted") return "orphaned";
  return "ended";
}

/**
 * Serverseitiger Restzeit-/Dauerabgleich mit dem ElevenLabs-Post-Call-Webhook
 * (Auftrag E6-03 §2, Konzept §5: "Browserangaben allein sind keine verlässliche
 * Grundlage"). Zwei Fälle:
 *
 * 1. Die Sitzung ist noch `preparing`/`connecting`/`active` (Client hat `/end`
 *    nie aufgerufen, Orphan ohne SSE-Verbindung) - wird jetzt mit der
 *    gemeldeten Dauer beendet und wie ein regulärer `/end`-Aufruf abgerechnet.
 * 2. Die Sitzung ist bereits in einem Endzustand - der ursprüngliche Reaper-
 *    Grund lässt sich aus `state` eindeutig zurückgewinnen (`ended`→"ended",
 *    `expired`→"expired", `aborted`→"orphaned"; alle Felder, die
 *    `computeActualDurationSeconds` braucht, ändern sich nach der ersten
 *    Abrechnung nicht mehr), die ursprüngliche Schätzung wird so exakt
 *    reproduziert. Ist die gemeldete Dauer größer, wird nur die Differenz
 *    nachgebucht (nie gutgeschrieben) und `sessions.ended_at` auf den
 *    tatsächlichen Zeitpunkt korrigiert, damit `getMinuteQuotaStatus` (das
 *    direkt `started_at`/`ended_at` summiert) die korrigierten Werte ohne
 *    eigene Sonderlogik übernimmt.
 *
 * `sessions.elevenlabs_duration_secs`/`elevenlabs_cost_credits` werden in
 * beiden Fällen gesetzt, unabhängig davon, ob die Sitzung ein Ticket trägt.
 *
 * Auftrag E8-14 §3 (faire Zeitabrechnung): `hasOutput` kommt vom Aufrufer (`routes/webhooks.ts`,
 * `hasAgentOutput()` auf das Webhook-Transkript) - `false` bedeutet "leeres Transkript bzw. keine
 * Agentennachricht" (Konzept: der PM-Befund einer 31s stummen Verbindung ohne jede TTS-/ASR-
 * Aktivität). Die Sitzung endet/`elevenlabs_duration_secs` wird trotzdem gesetzt (Beobachtbarkeit),
 * nur `settleTicketConsumption`/die Nachbuchung entfällt - das Tages-/Monatslimit
 * (`getMinuteQuotaStatus`) bleibt unberührt, da es unabhängig von `tickets.consumed_seconds`
 * direkt `sessions.started_at`/`ended_at` summiert (Missbrauchsschutz bleibt wirksam).
 */
export async function reconcileElevenLabsDuration(
  db: Db,
  session: SessionForReconciliation,
  reportedDurationSeconds: number,
  costCredits: number | null,
  hasOutput: boolean,
): Promise<ReconcileDurationResult> {
  if (ACTIVE_SESSION_STATES.includes(session.state)) {
    const endedAt = session.startedAt ? new Date(session.startedAt.getTime() + reportedDurationSeconds * 1000) : new Date();
    const updated = await db
      .update(sessions)
      .set({ state: "ended", endedAt, elevenlabsDurationSecs: reportedDurationSeconds, elevenlabsCostCredits: costCredits })
      .where(and(eq(sessions.id, session.id), inArray(sessions.state, ACTIVE_SESSION_STATES)))
      .returning();
    if (updated.length > 0) {
      const { releaseAllReservationsForSession } = await import("./shop.js");
      await releaseAllReservationsForSession(db, session.id);
      if (!hasOutput) {
        if (session.ticketId) {
          await logTicketEvent(db, session.ticketId, "session_not_billed", { sessionId: session.id, reason: "no_agent_output" });
        }
        return { sessionEndedNow: true, estimatedSeconds: 0, deltaSeconds: 0, billed: false };
      }
      await settleTicketConsumption(db, updated[0], "ended");
      const billedSeconds = Math.max(0, Math.min(session.budgetSeconds, Math.round(reportedDurationSeconds)));
      return { sessionEndedNow: true, estimatedSeconds: 0, deltaSeconds: billedSeconds, billed: true };
    }
    // Zwischen Auswahl und Update hat ein anderer Pfad (Reaper, /end) die Sitzung bereits
    // selbst beendet - mit dem jetzt aktuellen Zustand im zweiten Fall weitermachen.
    const [current] = await db.select().from(sessions).where(eq(sessions.id, session.id)).limit(1);
    if (!current) {
      return { sessionEndedNow: false, estimatedSeconds: 0, deltaSeconds: 0, billed: false };
    }
    return reconcileTerminalSession(db, current, reportedDurationSeconds, costCredits, hasOutput);
  }
  return reconcileTerminalSession(db, session, reportedDurationSeconds, costCredits, hasOutput);
}

async function reconcileTerminalSession(
  db: Db,
  session: SessionForReconciliation,
  reportedDurationSeconds: number,
  costCredits: number | null,
  hasOutput: boolean,
): Promise<ReconcileDurationResult> {
  const reason = reasonForSessionState(session.state);
  const estimatedSeconds = computeActualDurationSeconds(session, reason);
  // Auftrag E8-14 §3: ohne Agentenausgabe entfällt jede Nachbuchung dieser Konversation - eine
  // bereits über den normalen /end-Pfad abgerechnete Schätzung bleibt unverändert (kein Rückbuchen).
  const deltaSeconds = hasOutput ? Math.max(0, Math.round(reportedDurationSeconds) - estimatedSeconds) : 0;

  const sessionUpdate: Partial<typeof sessions.$inferInsert> = { elevenlabsDurationSecs: reportedDurationSeconds, elevenlabsCostCredits: costCredits };
  if (deltaSeconds > 0 && session.startedAt) {
    sessionUpdate.endedAt = new Date(session.startedAt.getTime() + reportedDurationSeconds * 1000);
  }
  await db.update(sessions).set(sessionUpdate).where(eq(sessions.id, session.id));

  if (session.ticketId) {
    const ticketId = session.ticketId;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from ${tickets} where ${tickets.id} = ${ticketId} for update`);
      const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
      if (!ticket) {
        return;
      }
      // Nie gutschreiben (Konzept §5): nur eine positive Differenz wird nachgebucht, der
      // Ticketzustand wird höchstens verschärft ("exhausted"), nie wieder geöffnet.
      const consumedSeconds = Math.min(ticket.budgetSeconds, ticket.consumedSeconds + deltaSeconds);
      const remaining = ticket.budgetSeconds - consumedSeconds;
      const nextState = remaining <= EXHAUSTED_THRESHOLD_SECONDS ? "exhausted" : ticket.state;
      await tx.update(tickets).set({ consumedSeconds, state: nextState }).where(eq(tickets.id, ticket.id));
      await logTicketEvent(tx, ticket.id, "duration_reconciled", {
        sessionId: session.id,
        estimatedSeconds,
        reportedSeconds: Math.round(reportedDurationSeconds),
        deltaSeconds,
      });
    });
  }

  return { sessionEndedNow: false, estimatedSeconds, deltaSeconds, billed: hasOutput };
}

/** Periodischer Ticket-Reaper (analog `expireStaleSessions`, lib/events.ts) - reine Zustandspflege, keine Sitzungswirkung. */
export async function expireStaleTickets(db: Db): Promise<number> {
  const now = new Date();
  const rows = await db
    .update(tickets)
    .set({ state: "expired" })
    .where(and(inArray(tickets.state, ["issued", "active"]), lte(tickets.expiresAt, now)))
    .returning({ id: tickets.id });
  return rows.length;
}

export type RevokeSessionConsentResult = { ok: true } | { ok: false; error: "unauthorized" };

/**
 * `POST /api/session/:id/consent` (Auftrag E7-03 §3): Sitzungstoken-authentifiziert,
 * wie die übrigen `/api/session/:id/*`-Routen (`requireActiveSessionById` in
 * `lib/events.ts`) - hier bewusst ohne die `state==="active"`-Einschränkung, weil ein
 * Widerruf auch kurz NACH Gesprächsende noch möglich sein muss (Auftrag §3: "während
 * oder kurz nach dem Gespräch"), solange das Sitzungstoken bekannt ist. Setzt
 * `analysis_consent=false` und löscht sofort alle bereits gespeicherten Daten dieser
 * Sitzung über `purgeSessionData` (alle vier Zielorte, mit Nachweis).
 */
export async function revokeSessionConsent(db: Db, config: Config, sessionId: string, sessionToken: string): Promise<RevokeSessionConsentResult> {
  const [session] = await db.select({ id: sessions.id, sessionTokenHash: sessions.sessionTokenHash, ticketId: sessions.ticketId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session || !safeEqual(session.sessionTokenHash, hashToken(sessionToken))) {
    return { ok: false, error: "unauthorized" };
  }
  await db.update(sessions).set({ analysisConsent: false }).where(eq(sessions.id, sessionId));
  await purgeSessionData(db, config, sessionId, "consent_revoked_session");
  if (session.ticketId) {
    await logTicketEvent(db, session.ticketId, "consent_revoked", { sessionId });
  }
  return { ok: true };
}

export type RevokeTicketConsentResult = { ok: true; sessionsAffected: number } | { ok: false; error: "ticket_invalid" };

/**
 * `POST /api/ticket/consent/revoke` (Auftrag E7-03 §3): Weg für den Fall NACH
 * Sitzungsende (Ticket-Token statt Sitzungstoken) - wirkt auf ALLE Sitzungen dieses
 * Tickets (ein Ticket kann über Szenariowechsel hinweg mehrere Sitzungen mit je eigener
 * Einwilligung haben, Konzept §5), nicht nur die zuletzt aktive.
 */
export async function revokeConsentForTicket(db: Db, config: Config, ticketToken: string): Promise<RevokeTicketConsentResult> {
  const [ticket] = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.ticketTokenHash, hashToken(ticketToken))).limit(1);
  if (!ticket) {
    return { ok: false, error: "ticket_invalid" };
  }
  const affectedSessions = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.ticketId, ticket.id));
  for (const row of affectedSessions) {
    await db.update(sessions).set({ analysisConsent: false }).where(eq(sessions.id, row.id));
    await purgeSessionData(db, config, row.id, "consent_revoked_ticket");
  }
  await logTicketEvent(db, ticket.id, "consent_revoked", { sessionsAffected: affectedSessions.length });
  return { ok: true, sessionsAffected: affectedSessions.length };
}

/** Auftrag E9-01 Teil C1: 30 Tage nach `created_at`, B2 §4. */
const TICKET_EMAIL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Auftrag E9-01 Teil C1: 30 Tage nach `tickets.created_at` wird die E-Mail-Adresse
 * durch einen festen, nicht rückführbaren Wert ersetzt (`deleted:<ticket-id>`) und
 * `request_ip_hash` gelöscht - Ticketzeile, `sessions`, Minutenstatistik bleiben unverändert
 * erhalten (Admin-Übersichten brauchen sie weiter). `kind="test"` (Andreas' Testticket,
 * Platzhalteradresse) ausgenommen. `request_ip_hash IS NOT NULL` markiert "noch nicht
 * anonymisiert" - idempotent, ein zweiter Lauf findet keine Zeilen mehr und ändert nichts.
 * Kein `data_deletion_log`-Eintrag (dessen `session_id` ist NOT NULL und an eine einzelne
 * Sitzung gebunden, ein Ticket kann mehrere/keine Sitzungen haben) - stattdessen ein
 * `ticket_events`-Eintrag je anonymisiertem Ticket, wie beim übrigen Ticket-Audit-Trail.
 */
export async function expireTicketEmails(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - TICKET_EMAIL_RETENTION_MS);
  const rows = await db
    .update(tickets)
    .set({ emailDisplay: sql`'deleted:' || ${tickets.id}`, emailNormalized: sql`'deleted:' || ${tickets.id}`, requestIpHash: null })
    .where(and(eq(tickets.kind, "email"), lte(tickets.createdAt, cutoff), isNotNull(tickets.requestIpHash)))
    .returning({ id: tickets.id });
  for (const row of rows) {
    await logTicketEvent(db, row.id, "email_anonymized", {});
  }
  return rows.length;
}

/**
 * Auftrag E9-01 Teil C2: Admin-Ausnahmen (`ticket_exceptions`, Auftrag E7-01 §4) 30 Tage nach dem
 * jeweiligen `exception_date` löschen - `exception_date` ist ein reines Kalenderdatum
 * (`YYYY-MM-DD`, Europe/Budapest), lexikalischer Vergleich mit dem 30 Tage zurückliegenden
 * Kalenderdatum ist deshalb äquivalent zu einem Datumsvergleich. Kein `data_deletion_log`-Eintrag
 * (keine Sitzung, keine E-Mail-Adresse im Klartext außer der ohnehin adressbezogenen Zeile
 * selbst - die Löschung IST der Nachweis).
 */
export async function expireTicketExceptions(db: Db): Promise<number> {
  const cutoffDate = budapestDateString(new Date(Date.now() - TICKET_EMAIL_RETENTION_MS));
  const deleted = await db.delete(ticketExceptions).where(lte(ticketExceptions.exceptionDate, cutoffDate)).returning({ id: ticketExceptions.id });
  return deleted.length;
}

/** Auftrag E9-04 §A6: 90 Tage nach `tickets.expires_at`. */
const APPLICATION_TICKET_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Auftrag E9-04 §A6: Bewerbercode-Zeilen (`kind="application"`) 90 Tage nach Ablauf vollständig
 * löschen (kein Platzhalter nötig wie bei `expireTicketEmails` - es gibt von vornherein keine
 * echte Adresse, nur einen festen, nie versendeten Platzhalter). `ticket_events` dieser Zeile
 * werden über `onDelete: "cascade"` (schema.ts) automatisch mitgelöscht - deshalb, wie bei
 * `expireTicketExceptions` oben, KEIN `data_deletion_log`-Eintrag: dessen `session_id` ist NOT
 * NULL und an eine einzelne Sitzung gebunden (siehe Kommentar an `dataDeletionLog`,
 * `db/schema.ts`), ein Ticket kann aber mehrere/keine Sitzungen haben - die Sitzungen selbst
 * folgen unverändert den bestehenden Fristen aus E9-01 (`expireRetainedData`), unabhängig vom
 * Ticket.
 */
export async function expireApplicationTickets(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - APPLICATION_TICKET_RETENTION_MS);
  const deleted = await db.delete(tickets).where(and(eq(tickets.kind, "application"), lte(tickets.expiresAt, cutoff))).returning({ id: tickets.id });
  return deleted.length;
}

/** Auftrag E9-04c §A5: 24 Stunden nach `created_at` - die Drosselung selbst braucht nur ein 1h-Fenster (siehe `CODE_ONLY_FAILS_WINDOW_MS` oben), die Zeile ist danach ohne jeden Zweck. */
const TICKET_REDEEM_FAILURE_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Auftrag E9-04c §A5: `ticket_redeem_failures`-Zeilen (gehashte IP, kein Klartext, keine
 * Sitzung) 24 Stunden nach `created_at` löschen. Kein `data_deletion_log`-Eintrag - wie bei
 * `expireTicketExceptions`/`expireApplicationTickets` oben: dessen `session_id` ist NOT NULL und
 * an eine einzelne Sitzung gebunden (siehe Kommentar an `dataDeletionLog`, `db/schema.ts`), eine
 * Drosselungszeile gehört zu keiner Sitzung. Siehe Bericht E9-04c, Abschnitt
 * "Rechtstext-Abgleich"/"Restpunkte" zum wörtlichen Auftragstext dieses Punktes.
 */
export async function expireTicketRedeemFailures(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - TICKET_REDEEM_FAILURE_RETENTION_MS);
  const deleted = await db.delete(ticketRedeemFailures).where(lte(ticketRedeemFailures.createdAt, cutoff)).returning({ id: ticketRedeemFailures.id });
  return deleted.length;
}
