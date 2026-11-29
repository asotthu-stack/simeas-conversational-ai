import "fastify";
import type { AdminRole } from "../db/schema.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Roher Body-Text, von einem eigenen Content-Type-Parser mitgeführt (HMAC-Prüfung). */
    rawBody?: string;
    /**
     * Von `requireAdminAuth` gesetzt (Auftrag E7-01 §1, erweitert Auftrag E7-01e §3 um den
     * Agentenzugang), für Rechteprüfungen und Audit-Einträge in den jeweiligen Routen.
     * `sessionId` ist `null` für den Agentenzugang (kein Sitzungscookie, kein DB-Sitzungsdatensatz).
     */
    adminSession?: { sessionId: string | null; adminUserId: string; username: string; role: AdminRole };
  }

  interface FastifyInstance {
    /** Auftrag E7-01 §1: alle geschützten `/api/admin/*`-Routen, per `onRoute` gesammelt (siehe `routes/admin/index.ts`) - Grundlage für den automatischen "jede Admin-Route ohne Cookie -> 401"-Test. */
    adminProtectedRoutes: { method: string; url: string }[];
  }
}
