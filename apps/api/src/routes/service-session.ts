import type { FastifyInstance } from "fastify";
import type { RouteDeps } from "./session.js";
import { emergencyStopGate } from "../lib/admin/emergency.js";
import { errorBody } from "../lib/errors.js";
import { requireActiveSessionById } from "../lib/events.js";
import { localeFor } from "../lib/i18n/dates.js";
import { DEMO_CONFIRMATION_LABEL, SERVICE_FREE_FOLLOW_UP_FOR } from "../lib/i18n/texts.js";
import { getServiceContext } from "../lib/service.js";
import { requireUuidParam } from "../lib/uuid-guard.js";

function bearerToken(request: { headers: { authorization?: string } }): string | undefined {
  const auth = request.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
}

/**
 * Nachgesprächs-/Live-Ansicht der Service-Hotline (Auftrag E8-03 §8): "Vorgänge"/"Termine" für
 * E8-04. Nur lesend - alle Änderungen laufen ausschließlich über den Agenten (fünf
 * Werkzeuge, `routes/service-tools.ts`), keine Besucher-Schreibrouten in diesem Auftrag.
 * `outbox` bildet die Briefing-§0.3-Postausgangskarte ("Demo-Bestätigung - nicht versendet")
 * direkt aus bestätigten Aufträgen/Fällen ab statt einer eigenen Tabelle.
 */
export function registerServiceSessionRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  const gate = emergencyStopGate(db);
  // Auftrag E13-01 §1: siehe lib/uuid-guard.ts - läuft vor `gate`, damit eine ungültige UUID
  // keine Datenbankabfrage auslöst.
  const requireUuidSessionToken = requireUuidParam("id", 401, errorBody("unauthorized", "Sitzungstoken ungültig."));

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/api/session/:id/support/state", { preHandler: [requireUuidSessionToken, gate] }, async (request, reply) => {
    const { id } = request.params;
    const token = request.query.token ?? bearerToken(request);
    if (!token) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken fehlt."));
      return;
    }
    const session = await requireActiveSessionById(db, id, token);
    if (!session) {
      reply.status(401).send(errorBody("unauthorized", "Sitzungstoken ungültig."));
      return;
    }

    const context = await getServiceContext(db, id, session.language);
    if (!context.found) {
      reply.send({ role: null, orders: [], cases: [], outbox: [] });
      return;
    }

    const dateLocale = localeFor(session.language);
    const outbox = [
      ...context.orders
        .filter((order) => order.status === "appointment_confirmed")
        .map((order) => ({
          label: DEMO_CONFIRMATION_LABEL[session.language],
          detail: `${order.orderRef}: ${order.objectLabel}, ${order.appointment?.weekdayLabel ?? ""} ${order.appointment ? new Date(order.appointment.start).toLocaleDateString(dateLocale) : ""}, ${order.priceEur} EUR.`,
        })),
      ...context.cases
        .filter((serviceCase) => serviceCase.status === "scheduled")
        .map((serviceCase) => ({
          label: DEMO_CONFIRMATION_LABEL[session.language],
          detail: `${serviceCase.caseId}: ${SERVICE_FREE_FOLLOW_UP_FOR[session.language]} ${serviceCase.orderRef ?? "?"}, ${serviceCase.appointment?.weekdayLabel ?? ""}.`,
        })),
    ];

    reply.send({ role: context.role, orders: context.orders, cases: context.cases, outbox });
  });
}
