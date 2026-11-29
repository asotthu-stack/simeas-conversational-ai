import type { ClientEventType } from "@simeas/shared";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { sessionClientEvents } from "../db/schema.js";

/** Auftrag E8-14 §1: höchstens 30 gespeicherte Verbindungsereignisse je Sitzung (Missbrauchsschutz, zusätzlich zur globalen Ratenbegrenzung). */
export const MAX_CLIENT_EVENTS_PER_SESSION = 30;

/** Wie `demo_role_instances` (lib/roles.ts): synthetische Betriebsdaten, keine Einwilligung nötig - 24h nach Sitzungsende. */
const CLIENT_EVENT_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface IncomingClientEvent {
  type: ClientEventType;
  clientTimestamp: Date;
  msSinceTokenReceived: number;
  detail?: string | null;
}

export interface RecordClientEventsResult {
  stored: number;
  skipped: number;
}

/**
 * Speichert Verbindungs-Telemetrie fire-and-forget (Auftrag E8-14 §1). Deckelt hart bei
 * `MAX_CLIENT_EVENTS_PER_SESSION` je Sitzung - weitere Ereignisse werden still verworfen
 * (`skipped`, kein Fehler): das Senden darf das Gespräch nie blockieren/scheitern lassen.
 * `deleteAfter` startet großzügig am Budgetende + 24h (analog `demo_role_instances`) und wird
 * beim tatsächlichen Sitzungsende über `tightenClientEventRetention` verkürzt.
 */
export async function recordClientEvents(db: Db, session: { id: string; reservedUntil: Date | null }, events: IncomingClientEvent[]): Promise<RecordClientEventsResult> {
  if (events.length === 0) {
    return { stored: 0, skipped: 0 };
  }
  return db.transaction(async (tx) => {
    const [{ count }] = await tx.select({ count: sql<number>`count(*)` }).from(sessionClientEvents).where(eq(sessionClientEvents.sessionId, session.id));
    const capacity = Math.max(0, MAX_CLIENT_EVENTS_PER_SESSION - Number(count));
    const toStore = events.slice(0, capacity);
    if (toStore.length > 0) {
      const budgetEnd = session.reservedUntil ?? new Date(Date.now() + CLIENT_EVENT_RETENTION_MS);
      const deleteAfter = new Date(budgetEnd.getTime() + CLIENT_EVENT_RETENTION_MS);
      await tx.insert(sessionClientEvents).values(
        toStore.map((event) => ({
          sessionId: session.id,
          type: event.type,
          clientTimestamp: event.clientTimestamp,
          msSinceTokenReceived: event.msSinceTokenReceived,
          detail: event.detail ?? null,
          deleteAfter,
        })),
      );
    }
    return { stored: toStore.length, skipped: events.length - toStore.length };
  });
}

/** Verkürzt `delete_after` auf das tatsächliche Sitzungsende + 24h (analog `tightenRoleInstanceRetention`, lib/roles.ts). */
export async function tightenClientEventRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + CLIENT_EVENT_RETENTION_MS);
  await db
    .update(sessionClientEvents)
    .set({ deleteAfter })
    .where(and(eq(sessionClientEvents.sessionId, sessionId), gt(sessionClientEvents.deleteAfter, deleteAfter)));
}

/** Periodischer Fristenlauf (Auftrag E8-14 §1, analog `expireRoleInstances`, lib/roles.ts). */
export async function expireSessionClientEvents(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(sessionClientEvents).where(lte(sessionClientEvents.deleteAfter, now)).returning({ id: sessionClientEvents.id });
  return deleted.length;
}

/** Sofortlöschung im Rahmen von `purgeSessionData` (Auftrag E8-14 §1: "Widerruf der Löschkette"). */
export async function purgeClientEventsForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const deleted = await db.delete(sessionClientEvents).where(eq(sessionClientEvents.sessionId, sessionId)).returning({ id: sessionClientEvents.id });
  return deleted.length;
}
