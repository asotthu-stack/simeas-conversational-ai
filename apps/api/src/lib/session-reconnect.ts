import type { Language, ScenarioId } from "@simeas/shared";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Db, DbOrTx } from "../db/client.js";
import { sessionReconnectHistory, sessions } from "../db/schema.js";
import { resolveAgentId } from "./agents.js";
import { ElevenLabsError, fetchConversationToken } from "./elevenlabs.js";

/** Auftrag E8-14 §2: "höchstens 2 Neuaufbauten je Sitzung". */
export const MAX_RECONNECTS = 2;

/** Wie `session_client_events` (lib/client-events.ts): synthetische Betriebsdaten, 24h nach Sitzungsende. */
const RECONNECT_HISTORY_RETENTION_MS = 24 * 60 * 60 * 1000;

export type PerformReconnectResult =
  | { ok: true; conversationToken: string; agentId: string; reconnectsUsed: number }
  | { ok: false; error: "not_active" | "reconnect_limit" | "scenario_unavailable" }
  | { ok: false; error: "elevenlabs_error"; code: string };

/**
 * `POST /api/session/:id/reconnect` (Auftrag E8-14 §2): holt ein neues ElevenLabs-Gesprächstoken
 * für DIESELBE Sitzung und tauscht `sessions.elevenlabs_conversation_id` dafür aus - die alte
 * Konversation bleibt in `session_reconnect_history` nachvollziehbar, ihr Post-Call-Webhook findet
 * danach keine Sitzung mehr (`routes/webhooks.ts`: Zuordnung ausschließlich über die aktuelle
 * `elevenlabs_conversation_id`) und beendet/berechnet die laufende Sitzung deshalb nie doppelt.
 * Der ElevenLabs-Aufruf läuft bewusst AUSSERHALB einer Transaktion (Netzwerk-I/O); der
 * abschließende atomare `UPDATE ... WHERE ... RETURNING` schützt gegen einen gleichzeitigen
 * zweiten Neuaufbau-Versuch (die `elevenlabs_conversation_id`-Bedingung greift nur, solange sie
 * noch den zu Beginn gelesenen Wert trägt).
 */
export async function performReconnect(
  db: Db,
  config: Config,
  session: { id: string; state: string; scenario: string; elevenlabsConversationId: string | null; reconnectCount: number; language: string },
): Promise<PerformReconnectResult> {
  if (session.state !== "active" && session.state !== "connecting") {
    return { ok: false, error: "not_active" };
  }
  if (session.reconnectCount >= MAX_RECONNECTS) {
    return { ok: false, error: "reconnect_limit" };
  }
  // Auftrag E10-02a: derselbe Agent (und damit dieselbe Sprache) wie beim ursprünglichen
  // Sitzungsstart - `sessions.language` ist seit Migration 0029 gesetzt.
  const agentId = resolveAgentId(config, session.scenario as ScenarioId, session.language as Language);
  if (!agentId) {
    return { ok: false, error: "scenario_unavailable" };
  }

  let tokenResult;
  try {
    tokenResult = await fetchConversationToken(config, agentId);
  } catch (error) {
    const code = error instanceof ElevenLabsError ? error.code : "elevenlabs_error";
    return { ok: false, error: "elevenlabs_error", code };
  }

  const previousConversationId = session.elevenlabsConversationId;
  const updated = await db
    .update(sessions)
    .set({ elevenlabsConversationId: tokenResult.conversationId, reconnectCount: session.reconnectCount + 1 })
    .where(
      and(
        eq(sessions.id, session.id),
        sql`${sessions.state} in ('active','connecting')`,
        eq(sessions.reconnectCount, session.reconnectCount),
        previousConversationId ? eq(sessions.elevenlabsConversationId, previousConversationId) : sql`${sessions.elevenlabsConversationId} is null`,
      ),
    )
    .returning({ id: sessions.id });

  if (updated.length === 0) {
    // Zustand hat sich zwischen Lesen und Schreiben geändert (Sitzung inzwischen beendet, oder ein
    // zweiter, gleichzeitiger Neuaufbau-Versuch war schneller) - kein Neuaufbau, keine Halbwirkung.
    return { ok: false, error: "not_active" };
  }

  if (previousConversationId) {
    const deleteAfter = new Date(Date.now() + RECONNECT_HISTORY_RETENTION_MS);
    await db.insert(sessionReconnectHistory).values({ sessionId: session.id, previousConversationId, newConversationId: tokenResult.conversationId, deleteAfter });
  }

  return { ok: true, conversationToken: tokenResult.token, agentId, reconnectsUsed: session.reconnectCount + 1 };
}

/** Wahr, wenn `conversationId` eine durch einen Neuaufbau verworfene Konversation IRGENDEINER Sitzung ist (Auftrag E8-14 §2/§3, Webhook-Zuordnung). */
export async function findSessionIdForDiscardedConversation(db: DbOrTx, conversationId: string): Promise<string | null> {
  const [row] = await db.select({ sessionId: sessionReconnectHistory.sessionId }).from(sessionReconnectHistory).where(eq(sessionReconnectHistory.previousConversationId, conversationId)).limit(1);
  return row?.sessionId ?? null;
}

/** Verkürzt `delete_after` auf das tatsächliche Sitzungsende + 24h (analog `tightenClientEventRetention`, lib/client-events.ts). */
export async function tightenReconnectHistoryRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + RECONNECT_HISTORY_RETENTION_MS);
  await db
    .update(sessionReconnectHistory)
    .set({ deleteAfter })
    .where(and(eq(sessionReconnectHistory.sessionId, sessionId), gt(sessionReconnectHistory.deleteAfter, deleteAfter)));
}

/** Periodischer Fristenlauf (Auftrag E8-14 §2, analog `expireSessionClientEvents`). */
export async function expireSessionReconnectHistory(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(sessionReconnectHistory).where(lte(sessionReconnectHistory.deleteAfter, now)).returning({ id: sessionReconnectHistory.id });
  return deleted.length;
}

/** Sofortlöschung im Rahmen von `purgeSessionData` (Auftrag E8-14 §2: "Widerruf der Löschkette"). */
export async function purgeReconnectHistoryForSession(db: DbOrTx, sessionId: string): Promise<number> {
  const deleted = await db.delete(sessionReconnectHistory).where(eq(sessionReconnectHistory.sessionId, sessionId)).returning({ id: sessionReconnectHistory.id });
  return deleted.length;
}
