import { EmotiveFeedbackRequestSchema } from "@simeas/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { sessions } from "../db/schema.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { ensureEmotiveMaterialized, getEmotiveSessionState, saveEmotiveFeedback } from "../lib/emotive.js";
import { errorBody } from "../lib/errors.js";
import { hashToken, safeEqual } from "../lib/session-token.js";
import { requireUuidParam } from "../lib/uuid-guard.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

/**
 * Sitzungsrouten des Patientenservice (Auftrag E15-01 §3, Muster `routes/hotel-session.ts`):
 * `GET .../emotive/state` (Vertrag für die Oberfläche, bewusst auch im Nachgespräch lesbar - ein
 * gültiges Sitzungstoken per `Bearer` oder `?token=` genügt) und `POST .../emotive/feedback`
 * (drei Pflichtwerte, optionaler Kommentar <= 300 Zeichen; ein zweiter Aufruf überschreibt den ersten).
 */
export function registerEmotiveSessionRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  async function resolveSession(id: string, token: string | undefined) {
    if (!token) return { error: errorBody("unauthorized", "Sitzungstoken fehlt.") };
    const [session] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    if (!session || !safeEqual(session.sessionTokenHash, hashToken(token)) || session.scenario !== "emotive") {
      return { error: errorBody("unauthorized", "Sitzungstoken ungültig.") };
    }
    return { session };
  }

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/emotive/state", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const resolved = await resolveSession(id, request.query.token ?? bearerToken(request));
    if (!resolved.session) {
      reply.status(401).send(resolved.error);
      return;
    }
    reply.send(await getEmotiveSessionState(db, id, resolved.session.language));
  });

  app.post<{ Params: { id: string } }>("/api/session/:id/emotive/feedback", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const resolved = await resolveSession(id, bearerToken(request));
    if (!resolved.session) {
      reply.status(401).send(resolved.error);
      return;
    }
    const parsed = EmotiveFeedbackRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    // Die Rückmeldung hängt an der Sitzung, nicht an einer Rolle - die Patientenzeile muss dafür nicht existieren.
    await ensureEmotiveMaterialized(db, id);
    const feedback = await saveEmotiveFeedback(db, id, parsed.data);
    reply.send({ ok: true, feedback });
  });
}
