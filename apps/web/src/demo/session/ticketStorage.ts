/**
 * Ticket-Ablage in `sessionStorage` (Auftrag E6-02 §1), bewusst unter einem
 * eigenen Schlüssel getrennt vom Sitzungstoken (`simeas.demo.shop.session`,
 * `real/RealSessionContext.tsx`) - ein Ticket überlebt einen Szenariowechsel
 * (mehrere Sitzungen), ein Sitzungstoken nicht.
 */
const TICKET_STORAGE_KEY = "simeas.demo.ticket";

/** Restbudget unterhalb dieser Schwelle gilt als aufgebraucht (gespiegelt aus `apps/api/src/lib/tickets.ts`, Auftrag E6-01 §5). */
export const TICKET_EXHAUSTED_THRESHOLD_SECONDS = 30;

export interface StoredTicket {
  ticketToken: string;
  expiresAt: string;
  budgetRemainingSeconds: number;
}

export function readStoredTicket(): StoredTicket | null {
  try {
    const raw = sessionStorage.getItem(TICKET_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const candidate = parsed as Partial<StoredTicket> | null;
    if (
      typeof candidate?.ticketToken === "string" &&
      typeof candidate?.expiresAt === "string" &&
      typeof candidate?.budgetRemainingSeconds === "number"
    ) {
      return { ticketToken: candidate.ticketToken, expiresAt: candidate.expiresAt, budgetRemainingSeconds: candidate.budgetRemainingSeconds };
    }
  } catch {
    // Ungültiger/gelöschter Inhalt - wie "kein gespeichertes Ticket" behandeln.
  }
  return null;
}

export function writeStoredTicket(ticket: StoredTicket | null): void {
  if (ticket) {
    sessionStorage.setItem(TICKET_STORAGE_KEY, JSON.stringify(ticket));
  } else {
    sessionStorage.removeItem(TICKET_STORAGE_KEY);
  }
}

/**
 * Clientseitige Nutzbarkeitsprüfung (Auftrag E6-02 §2: "bei bereits gültigem
 * Ticket in sessionStorage direkt Schritt 3"). Rein optimistisch/lokal - der
 * Server bleibt die maßgebliche Quelle (`GET /api/ticket/status`,
 * `POST /api/session/start`); diese Prüfung vermeidet nur einen sichtbar
 * falschen Zwischenzustand vor dem ersten Netzwerk-Abgleich.
 */
export function isTicketUsable(ticket: StoredTicket, now: Date = new Date()): boolean {
  return new Date(ticket.expiresAt) > now && ticket.budgetRemainingSeconds > TICKET_EXHAUSTED_THRESHOLD_SECONDS;
}
