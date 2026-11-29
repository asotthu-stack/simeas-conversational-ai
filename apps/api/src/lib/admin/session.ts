import { randomBytes } from "node:crypto";
import { lt } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { adminPendingLogins, adminSessions } from "../../db/schema.js";
import { hashToken } from "../session-token.js";

export const ADMIN_SESSION_COOKIE = "simeas_admin";
export const ADMIN_CSRF_COOKIE = "simeas_admin_csrf";
export const ADMIN_CSRF_HEADER = "x-simeas-csrf";
/** Agentenzugang (Auftrag E7-01e §3): Header statt Cookie, kein Browserpfad, kein CSRF nötig. */
export const ADMIN_AGENT_TOKEN_HEADER = "x-simeas-admin-token";

/** Absolute Laufzeit (Auftrag E7-01 §1: "12h"). */
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Leerlaufgrenze (Auftrag E7-01 §1: "30min"), gegen `last_seen_at` geprüft. */
export const ADMIN_SESSION_IDLE_MS = 30 * 60 * 1000;
/** Zwischenzustand zwischen Passwort- und TOTP-Schritt (Auftrag E7-01 §1: "5 min"). */
export const ADMIN_PENDING_LOGIN_TTL_MS = 5 * 60 * 1000;

export function generateAdminToken(): string {
  return randomBytes(32).toString("hex");
}

export { hashToken as hashAdminToken };

/** Kürzt den User-Agent-Header vor dem Speichern (Auftrag E7-01 §1: "gekürzt"). */
export function truncateUserAgent(userAgent: string | undefined): string | null {
  if (!userAgent) {
    return null;
  }
  return userAgent.slice(0, 200);
}

export const ADMIN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  path: "/api/admin",
};

/**
 * Auftrag E7-02 Befund (beim Bau der SPA gefunden, empirisch mit einem Playwright-Test
 * gegen einen echten Browser geprüft): die Cookie-`Path`-Prüfung für `document.cookie`
 * verwendet denselben Präfix-Abgleich wie für den HTTP-`Cookie`-Header einer Anfrage -
 * aber gegen den Pfad des aktuellen *Dokuments*, nicht gegen `/api/admin`. Die
 * SPA-Route liegt unter `/admin` (Auftrag E7-02 §1), nicht unter `/api/admin` - mit
 * `Path=/api/admin` (wie beim `httpOnly`-Sitzungscookie) wäre `simeas_admin_csrf` für
 * das Frontend auf `/admin` deshalb NIE über `document.cookie` sichtbar gewesen (das im
 * Vertrag E7-01 §3.1 vorgesehene Double-Submit-CSRF hätte praktisch nie funktioniert).
 * `Path=/` behebt das, ohne den eigentlichen CSRF-Schutz zu schwächen: der schützt
 * gegen fremde Origins (Same-Origin-Policy verhindert dort das Lesen des Cookie-Werts
 * unabhängig vom Path), nicht gegen andere Pfade der eigenen Seite. Der `httpOnly`-
 * Sitzungscookie bleibt bewusst auf `/api/admin` beschränkt (kein JS-Zugriff nötig,
 * kleinerer Radius für das eigentliche Auth-Token).
 */
export const ADMIN_CSRF_COOKIE_OPTIONS = {
  httpOnly: false,
  secure: true,
  sameSite: "strict" as const,
  path: "/",
};

/**
 * Periodische Aufräumung abgelaufener Admin-Sitzungen/Zwischenzustände (analog den
 * übrigen Reapern in `server.ts`) - reine Tabellenpflege, kein Sicherheitsmechanismus
 * (abgelaufene Zeilen werden von `requireAdminSession`/dem TOTP-Schritt ohnehin nie
 * mehr akzeptiert, siehe `routes/admin/guards.ts`/`routes/admin/auth.ts`).
 */
export async function cleanupExpiredAdminAuth(db: Db): Promise<{ sessions: number; pendingLogins: number }> {
  const now = new Date();
  const [expiredSessions, expiredPending] = await Promise.all([
    db.delete(adminSessions).where(lt(adminSessions.expiresAt, now)).returning({ id: adminSessions.id }),
    db.delete(adminPendingLogins).where(lt(adminPendingLogins.expiresAt, now)).returning({ id: adminPendingLogins.id }),
  ]);
  return { sessions: expiredSessions.length, pendingLogins: expiredPending.length };
}
