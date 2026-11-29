import type { ReleasedWebLanguage, ScenarioId } from "@simeas/shared";
import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client.js";
import { demoRoleInstances, demoRoles, sessions } from "../db/schema.js";
import { roleDisplayNameText, roleSummaryText } from "./i18n/demo-content.js";

/** Nachgesprächsansicht bleibt so lange möglich (Auftrag E8-01 §3). */
const ROLE_INSTANCE_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface SessionRoleView {
  id: string;
  scenario: ScenarioId;
  displayName: string;
  summary: string;
  contact: string;
}

function toRoleView(row: typeof demoRoles.$inferSelect): SessionRoleView {
  return { id: row.id, scenario: row.scenario as ScenarioId, displayName: row.displayName, summary: row.summary, contact: row.contact };
}

export type SelectRoleResult = { ok: true; role: SessionRoleView } | { ok: false; error: "role_not_found" | "role_locked" };

/**
 * Generische Rollenwahl (Auftrag E8-01 §2, Briefing §0.3): eine Rolle eines anderen Szenarios
 * als das der Sitzung gilt als unbekannt (`role_not_found`, wie eine fremde Auftrags-/
 * Kunden-ID in Briefing §1.8 "Unbekannte/fremde Auftrags-ID: keine Datenfreigabe"). Nach der
 * ersten Schreibaktion der Sitzung (`markSessionWriteAction`) ist ein (erneuter) Wahlversuch
 * gesperrt (`role_locked`) - ein Rollenwechsel verlangt einen neuen Szenariodurchlauf (Etappe 6).
 * Instanziiert bei jeder erfolgreichen Wahl den rollenspezifischen Ausgangsbestand
 * (`demo_role_instances`, ersetzt eine zuvor gewählte, noch ungesperrte Rolle).
 */
export async function selectRoleForSession(db: Db, sessionId: string, scenario: ScenarioId, roleId: string): Promise<SelectRoleResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from ${sessions} where ${sessions.id} = ${sessionId} for update`);
    const [session] = await tx.select({ roleLockedAt: sessions.roleLockedAt, reservedUntil: sessions.reservedUntil }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (session?.roleLockedAt) {
      return { ok: false, error: "role_locked" };
    }

    const [role] = await tx.select().from(demoRoles).where(eq(demoRoles.id, roleId)).limit(1);
    if (!role || role.scenario !== scenario) {
      return { ok: false, error: "role_not_found" };
    }

    await tx.update(sessions).set({ selectedRoleId: roleId }).where(eq(sessions.id, sessionId));

    // Ersetzt eine zuvor (noch ungesperrt) gewählte andere Rolle - es existiert je Sitzung
    // immer höchstens eine instanziierte Rollenkopie.
    await tx.delete(demoRoleInstances).where(eq(demoRoleInstances.sessionId, sessionId));
    const budgetEnd = session?.reservedUntil ?? new Date(Date.now() + ROLE_INSTANCE_RETENTION_MS);
    await tx.insert(demoRoleInstances).values({
      sessionId,
      roleId,
      data: role.seed,
      deleteAfter: new Date(budgetEnd.getTime() + ROLE_INSTANCE_RETENTION_MS),
    });

    return { ok: true, role: toRoleView(role) };
  });
}

export interface RoleListItem {
  id: string;
  displayName: string;
  summary: string;
  visibleIds: string[];
}

function extractVisibleIds(seed: unknown): string[] {
  if (seed && typeof seed === "object" && "visibleIds" in seed) {
    const value = (seed as { visibleIds?: unknown }).visibleIds;
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      return value;
    }
  }
  return [];
}

/**
 * Öffentliche Rollenliste vor Sitzungsbeginn (Auftrag E8-02 §2): nur `id`/`displayName`/
 * `summary` und die ausdrücklich freigegebenen Testkennungen (`seed.visibleIds`) - nie der
 * restliche Seed-Inhalt und nie `contact` (Briefing §0.3: keine Kontaktdaten vor Sitzungsstart).
 * Leere Liste, wenn für das Szenario keine Rollen geseedet sind (z. B. `shop`, das seine eigene
 * Kundenwahl behält, oder ein Szenario vor E8-03/05/07).
 */
export async function listRolesForScenario(db: DbOrTx, scenario: ScenarioId, lang: ReleasedWebLanguage = "de"): Promise<RoleListItem[]> {
  const rows = await db.select().from(demoRoles).where(eq(demoRoles.scenario, scenario)).orderBy(asc(demoRoles.id));
  return rows.map((row) => ({
    id: row.id,
    displayName: roleDisplayNameText(row.id, row.displayName, lang),
    summary: roleSummaryText(row.id, row.summary, lang),
    visibleIds: extractVisibleIds(row.seed),
  }));
}

export interface GetRoleResult {
  role: SessionRoleView | null;
  locked: boolean;
}

/** Werkzeuge lesen den Rollenkontext immer aus der Sitzung (Briefing §0.3), nie aus einer frei übergebenen ID. */
export async function getRoleForSession(db: DbOrTx, sessionId: string): Promise<GetRoleResult> {
  const [session] = await db.select({ selectedRoleId: sessions.selectedRoleId, roleLockedAt: sessions.roleLockedAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  if (!session?.selectedRoleId) {
    return { role: null, locked: Boolean(session?.roleLockedAt) };
  }
  const [role] = await db.select().from(demoRoles).where(eq(demoRoles.id, session.selectedRoleId)).limit(1);
  return { role: role ? toRoleView(role) : null, locked: Boolean(session.roleLockedAt) };
}

/**
 * Sperrt die Rollenwahl der Sitzung dauerhaft (Auftrag E8-01 §2: "nach der ersten
 * Schreibaktion"). Atomar per `WHERE role_locked_at IS NULL` - ein zweiter, gleichzeitiger
 * Aufruf ändert nichts mehr (bereits gesperrt), kein Unterschied im Ergebnis.
 */
export async function markSessionWriteAction(db: DbOrTx, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ roleLockedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.roleLockedAt)));
}

/**
 * Verkürzt `demo_role_instances.delete_after` auf das tatsächliche Sitzungsende + 24h (Auftrag
 * E8-01 §3) - aufgerufen an denselben Stellen wie `releaseAllReservationsForSession`
 * (`/end`, `checkAndExpireIfNeeded`, `expireStaleSessions`, `abortOrphanedSessions`,
 * `activateEmergencyStop`). Nur eine Verkürzung (`gt`-Vergleich), nie eine Verlängerung.
 */
export async function tightenRoleInstanceRetention(db: DbOrTx, sessionId: string, endedAt: Date): Promise<void> {
  const deleteAfter = new Date(endedAt.getTime() + ROLE_INSTANCE_RETENTION_MS);
  await db
    .update(demoRoleInstances)
    .set({ deleteAfter })
    .where(and(eq(demoRoleInstances.sessionId, sessionId), gt(demoRoleInstances.deleteAfter, deleteAfter)));
}

/** Fristenlauf (Auftrag E8-01 §3): löscht abgelaufene Rolleninstanzen, analog `lib/retention.ts`. */
export async function expireRoleInstances(db: Db): Promise<number> {
  const now = new Date();
  const deleted = await db.delete(demoRoleInstances).where(lte(demoRoleInstances.deleteAfter, now)).returning({ sessionId: demoRoleInstances.sessionId });
  return deleted.length;
}
