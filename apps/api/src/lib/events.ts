import type { WorkflowEvent } from "@simeas/shared";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { demoProducts, demoStock, sessionEvents, sessions } from "../db/schema.js";
import { tightenClientEventRetention } from "./client-events.js";
import { tightenReconnectHistoryRetention } from "./session-reconnect.js";
import { computeStepLogDeleteAfter } from "./step-logs.js";
import { hashToken, safeEqual } from "./session-token.js";
import { publishTimeUp, publishWorkflowEvent } from "./session-bus.js";
import { tightenRoleInstanceRetention } from "./roles.js";
import { settleTicketConsumption } from "./tickets.js";

export type SessionRow = typeof sessions.$inferSelect;

/**
 * Löst ein Sitzungstoken auf eine aktive, nicht abgelaufene Sitzung auf
 * (gemeinsame Prüfung aller `/api/tools/shop/*`-Routen, Auftrag E5-01: bisher
 * in `check-stock` dupliziert). `null`, wenn Token unbekannt, Sitzung nicht
 * aktiv oder soeben abgelaufen ist.
 */
export async function resolveActiveSession(db: Db, token: string): Promise<SessionRow | null> {
  const [session] = await db.select().from(sessions).where(eq(sessions.sessionTokenHash, hashToken(token))).limit(1);
  if (!session || session.state !== "active") {
    return null;
  }
  if (await checkAndExpireIfNeeded(db, session.id)) {
    return null;
  }
  return session;
}

/**
 * Löst eine aktive Sitzung über Pfad-ID und Bearer-Token auf (Shop-SPA-Routen,
 * Auftrag E5-01), analog dem bestehenden Muster in `POST /api/session/:id/end`.
 */
export async function requireActiveSessionById(db: Db, id: string, token: string): Promise<SessionRow | null> {
  const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  if (!session || !safeEqual(session.sessionTokenHash, hashToken(token))) {
    return null;
  }
  if (session.state !== "active") {
    return null;
  }
  if (await checkAndExpireIfNeeded(db, id)) {
    return null;
  }
  return session;
}

/** Eine `preparing`-Sitzung ohne Statuswechsel gilt nach dieser Zeit als hängengeblieben (Auftrag E4-03 §1). */
const PREPARING_TIMEOUT_MS = 2 * 60 * 1000;

/** Ohne SSE-Lebenszeichen seit dieser Dauer gilt eine Sitzung als verwaist (Auftrag E4-03 §2). */
const ORPHAN_GRACE_MS = 90 * 1000;

export type IncomingWorkflowEvent = Omit<WorkflowEvent, "sequence" | "sessionId"> & {
  /** Die von n8n selbst vergebene, pro Werkzeugaufruf bei 0 beginnende `sequence`. */
  sourceSequence: number;
};

/**
 * Speichert ein WorkflowEvent sitzungsweit dedupliziert (unique auf
 * session_id+event_id) und vergibt dabei die fortlaufende `sequence`, die
 * unverändert als SSE-Event-ID dient (Auftrag E4-01 §3/§5). Ein bereits
 * bekanntes `eventId` wird stillschweigend ignoriert (Wiederholung durch
 * n8n-Retries) und nicht erneut gepusht.
 *
 * Auftrag E14-01 §1: einziger Ort, über den jedes eingehende Ereignis läuft (einzeln oder aus
 * dem Stapel in `routes/internal.ts`, ebenso die direkten Aufrufe aus den Werkzeugrouten) -
 * deshalb hier, nicht in `routes/internal.ts`, der passende Ort, um `display`-Schlüssel mit
 * Wert `null` zu verwerfen, bevor sie in `session_events` landen oder per SSE ausgeliefert
 * werden. Ein fehlender Schlüssel bedeutet dort weiterhin "kein Wert" - das Schema lässt `null`
 * nur zu, damit ein belangloses Anzeigefeld nie mehr das ganze Ereignis zu Fall bringt.
 */
export async function recordEvent(db: Db, sessionId: string, incoming: IncomingWorkflowEvent): Promise<void> {
  const display = Object.fromEntries(Object.entries(incoming.display).filter(([, value]) => value !== null)) as Record<
    string,
    string | number | boolean
  >;
  const sequence = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from ${sessions} where ${sessions.id} = ${sessionId} for update`);

    const [duplicate] = await tx
      .select({ id: sessionEvents.id })
      .from(sessionEvents)
      .where(and(eq(sessionEvents.sessionId, sessionId), eq(sessionEvents.eventId, incoming.eventId)))
      .limit(1);
    if (duplicate) {
      return null;
    }

    const [{ maxSequence }] = await tx
      .select({ maxSequence: sql<number>`coalesce(max(${sessionEvents.sequence}), 0)` })
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, sessionId));
    const nextSequence = maxSequence + 1;

    await tx.insert(sessionEvents).values({
      sessionId,
      eventId: incoming.eventId,
      toolCallId: incoming.toolCallId,
      executionId: incoming.executionId,
      workflowVersion: incoming.workflowVersion,
      stepId: incoming.stepId,
      attempt: incoming.attempt,
      sequence: nextSequence,
      sourceSequence: incoming.sourceSequence,
      timestamp: incoming.timestamp,
      status: incoming.status,
      display,
      deleteAfter: computeStepLogDeleteAfter(),
    });

    return nextSequence;
  });

  if (sequence !== null) {
    const { sourceSequence: _sourceSequence, ...event } = incoming;
    publishWorkflowEvent(sessionId, { ...event, sessionId, sequence, display });
  }
}

/**
 * Setzt eine abgelaufene aktive Sitzung genau einmal auf `expired`, meldet
 * `session.time_up` und gibt ihre Warenkorb-Reservierungen frei (Auftrag
 * E5-01, Konzept §15.4: Sitzungsablauf). Der dynamische Import umgeht einen
 * Modulzyklus (`lib/shop.ts` importiert bereits `isUniqueViolation` von hier).
 */
export async function checkAndExpireIfNeeded(db: Db, sessionId: string): Promise<boolean> {
  const now = new Date();
  const result = await db
    .update(sessions)
    .set({ state: "expired", endedAt: now })
    .where(and(eq(sessions.id, sessionId), eq(sessions.state, "active"), lte(sessions.reservedUntil, now)))
    .returning();
  if (result.length > 0) {
    publishTimeUp(sessionId);
    const { releaseAllReservationsForSession } = await import("./shop.js");
    await releaseAllReservationsForSession(db, sessionId);
    await settleTicketConsumption(db, result[0], "expired");
    await tightenRoleInstanceRetention(db, sessionId, result[0].endedAt ?? now);
    // Dynamischer Import (Auftrag E8-07, analog dem Shop-Import oben): umgeht denselben
    // Modulzyklus (`lib/hotel.ts` importiert transitiv `lib/shop.ts` für `withIdempotency`,
    // das wiederum `lib/events.ts` importiert).
    const { tightenHotelDataRetention } = await import("./hotel.js");
    await tightenHotelDataRetention(db, sessionId, result[0].endedAt ?? now);
    const { tightenEmotiveDataRetention } = await import("./emotive.js");
    await tightenEmotiveDataRetention(db, sessionId, result[0].endedAt ?? now);
    await tightenClientEventRetention(db, sessionId, result[0].endedAt ?? now);
    await tightenReconnectHistoryRetention(db, sessionId, result[0].endedAt ?? now);
    return true;
  }
  return false;
}

/**
 * Setzt alle Sitzungen mit abgelaufenem Budget (`reserved_until` vorbei) oder
 * hängengebliebener Vorbereitung (`preparing` länger als zwei Minuten ohne
 * Start) auf `expired` und meldet `session.time_up` an verbundene SSE-Clients
 * (Auftrag E4-03 §1: Fehler „abgelaufene Sitzung blockiert neuen Start").
 * Läuft vor jedem Sitzungsstart und periodisch über den Reaper in server.ts.
 */
export async function expireStaleSessions(db: Db): Promise<string[]> {
  const now = new Date();
  const preparingCutoff = new Date(now.getTime() - PREPARING_TIMEOUT_MS);
  const rows = await db
    .update(sessions)
    .set({ state: "expired", endedAt: now })
    .where(
      and(
        inArray(sessions.state, ["preparing", "active"]),
        or(lte(sessions.reservedUntil, now), and(eq(sessions.state, "preparing"), lte(sessions.createdAt, preparingCutoff))),
      ),
    )
    .returning();
  if (rows.length > 0) {
    const { releaseAllReservationsForSession } = await import("./shop.js");
    const { tightenHotelDataRetention } = await import("./hotel.js");
    const { tightenEmotiveDataRetention } = await import("./emotive.js");
    for (const row of rows) {
      publishTimeUp(row.id);
      await releaseAllReservationsForSession(db, row.id);
      await settleTicketConsumption(db, row, "expired");
      await tightenRoleInstanceRetention(db, row.id, row.endedAt ?? now);
      await tightenHotelDataRetention(db, row.id, row.endedAt ?? now);
      await tightenEmotiveDataRetention(db, row.id, row.endedAt ?? now);
      await tightenClientEventRetention(db, row.id, row.endedAt ?? now);
      await tightenReconnectHistoryRetention(db, row.id, row.endedAt ?? now);
    }
  }
  return rows.map((row) => row.id);
}

/**
 * Bricht Sitzungen ab, die denselben Testcode, dieselbe Client-IP oder
 * (Auftrag E6-01 §5) dasselbe Ticket blockieren, deren SSE-Verbindung aber
 * nie zustande kam oder seit mehr als 90 Sekunden weg ist (Auftrag E4-03 §2:
 * verwaiste Sitzung statt 409 beim nächsten Start). Eine Sitzung mit
 * lebendigem SSE-Client (aktuelles `last_seen_at`) bleibt unangetastet und
 * blockiert wie bisher mit 409.
 */
export async function abortOrphanedSessions(db: Db, testCodeHash: string, clientIp: string, ticketId?: string): Promise<void> {
  const cutoff = new Date(Date.now() - ORPHAN_GRACE_MS);
  const blockingMatch = ticketId
    ? or(eq(sessions.testCodeHash, testCodeHash), eq(sessions.clientIp, clientIp), eq(sessions.ticketId, ticketId))
    : or(eq(sessions.testCodeHash, testCodeHash), eq(sessions.clientIp, clientIp));
  const rows = await db
    .update(sessions)
    .set({ state: "aborted", endedAt: new Date() })
    .where(
      and(
        inArray(sessions.state, ["preparing", "active"]),
        blockingMatch,
        or(and(isNull(sessions.lastSeenAt), lte(sessions.createdAt, cutoff)), lte(sessions.lastSeenAt, cutoff)),
      ),
    )
    .returning();
  if (rows.length > 0) {
    const { releaseAllReservationsForSession } = await import("./shop.js");
    const { tightenHotelDataRetention } = await import("./hotel.js");
    const { tightenEmotiveDataRetention } = await import("./emotive.js");
    for (const row of rows) {
      await releaseAllReservationsForSession(db, row.id);
      await settleTicketConsumption(db, row, "orphaned");
      await tightenRoleInstanceRetention(db, row.id, row.endedAt ?? new Date());
      await tightenHotelDataRetention(db, row.id, row.endedAt ?? new Date());
      await tightenEmotiveDataRetention(db, row.id, row.endedAt ?? new Date());
      await tightenClientEventRetention(db, row.id, row.endedAt ?? new Date());
      await tightenReconnectHistoryRetention(db, row.id, row.endedAt ?? new Date());
    }
  }
}

export function remainingSeconds(session: { state: string; reservedUntil: Date | null }): number {
  if (session.state !== "active" || !session.reservedUntil) {
    return 0;
  }
  return Math.max(0, Math.round((session.reservedUntil.getTime() - Date.now()) / 1000));
}

/**
 * Kopiert den Demo-Katalog als sitzungsisolierten Startbestand (Auftrag E4-01 §1), seit Auftrag
 * E8-12 §3/§8 zusätzlich mit Nachbestandsfeldern (`SHOP_RESTOCK_PLAN`, relativ zu `sessions.t0_date`)
 * und eigener Löschfrist. Dynamischer Import von `lib/shop.ts` (wie `checkAndExpireIfNeeded` unten)
 * umgeht denselben Modulzyklus - `lib/shop.ts` importiert bereits `isUniqueViolation` von hier.
 */
export async function copyDemoStockForSession(db: Db, sessionId: string): Promise<void> {
  const products = await db.select().from(demoProducts);
  if (products.length === 0) {
    return;
  }
  const [session] = await db.select({ t0Date: sessions.t0Date }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  const { computeShopDeleteAfter, computeShopRestockFields } = await import("./shop.js");
  const deleteAfter = await computeShopDeleteAfter(db, sessionId);
  await db.insert(demoStock).values(
    products.map((product) => {
      const restock = computeShopRestockFields(product.sku, session?.t0Date ?? null);
      return {
        sessionId,
        sku: product.sku,
        physical: product.physical,
        reserved: product.reserved,
        restockExpectedAt: restock.restockExpectedAt,
        restockQty: restock.restockQty,
        deleteAfter,
      };
    }),
  );
}

function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const withCode = error as { code?: string; cause?: unknown };
  return withCode.code ?? pgErrorCode(withCode.cause);
}

/** postgres-js meldet 23505 (unique_violation) auf der Ursache, drizzle bettet sie in DrizzleQueryError ein. */
export function isUniqueViolation(error: unknown): boolean {
  return pgErrorCode(error) === "23505";
}
