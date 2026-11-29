import { and, eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { sessions, type AdminRole } from "../../db/schema.js";
import { tightenClientEventRetention } from "../client-events.js";
import { errorBody } from "../errors.js";
import { tightenEmotiveDataRetention } from "../emotive.js";
import { tightenHotelDataRetention } from "../hotel.js";
import { publishTerminated } from "../session-bus.js";
import { tightenRoleInstanceRetention } from "../roles.js";
import { tightenReconnectHistoryRetention } from "../session-reconnect.js";
import { releaseAllReservationsForSession } from "../shop.js";
import { settleTicketConsumption } from "../tickets.js";
import { insertAudit } from "./audit.js";
import { getEmergencyStopState, getSetting, setEmergencyStopState, setSetting } from "./runtime-settings.js";

const ACTIVE_STATES = ["preparing", "connecting", "active"] as const;

export interface EmergencyStopActor {
  adminUserId: string;
  role: AdminRole;
  reason: string;
  ipHash?: string;
}

/**
 * Notstopp (Auftrag E7-01 §3, Konzept §7: "Ein separater Notstopp beendet auch
 * laufende Nutzung"). Setzt Wartung UND den Notstopp-Zustand, beendet alle
 * aktiven Sitzungen mit derselben Aufräumlogik wie ein regulärer `/end`-Aufruf
 * (Reservierungen freigeben, Ticket mit der tatsächlichen Dauer abrechnen) und
 * meldet `session.terminated` an jeden offenen SSE-Stream. Idempotent: ein
 * zweiter Aufruf während bereits aktivem Notstopp beendet keine weiteren
 * Sitzungen (es kann ohnehin keine neue mehr entstehen, da Wartung bereits
 * greift) und schreibt trotzdem einen Audit-Eintrag mit der neuen Begründung.
 */
export async function activateEmergencyStop(db: Db, config: Config, actor: EmergencyStopActor): Promise<{ terminatedSessions: number; alreadyActive: boolean }> {
  const before = await getEmergencyStopState(db);

  if (!before.active) {
    const previousMaintenance = await getSetting(db, config, "MAINTENANCE_MODE");
    await setEmergencyStopState(db, { active: true, reason: actor.reason, since: new Date().toISOString(), previousMaintenance });
    await setSetting(db, config, "MAINTENANCE_MODE", true, { adminUserId: actor.adminUserId, role: actor.role, reason: `Notstopp: ${actor.reason}`, ipHash: actor.ipHash });
  }

  const candidates = await db.select().from(sessions).where(inArray(sessions.state, ACTIVE_STATES));
  let terminatedSessions = 0;
  for (const session of candidates) {
    const endedAt = new Date();
    const updated = await db
      .update(sessions)
      .set({ state: "ended", endedAt })
      .where(and(eq(sessions.id, session.id), inArray(sessions.state, ACTIVE_STATES)))
      .returning();
    if (updated.length === 0) {
      continue;
    }
    await releaseAllReservationsForSession(db, session.id);
    await settleTicketConsumption(db, updated[0], "ended");
    await tightenRoleInstanceRetention(db, session.id, endedAt);
    await tightenHotelDataRetention(db, session.id, endedAt);
    await tightenEmotiveDataRetention(db, session.id, endedAt);
    await tightenClientEventRetention(db, session.id, endedAt);
    await tightenReconnectHistoryRetention(db, session.id, endedAt);
    publishTerminated(session.id, "emergency_stop");
    terminatedSessions++;
  }

  await insertAudit(db, {
    adminUserId: actor.adminUserId,
    actorRole: actor.role,
    action: "emergency_stop",
    reason: actor.reason,
    newValue: { terminatedSessions, alreadyActive: before.active },
    ipHash: actor.ipHash,
  });

  return { terminatedSessions, alreadyActive: before.active };
}

/** Freigabe (Auftrag E7-01 §3): stellt `MAINTENANCE_MODE` auf den Stand vor dem Notstopp zurück. */
export async function releaseEmergencyStop(db: Db, config: Config, actor: EmergencyStopActor): Promise<{ wasActive: boolean }> {
  const state = await getEmergencyStopState(db);
  if (!state.active) {
    await insertAudit(db, { adminUserId: actor.adminUserId, actorRole: actor.role, action: "emergency_stop_release", reason: actor.reason, newValue: { wasActive: false }, ipHash: actor.ipHash });
    return { wasActive: false };
  }

  await setEmergencyStopState(db, { active: false });
  await setSetting(db, config, "MAINTENANCE_MODE", state.previousMaintenance ?? false, {
    adminUserId: actor.adminUserId,
    role: actor.role,
    reason: `Notstopp-Freigabe: ${actor.reason}`,
    ipHash: actor.ipHash,
  });
  await insertAudit(db, { adminUserId: actor.adminUserId, actorRole: actor.role, action: "emergency_stop_release", reason: actor.reason, newValue: { wasActive: true }, ipHash: actor.ipHash });
  return { wasActive: true };
}

export async function isEmergencyStopActive(db: Db): Promise<boolean> {
  const state = await getEmergencyStopState(db);
  return state.active;
}

/**
 * Fastify-`preHandler` für `/api/tools/*` und `/api/session/:id/shop/*`
 * (Auftrag E7-01 §3: "Werkzeugrouten ... antworten sofort 503 emergency_stop").
 * Wird in `routes/tools.ts`/`routes/shop-session.ts` je Route eingehängt.
 */
export function emergencyStopGate(db: Db) {
  return async function emergencyStopPreHandler(_request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (await isEmergencyStopActive(db)) {
      reply.status(503).send(errorBody("emergency_stop", "Die Demo wurde vom Betreiber angehalten."));
    }
  };
}
