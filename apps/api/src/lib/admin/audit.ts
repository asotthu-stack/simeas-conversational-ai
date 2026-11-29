import type { Db, DbOrTx } from "../../db/client.js";
import { adminAudit, type AdminRole } from "../../db/schema.js";

export interface AuditInput {
  adminUserId: string | null;
  /** Handelnde Rolle (Auftrag E7-01e §5) - macht jede Aktion des Agentenzugangs im Änderungsprotokoll erkennbar. */
  actorRole?: AdminRole | null;
  action: string;
  target?: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  ipHash?: string;
}

/**
 * Append-only Änderungsprotokoll (Auftrag E7-01 §2). Absichtlich nur `insert`
 * in dieser Datei - `test/admin-audit-append-only.test.ts` prüft per
 * Quelltextsuche, dass im gesamten `src`-Baum kein `.update(adminAudit` oder
 * `.delete(adminAudit` vorkommt.
 */
export async function insertAudit(db: Db | DbOrTx, input: AuditInput): Promise<void> {
  await db.insert(adminAudit).values({
    adminUserId: input.adminUserId,
    actorRole: input.actorRole ?? null,
    action: input.action,
    target: input.target ?? null,
    oldValue: input.oldValue === undefined ? null : (input.oldValue as Record<string, unknown>),
    newValue: input.newValue === undefined ? null : (input.newValue as Record<string, unknown>),
    reason: input.reason ?? null,
    ipHash: input.ipHash ?? null,
  });
}
