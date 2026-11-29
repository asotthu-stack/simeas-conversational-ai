import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { sessions } from "../db/schema.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { getHotelSessionState } from "../lib/hotel.js";
import { hashToken, safeEqual } from "../lib/session-token.js";
import { requireUuidParam } from "../lib/uuid-guard.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

/**
 * Sitzungsroute des Hotels (Auftrag E8-07 §6): `GET .../state` bewusst OHNE
 * `state==="active"`-Einschränkung (wie `techsupport/state`/`support/state`) - im
 * Nachgespräch weiterhin lesbar, ein gültiges Sitzungstoken (Header `Bearer` oder `?token=`)
 * genügt. Keine Besucheraktion in diesem Auftrag (anders als `techsupport/relocate-node`).
 */
export function registerHotelSessionRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor `gate`, damit eine ungültige UUID
  // keine Datenbankabfrage auslöst.
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/hotel/state", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = request.query.token ?? bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token)) || session.scenario !== "hotel") {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const state = await getHotelSessionState(db, id, session.language);
    reply.send(state);
  });
}
