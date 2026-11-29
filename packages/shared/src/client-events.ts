import { z } from "zod";

/**
 * Auftrag E8-14 §1: Lebenszyklus-Marken des Verbindungsaufbaus (Oberfläche -> Backend,
 * fire-and-forget). `first_agent_audio` markiert den SDK-Moduswechsel auf `speaking`
 * (erste hörbare Agentenantwort), `first_agent_message` die erste Textnachricht des Agenten.
 */
export const ClientEventTypeSchema = z.enum([
  "token_received",
  "sdk_start_called",
  "sdk_start_resolved",
  "sdk_connected",
  "first_agent_message",
  "first_agent_audio",
  "sdk_error",
  "sdk_disconnected",
  "watchdog_fired",
  "reconnect_started",
  "reconnect_succeeded",
  "reconnect_failed",
  // Auftrag E12-01 §3: Verbindung endet, bevor jemals eine Agentenausgabe eintraf (z. B.
  // ElevenLabs-Guthaben erschöpft, `quota_exceeded`/Code 3000) - löst die Besuchermeldung aus
  // und sorgt dafür, dass keine Ticketminuten abgezogen werden (siehe `lib/tickets.ts`).
  "start_failed",
]);
export type ClientEventType = z.infer<typeof ClientEventTypeSchema>;

export const ClientEventSchema = z.object({
  type: ClientEventTypeSchema,
  /** Client-Zeitstempel (Gerätezeit), ISO 8601. */
  clientTimestamp: z.string().datetime(),
  /** Millisekunden seit `token_received` dieser Sitzung; 0 für die `token_received`-Marke selbst. */
  msSinceTokenReceived: z.number().int().min(0).max(600_000),
  /** Kurze, bereits clientseitig gekürzte technische Meldung (z. B. SDK-Fehlertext/Trennungsgrund/Watchdog-Stufe) - nie personenbezogen. */
  detail: z.string().trim().min(1).max(200).optional(),
});
export type ClientEvent = z.infer<typeof ClientEventSchema>;

/**
 * `POST /api/session/:id/client-events` (Auftrag E8-14 §1). `sessionToken` ist ein Fallback
 * für `navigator.sendBeacon` beim Seitenverlassen (kann keinen `Authorization`-Header setzen) -
 * ein vorhandener `Authorization: Bearer`-Header hat immer Vorrang, analog dem `?token=`-Fallback
 * von `GET /api/session/:id/events`.
 */
export const ClientEventsRequestSchema = z.object({
  events: z.array(ClientEventSchema).min(1).max(10),
  sessionToken: z.string().min(1).optional(),
});
export type ClientEventsRequest = z.infer<typeof ClientEventsRequestSchema>;
