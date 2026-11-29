import nodemailer from "nodemailer";
import type { Language } from "@simeas/shared";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { eq } from "drizzle-orm";
import { ticketEvents, tickets } from "../db/schema.js";
import { localeFor } from "./i18n/dates.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Kleinste gemeinsame Schnittstelle, die sowohl der echte SMTP-Transport als auch Test-Stubs erfüllen (Auftrag E6-01 §3/§7). */
export interface MailTransport {
  sendMail(message: MailMessage): Promise<{ messageId?: string }>;
}

/**
 * SMTP-Transport (ADR-003: mailbox.org, Nodemailer). `secure: true` nur bei
 * Port 465 (implizites TLS); auf allen anderen Ports (z. B. 587) handelt
 * Nodemailer STARTTLS selbst aus. `null`, wenn SMTP nicht vollständig
 * konfiguriert ist (z. B. lokale Entwicklung ohne Mailversand).
 */
export function createSmtpTransport(config: Config): MailTransport | null {
  if (!config.SMTP_HOST || !config.SMTP_PORT || !config.SMTP_USER || !config.SMTP_PASS) {
    return null;
  }
  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
  });
  return {
    async sendMail(message) {
      const info = await transporter.sendMail({
        from: `"${config.MAIL_FROM_NAME}" <${config.MAIL_FROM}>`,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return { messageId: info.messageId };
    },
  };
}

/** Selbsttest-Transport (Auftrag E6-01 §8): sendet nichts, meldet sofort Erfolg. Der Code verlässt den Selbsttest-Antwortkörper, nie eine echte Mail. */
export function createDryTransport(): MailTransport {
  return {
    async sendMail() {
      return { messageId: "dry" };
    },
  };
}

function formatBudapest(instant: Date, lang: Language): string {
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: "Europe/Budapest",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(instant);
}

export interface TicketMailContent {
  to: string;
  code: string;
  expiresAt: Date;
  /** Auftrag E10-02a (PM-Entscheidung), Ungarisch E11-02a §3: Sprache der Ticketanforderung (`tickets.language`). Fehlt der Wert, gilt Deutsch. */
  language?: Language;
}

/**
 * Text- und HTML-Variante der Ticket-Mail (Auftrag E6-01 §3): kein externes Bild, keine
 * Tracking-Links. Auftrag E10-02a (PM-Entscheidung)/E11-02a §3: `language` wählt zwischen der
 * deutschen (unverändert), einer englischen und einer ungarischen Fassung - Einstiegslink
 * `/en/demo`/`/hu/demo` statt `/demo`, Fußzeile mit Verweis auf `/en/privacy`/`/hu/adatvedelem`
 * statt `/rechtliches` (PM-Vorgabe, bewusst die spezifische Datenschutz-Unterseite statt der
 * deutschen Gesamt-Rechtlichtes-Seite). Ungarischer Wortlaut aus `Docs/Ungarisch-Entwurf/
 * mailtexte-hu.md` (Auftrag E11-00a) - Zeitzonen-Bezeichner in der ungarischen Fassung laut
 * PM-Entscheidung vom 03.10.2026 (`Docs/Ungarisch-Entwurf/LISTE.md` §5) als "(közép-európai idő)"
 * statt "(Europa/Budapest)" (deutsche/englische Fassung unverändert).
 */
export function renderTicketMail(config: Config, content: TicketMailContent): MailMessage {
  if (content.language === "hu") {
    const validUntil = formatBudapest(content.expiresAt, "hu");
    const entryUrl = new URL("/hu/demo", config.PUBLIC_BASE_URL).toString();
    const subject = "Az Ön SIMEAS-demóhoz való hozzáférése";
    const text = [
      `Az Ön hozzáférési kódja a SIMEAS-demóhoz: ${content.code}`,
      `Érvényes eddig: ${validUntil} (közép-európai idő)`,
      `Belépés: ${entryUrl}`,
      "",
      "A teljes beszélgetési keret 15 perc, a szcenáriók összességére vonatkoztatva.",
      "",
      "Adatvédelem: Az Ön e-mail-címét kizárólag ehhez a hozzáférési kódhoz használjuk – nincs reklám, nincs továbbadás –, és legkésőbb a kiállítástól számított 30 nap múlva töröljük. Ha nem Ön kérte ezt a kódot, figyelmen kívül hagyhatja ezt az e-mailt. Szolgáltató és adatvédelmi tájékoztató: https://simeas.org/hu/adatvedelem",
    ].join("\n");
    const html = [
      `<p>Az Ön hozzáférési kódja a SIMEAS-demóhoz: <strong>${escapeHtml(content.code)}</strong></p>`,
      `<p>Érvényes eddig: ${escapeHtml(validUntil)} (közép-európai idő)</p>`,
      `<p>Belépés: <a href="${escapeHtml(entryUrl)}">${escapeHtml(entryUrl)}</a></p>`,
      "<p>A teljes beszélgetési keret 15 perc, a szcenáriók összességére vonatkoztatva.</p>",
      '<p>Adatvédelem: Az Ön e-mail-címét kizárólag ehhez a hozzáférési kódhoz használjuk – nincs reklám, nincs továbbadás –, és legkésőbb a kiállítástól számított 30 nap múlva töröljük. Ha nem Ön kérte ezt a kódot, figyelmen kívül hagyhatja ezt az e-mailt. Szolgáltató és adatvédelmi tájékoztató: <a href="https://simeas.org/hu/adatvedelem">https://simeas.org/hu/adatvedelem</a></p>',
    ].join("\n");
    return { to: content.to, subject, text, html };
  }

  if (content.language === "en") {
    const validUntil = formatBudapest(content.expiresAt, "en");
    const entryUrl = new URL("/en/demo", config.PUBLIC_BASE_URL).toString();
    const subject = "Your SIMEAS demo access";
    const text = [
      `Your access code for the SIMEAS demo: ${content.code}`,
      `Valid until: ${validUntil} (Europe/Budapest)`,
      `Start here: ${entryUrl}`,
      "",
      "The total conversation budget is 15 minutes, across all scenarios.",
      "",
      // Auftrag E9-01 Teil B (B4.7)/E10-02a: feste Produktivadresse, wie in der deutschen Fassung.
      "Privacy: your email address is used only for this access code - no advertising, no sharing with third parties - and is deleted at the latest 30 days after issue. If you did not request a code, you can ignore this email. Provider and privacy policy: https://simeas.org/en/privacy",
    ].join("\n");
    const html = [
      `<p>Your access code for the SIMEAS demo: <strong>${escapeHtml(content.code)}</strong></p>`,
      `<p>Valid until: ${escapeHtml(validUntil)} (Europe/Budapest)</p>`,
      `<p>Start here: <a href="${escapeHtml(entryUrl)}">${escapeHtml(entryUrl)}</a></p>`,
      "<p>The total conversation budget is 15 minutes, across all scenarios.</p>",
      '<p>Privacy: your email address is used only for this access code - no advertising, no sharing with third parties - and is deleted at the latest 30 days after issue. If you did not request a code, you can ignore this email. Provider and privacy policy: <a href="https://simeas.org/en/privacy">https://simeas.org/en/privacy</a></p>',
    ].join("\n");
    return { to: content.to, subject, text, html };
  }

  const validUntil = formatBudapest(content.expiresAt, "de");
  const entryUrl = new URL("/demo", config.PUBLIC_BASE_URL).toString();
  const subject = "Ihr SIMEAS-Demo-Zugang";
  const text = [
    `Ihr Zugangscode für die SIMEAS-Demo: ${content.code}`,
    `Gültig bis: ${validUntil} (Europa/Budapest)`,
    `Einstieg: ${entryUrl}`,
    "",
    "Das Gesamtgesprächsbudget beträgt 15 Minuten, auch über mehrere Szenarien hinweg.",
    "",
    // Auftrag E9-01 Teil B (B4.7): Link ist in beiden Umgebungen (prod/test) die feste
    // Produktivadresse - die Rechtstexte gelten unabhängig davon, über welche Umgebung die Mail
    // versendet wurde (kein eigenes Rechtsseiten-Set für test.simeas.org).
    "Datenschutz: Ihre E-Mail-Adresse wird nur für diesen Zugangscode verwendet – keine Werbung, keine Weitergabe – und spätestens 30 Tage nach Ausstellung gelöscht. Wenn Sie keinen Code angefordert haben, können Sie diese E-Mail ignorieren. Anbieter und Datenschutzerklärung: https://simeas.org/rechtliches",
  ].join("\n");
  const html = [
    `<p>Ihr Zugangscode für die SIMEAS-Demo: <strong>${escapeHtml(content.code)}</strong></p>`,
    `<p>Gültig bis: ${escapeHtml(validUntil)} (Europa/Budapest)</p>`,
    `<p>Einstieg: <a href="${escapeHtml(entryUrl)}">${escapeHtml(entryUrl)}</a></p>`,
    "<p>Das Gesamtgesprächsbudget beträgt 15 Minuten, auch über mehrere Szenarien hinweg.</p>",
    '<p>Datenschutz: Ihre E-Mail-Adresse wird nur für diesen Zugangscode verwendet – keine Werbung, keine Weitergabe – und spätestens 30 Tage nach Ausstellung gelöscht. Wenn Sie keinen Code angefordert haben, können Sie diese E-Mail ignorieren. Anbieter und Datenschutzerklärung: <a href="https://simeas.org/rechtliches">https://simeas.org/rechtliches</a></p>',
  ].join("\n");
  return { to: content.to, subject, text, html };
}

export interface CreditsAlertMailInput {
  to: string;
  status: "warn" | "blocked";
  percentRemaining: number | null;
  remainingCredits: number | null;
  tier: string | null;
}

/**
 * Auftrag E12-01 §4: Betriebswarnung an `OPS_ALERT_EMAIL`, immer deutsch (Admin bleibt deutsch) -
 * kein Rechtstext/keine Besuchersprache nötig, anders als `renderTicketMail`.
 */
export function renderCreditsAlertMail(config: Config, input: CreditsAlertMailInput): MailMessage {
  const subject = input.status === "blocked" ? "SIMEAS: ElevenLabs-Guthaben erschöpft - Gespräche gesperrt" : "SIMEAS: ElevenLabs-Guthaben wird knapp";
  const pct = input.percentRemaining !== null ? `${input.percentRemaining.toFixed(1)} %` : "unbekannt";
  const remaining = input.remainingCredits !== null ? String(input.remainingCredits) : "unbekannt";
  const adminUrl = new URL("/admin", config.PUBLIC_BASE_URL).toString();
  const lines = [
    input.status === "blocked"
      ? "Das ElevenLabs-Guthaben ist unter die Sperrschwelle gefallen - neue Gespräche werden derzeit mit einer Besuchermeldung abgelehnt."
      : "Das ElevenLabs-Guthaben nähert sich der Warnschwelle.",
    `Verbleibend: ${remaining} Credits (${pct})`,
    input.tier ? `Tarif: ${input.tier}` : null,
    `Admin-Dashboard: ${adminUrl}`,
  ].filter((line): line is string => line !== null);
  return { to: input.to, subject, text: lines.join("\n"), html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n") };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

export interface OpsAlertMailInput {
  to: string;
  env: string;
  transitions: ReadonlyArray<{ key: string; status: string; message: string; previousStatus: string | null; reason: string }>;
}

/**
 * Auftrag E12-04c §3: Betriebswarnung an `OPS_ALERT_EMAIL` für die neue Überwachung
 * (Backup/Wiederherstellungstest/Health/Postgres/n8n/Platz/Zertifikate/Guthaben), immer
 * deutsch - analog zu `renderCreditsAlertMail` oben, aber für mehrere Prüfpunkte je Mail
 * (eine Entprellungsrunde kann mehrere Zustandswechsel gleichzeitig melden).
 */
export function renderOpsAlertMail(input: OpsAlertMailInput): MailMessage {
  const anyCrit = input.transitions.some((t) => t.status === "crit");
  const subject = `SIMEAS (${input.env}): Betriebsalarm${anyCrit ? " - kritisch" : ""} (${input.transitions.map((t) => t.key).join(", ")})`;
  const lines = [
    `Umgebung: ${input.env}`,
    ...input.transitions.map((t) => {
      const from = t.previousStatus ?? "unbekannt";
      const repeat = t.reason === "repeat_crit" ? " (Wiederholung, weiterhin kritisch)" : "";
      return `${t.key}: ${from} -> ${t.status}${repeat} - ${t.message}`;
    }),
  ];
  return { to: input.to, subject, text: lines.join("\n"), html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n") };
}

/** "Retry 3x exponentiell" (Auftrag E6-01 §3): 1 Erstversuch + 3 Wiederholungen, Wartezeit verdreifacht sich je Versuch. */
export const DEFAULT_MAIL_RETRY_DELAYS_MS = [2_000, 6_000, 18_000];

/** Reine Retry-Hilfsfunktion, unabhängig von Datenbank/Ticket testbar. Wirft den letzten Fehler, wenn auch der letzte Versuch scheitert. */
export async function retryAsync<T>(fn: (attempt: number) => Promise<T>, delaysMs: number[] = DEFAULT_MAIL_RETRY_DELAYS_MS): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt < delaysMs.length) {
        await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
      }
    }
  }
  throw lastError;
}

export interface QueueTicketMailInput {
  ticketId: string;
  to: string;
  code: string;
  expiresAt: Date;
  /** Auftrag E10-02a, Ungarisch E11-02a §3: Sprache der Ticketanforderung, wird 1:1 an `renderTicketMail` gereicht. */
  language?: Language;
}

/**
 * Sendet die Ticket-Mail asynchron mit Retry und protokolliert das Ergebnis
 * auf `tickets.mail_state`/`mail_error` sowie als `ticket_events` (Auftrag
 * E6-01 §3). Wird vom Routenhandler NICHT awaited (Versand läuft nach der
 * 202-Antwort weiter) und läuft hier synchron/awaitbar, damit Tests das
 * Ergebnis deterministisch prüfen können, ohne auf die HTTP-Antwort warten
 * zu müssen.
 */
export async function queueTicketMailDelivery(
  db: Db,
  transport: MailTransport,
  config: Config,
  input: QueueTicketMailInput,
  delaysMs: number[] = DEFAULT_MAIL_RETRY_DELAYS_MS,
): Promise<void> {
  const message = renderTicketMail(config, { to: input.to, code: input.code, expiresAt: input.expiresAt, language: input.language });
  try {
    await retryAsync(() => transport.sendMail(message), delaysMs);
    await db.update(tickets).set({ mailState: "sent", mailError: null }).where(eq(tickets.id, input.ticketId));
    await db.insert(ticketEvents).values({ ticketId: input.ticketId, type: "mail_sent", detail: {} });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await db.update(tickets).set({ mailState: "failed", mailError: detail.slice(0, 300) }).where(eq(tickets.id, input.ticketId));
    await db.insert(ticketEvents).values({ ticketId: input.ticketId, type: "mail_failed", detail: { error: detail.slice(0, 300) } });
  }
}
