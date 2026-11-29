import type { ApiError } from "@simeas/shared";
import type { FastifyReply, FastifyRequest } from "fastify";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * Auftrag E13-01 §1: zentraler Guard für jede Route mit einem UUID-Pfadparameter (`:id`).
 * Ohne diese Prüfung geht ein syntaktisch ungültiger Wert (z. B. ein von Scannern
 * abgeklopfter Pfad wie `/api/session/properties`) ungeprüft in die Datenbankabfrage und
 * löst dort `DrizzleQueryError ... invalid input syntax for type uuid` aus (-> 500). `status`/
 * `body` sind bewusst Parameter statt einer festen Form: jede Route liefert exakt den
 * Fehlkörper, den sie bei einer syntaktisch gültigen, aber unbekannten UUID ohnehin schon
 * liefert - keine neue Fehlerform, nur derselbe Fall, eine Datenbankabfrage früher abgefangen.
 */
export function requireUuidParam(paramName: string, status: number, body: ApiError) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const value = (request.params as Record<string, string | undefined>)[paramName];
    if (!value || !isUuid(value)) {
      reply.status(status).send(body);
    }
  };
}
