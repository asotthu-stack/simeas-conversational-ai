import { eq, lte } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { sessionEvents, toolCalls } from "../db/schema.js";

/**
 * Auftrag E9-01 Teil C4: B2 §5b verspricht für die vom Assistenten ausgelösten Aktionen
 * ("Schrittprotokolle" = `session_events`/`tool_calls`) spätestens 30 Tage nach Gesprächsende.
 * Fest verdrahtet (nicht `config.RETENTION_DAYS`, das ist die konsentabhängige
 * Transkript-/Werkzeugprotokoll-Frist aus E7-03/ADR-007) - diese Frist gilt unabhängig von der
 * Qualitätsanalyse-Einwilligung, für alle Sitzungen gleich.
 */
export const STEP_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** `deleteAfter` für einen neu geschriebenen `session_events`/`tool_calls`-Eintrag (siehe schema.ts-Kommentar: nie später als Sitzungsende + 30 Tage). */
export function computeStepLogDeleteAfter(reference: Date = new Date()): Date {
  return new Date(reference.getTime() + STEP_LOG_RETENTION_MS);
}

/** Periodischer Fristenlauf (Auftrag E9-01 Teil C4, analog `expireSessionClientEvents`). */
export async function expireSessionEvents(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(sessionEvents).where(lte(sessionEvents.deleteAfter, now)).returning({ id: sessionEvents.id });
  return deleted.length;
}

/** Periodischer Fristenlauf für `tool_calls` (Auftrag E9-01 Teil C4). */
export async function expireToolCalls(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(toolCalls).where(lte(toolCalls.deleteAfter, now)).returning({ id: toolCalls.id });
  return deleted.length;
}

/** Sofortlöschung im Rahmen von `purgeSessionData` (Auftrag E9-01 Teil C4: Widerruf/Admin-Löschung muss auch die Schrittprotokolle sofort mitlöschen). */
export async function purgeStepLogsForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const deletedEvents = await db.delete(sessionEvents).where(eq(sessionEvents.sessionId, sessionId)).returning({ id: sessionEvents.id });
  const deletedToolCalls = await db.delete(toolCalls).where(eq(toolCalls.sessionId, sessionId)).returning({ id: toolCalls.id });
  return deletedEvents.length + deletedToolCalls.length;
}
