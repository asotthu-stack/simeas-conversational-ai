import { and, asc, eq, lt } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { analysisJobs } from "../../db/schema.js";

/** Auftrag E7-04 §3: "mit Ablauf der Beanspruchung nach 30 min". */
const ANALYSIS_CLAIM_TTL_MS = 30 * 60 * 1000;

/**
 * Fällt eine abgelaufene Beanspruchung auf `queued` zurück (Auftrag E7-04 §3/§7: "abgelaufene
 * Beanspruchung fällt zurück auf queued") - ein abgestürzter oder hängender Agentenlauf
 * blockiert einen Auftrag dadurch nicht dauerhaft. Läuft sowohl direkt vor jedem
 * `claimNextAnalysisJob`-Aufruf (echtes Verhalten) als auch eigenständig aufrufbar (Tests
 * können `claimedAt` gezielt in die Vergangenheit setzen und dann direkt prüfen, ohne 30
 * Minuten zu warten - analog `expireRetainedData`).
 */
export async function reclaimExpiredAnalysisJobs(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - ANALYSIS_CLAIM_TTL_MS);
  const rows = await db
    .update(analysisJobs)
    .set({ state: "queued", claimedAt: null, claimedBy: null })
    .where(and(eq(analysisJobs.state, "claimed"), lt(analysisJobs.claimedAt, cutoff)))
    .returning({ id: analysisJobs.id });
  return rows.length;
}

/**
 * Holt genau einen wartenden Auftrag atomar (Auftrag E7-04 §3: "holt genau einen wartenden
 * Auftrag, atomar" - Test: zwei parallele Aufrufe (`Promise.all`) bekommen verschiedene
 * Aufträge). `SELECT ... FOR UPDATE SKIP LOCKED` innerhalb einer Transaktion: eine zweite,
 * gleichzeitig laufende Transaktion überspringt eine bereits von der ersten gesperrte Zeile
 * statt zu warten oder denselben Auftrag ein zweites Mal zu liefern - der Postgres-Standardweg
 * für eine Arbeits-Warteschlange mit mehreren Konsumenten (hier: mehrere gleichzeitig laufende
 * Development-Agenten).
 */
export async function claimNextAnalysisJob(db: Db, agentAdminUserId: string): Promise<typeof analysisJobs.$inferSelect | null> {
  await reclaimExpiredAnalysisJobs(db);
  return db.transaction(async (tx) => {
    const [candidate] = await tx
      .select()
      .from(analysisJobs)
      .where(eq(analysisJobs.state, "queued"))
      .orderBy(asc(analysisJobs.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!candidate) {
      return null;
    }
    const [claimed] = await tx
      .update(analysisJobs)
      .set({ state: "claimed", claimedAt: new Date(), claimedBy: agentAdminUserId })
      .where(eq(analysisJobs.id, candidate.id))
      .returning();
    return claimed;
  });
}
