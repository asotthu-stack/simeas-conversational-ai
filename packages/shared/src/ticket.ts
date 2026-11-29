import { z } from "zod";
import { ReleasedWebLanguageSchema } from "./language.js";

/**
 * Vertragstypen für das E-Mail-Ticketsystem (Auftrag E6-01, Konzept §5).
 * `state` folgt der Spaltendefinition in `apps/api/src/db/schema.ts`.
 */
export const TicketStateSchema = z.enum(["issued", "active", "exhausted", "expired", "blocked"]);
export type TicketState = z.infer<typeof TicketStateSchema>;

/**
 * Auftrag E8-10b §2 (Testticket für den Betreiber) / E9-04 §A (Bewerbercode): `email` ist der
 * reguläre, per `POST /api/ticket/request` versandte Weg; `test` ist ein vom Inhaber ohne
 * E-Mail-Versand ausgestelltes Ticket (`POST /api/admin/tickets/test`); `application` ist ein
 * persönlicher Zugangscode für eine Bewerbung (`POST /api/admin/tickets/application`, ebenfalls
 * nur `owner`). Alle drei sind technisch derselbe Einlöse-/Sitzungsstartweg; `test`/`application`
 * sind von den Tageskontingenten ausgenommen.
 */
export const TicketKindSchema = z.enum(["email", "test", "application"]);
export type TicketKind = z.infer<typeof TicketKindSchema>;

/** `POST /api/ticket/request` (Auftrag E6-01 §2, Sprache ergänzt in E10-02a). */
export const TicketRequestSchema = z.object({
  email: z.string().trim().min(3).max(254),
  scenario: z.literal("shop").optional(),
  /** Sprache der Anfrage (Websprache, auf der das Formular ausgefüllt wurde) - steuert `tickets.language`/die Mailsprache. Fehlt der Wert, gilt Deutsch. */
  language: ReleasedWebLanguageSchema.optional(),
});
export type TicketRequest = z.infer<typeof TicketRequestSchema>;

/** Immer `202`, unabhängig vom internen Zustand (Enumeration-Schutz, Auftrag E6-01 §2). */
export const TicketRequestResponseSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
});
export type TicketRequestResponse = z.infer<typeof TicketRequestResponseSchema>;

/** `POST /api/ticket/redeem` (Auftrag E6-01 §4). */
export const TicketRedeemRequestSchema = z.object({
  email: z.string().trim().min(3).max(254),
  code: z.string().trim().min(1).max(16),
});
export type TicketRedeemRequest = z.infer<typeof TicketRedeemRequestSchema>;

export const TicketRedeemResponseSchema = z.object({
  ticketToken: z.string(),
  budgetRemainingSeconds: z.number().int().nonnegative(),
  expiresAt: z.string(),
});
export type TicketRedeemResponse = z.infer<typeof TicketRedeemResponseSchema>;

/**
 * `GET /api/ticket/status` (Bearer ticketToken, Auftrag E6-02 §3: kleine,
 * begründete Backend-Ergänzung - der E6-01-Vertrag liefert sonst keinen Weg,
 * das Restbudget eines Tickets nach Sitzungsende ohne erneutes Einlösen
 * abzufragen). `budgetRemainingSeconds` ist `0`, sobald der Zustand kein
 * neuer Start mehr zulässt (`exhausted`/`expired`/`blocked`).
 */
export const TicketStatusResponseSchema = z.object({
  state: TicketStateSchema,
  budgetRemainingSeconds: z.number().int().nonnegative(),
  expiresAt: z.string(),
});
export type TicketStatusResponse = z.infer<typeof TicketStatusResponseSchema>;
