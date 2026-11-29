import type { FastifyInstance } from "fastify";
import { ReleasedWebLanguageSchema, TicketTermsVersionSchema } from "@simeas/shared";
import { z } from "zod";
import { errorBody } from "../lib/errors.js";
import { createSmtpTransport, queueTicketMailDelivery, type MailTransport } from "../lib/mail.js";
import { getTicketStatusByToken, isValidEmailSyntax, redeemTicket, requestTicket, revokeConsentForTicket } from "../lib/tickets.js";
import type { RouteDeps } from "./session.js";

// Auftrag E9-01 Teil B (B4.3): Pflicht-Bestätigung ("mindestens 16 Jahre alt, Hinweise zur
// Demo-Nutzung gelesen") - ohne `true` lehnt die Route mit 400 `bad_request` ab, bevor irgendein
// Kontingent/eine Wartungsprüfung läuft. Testtickets (`kind="test"`) durchlaufen diese Route nicht
// (eigener Weg `POST /api/admin/tickets/test`) und sind davon unberührt.
// Auftrag E10-01c Teil C2: `termsVersion` ist die Version der gerade angezeigten Sprachfassung
// (`TICKET_TERMS_VERSION_BY_LOCALE` in `apps/web/src/demo/session/api.ts`) - `TicketTermsVersionSchema`
// lässt nur die bekannten Werte zu (kein Vertrauen in eine freie Zeichenkette vom Client).
// Auftrag E10-02a (PM-Entscheidung): `language` ist die Websprache der Seite, auf der das
// Formular ausgefüllt wurde - steuert `tickets.language`/die Mailsprache. Fehlt der Wert (ältere
// Aufrufer), gilt Deutsch.
const TicketRequestBodySchema = z.object({
  email: z.string().min(1).max(254),
  scenario: z.literal("shop").optional(),
  acceptTerms: z.literal(true),
  termsVersion: TicketTermsVersionSchema.optional(),
  language: ReleasedWebLanguageSchema.default("de"),
});

// Auftrag E8-10d §1: email optional - fehlt/leer beim Testticket-Weg (kein Besucher kennt die
// interne Platzhalteradresse); mit E-Mail bleibt das Verhalten unverändert (E-Mail-Tickets).
const TicketRedeemBodySchema = z.object({
  email: z.string().max(254).optional(),
  code: z.string().min(1).max(16),
});

export interface TicketRouteDeps extends RouteDeps {
  /** Für Tests: ersetzt den echten SMTP-Transport durch einen Stub (Auftrag E6-01 §7). Ohne Override der reale SMTP-Transport aus der Konfiguration. */
  mailTransport?: MailTransport;
}

const GENERIC_REQUEST_MESSAGE = "Falls die Adresse gültig ist und noch Kontingent verfügbar ist, erhalten Sie in Kürze eine E-Mail mit dem Zugangscode.";

export function registerTicketRoutes(app: FastifyInstance, { config, db, mailTransport }: TicketRouteDeps): void {
  const transport = mailTransport ?? createSmtpTransport(config);

  // Auftrag E6-01 §2: immer 202, unabhängig vom internen Zustand (Enumeration-Schutz) -
  // außer bei formalem Fehler (400) oder Wartung/Kapazität erschöpft (503).
  app.post("/api/ticket/request", async (request, reply) => {
    if (!config.TICKET_PEPPER) {
      reply.status(503).send(errorBody("not_configured", "Ticketsystem nicht konfiguriert."));
      return;
    }
    const parsed = TicketRequestBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const { email, termsVersion, language } = parsed.data;
    if (!isValidEmailSyntax(email)) {
      reply.status(400).send(errorBody("bad_request", "Ungültige E-Mail-Adresse."));
      return;
    }

    const outcome = await requestTicket(db, config, { emailRaw: email, ip: request.ip, termsAcceptedAt: new Date(), termsVersion, language });
    if (outcome.kind === "maintenance") {
      reply.status(503).send(errorBody("maintenance", "Wartungsmodus aktiv, bitte später erneut versuchen."));
      return;
    }
    if (outcome.kind === "capacity") {
      reply.status(503).send(errorBody("capacity", "Kapazität derzeit erschöpft, bitte später erneut versuchen."));
      return;
    }

    if (outcome.kind === "issued" || outcome.kind === "resent") {
      if (transport) {
        void queueTicketMailDelivery(db, transport, config, {
          ticketId: outcome.ticketId,
          to: email,
          code: outcome.code,
          expiresAt: outcome.expiresAt,
          language: outcome.language,
        }).catch((error: unknown) => {
          request.log.error({ detail: error instanceof Error ? error.message : String(error) }, "Ticket-Mailversand fehlgeschlagen");
        });
      } else {
        request.log.warn("SMTP nicht konfiguriert - Ticket-Mail nicht gesendet.");
      }
    }
    // outcome.kind === "dropped": stiller Nicht-Effekt (Wegwerf-Domain, IP-Rate,
    // Tages-/Neuversandkontingent) - dieselbe 202-Antwort wie im Erfolgsfall.

    reply.status(202).send({ ok: true, message: GENERIC_REQUEST_MESSAGE });
  });

  app.post("/api/ticket/redeem", async (request, reply) => {
    if (!config.TICKET_PEPPER) {
      reply.status(503).send(errorBody("not_configured", "Ticketsystem nicht konfiguriert."));
      return;
    }
    const parsed = TicketRedeemBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }

    const outcome = await redeemTicket(db, config, { emailRaw: parsed.data.email?.trim() || undefined, code: parsed.data.code, ip: request.ip });
    if (outcome.kind === "invalid_code") {
      reply.status(401).send(errorBody("invalid_code", "Code oder E-Mail-Adresse ungültig."));
      return;
    }
    if (outcome.kind === "expired") {
      reply.status(410).send(errorBody("ticket_expired", "Dieses Ticket ist abgelaufen."));
      return;
    }
    if (outcome.kind === "blocked") {
      reply.status(429).send(errorBody("too_many_attempts", "Zu viele Fehlversuche - Ticket gesperrt."));
      return;
    }

    reply.send({
      ticketToken: outcome.ticketToken,
      budgetRemainingSeconds: outcome.budgetRemainingSeconds,
      expiresAt: outcome.expiresAt.toISOString(),
    });
  });

  // Auftrag E6-02 §3: kleine, begründete Ergänzung - die SPA muss das
  // Ticket-Restbudget nach Sitzungsende (Szenariowechsel) anzeigen können,
  // ohne den Code erneut einzulösen; der E6-01-Vertrag liefert dafür sonst
  // keinen Weg.
  app.get("/api/ticket/status", async (request, reply) => {
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Ticket-Token fehlt."));
      return;
    }
    const status = await getTicketStatusByToken(db, token);
    if (!status) {
      reply.status(401).send(errorBody("ticket_invalid", "Ticket-Token ungültig."));
      return;
    }
    reply.send({
      state: status.state,
      budgetRemainingSeconds: status.budgetRemainingSeconds,
      expiresAt: status.expiresAt.toISOString(),
    });
  });

  // Auftrag E7-03 §3: Widerrufsweg NACH Sitzungsende (Ticket-Token statt Sitzungstoken,
  // analog GET /api/ticket/status oben) - wirkt auf alle Sitzungen dieses Tickets.
  app.post("/api/ticket/consent/revoke", async (request, reply) => {
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Ticket-Token fehlt."));
      return;
    }
    const result = await revokeConsentForTicket(db, config, token);
    if (!result.ok) {
      reply.status(401).send(errorBody("ticket_invalid", "Ticket-Token ungültig."));
      return;
    }
    reply.send({ ok: true, sessionsAffected: result.sessionsAffected });
  });
}
