// Bewusst aus dem zod-freien Unterpfad importiert, nicht aus dem Haupt-Barrel "@simeas/shared"
// (Bundle-Befund E7-02, siehe packages/shared/src/admin-constants.ts) - vermeidet, dass der
// komplette zod-Läufer in dieses eager geladene Modul gezogen wird.
import { ADMIN_CSRF_COOKIE } from "@simeas/shared/admin-constants";

/**
 * Liest das nicht-`httpOnly`-Cookie `simeas_admin_csrf` (Vertrag §3.1, `Path=/` seit dem
 * E7-02-Befund in `apps/api/src/lib/admin/session.ts` - vorher unter `/admin` nie sichtbar).
 * Der Agenten-Token gehört nie in den Browser; diese Funktion kennt ihn nicht.
 */
export function readAdminCsrfCookie(): string | null {
  const prefix = `${ADMIN_CSRF_COOKIE}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}
