import { eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client.js";
import { runtimeSettings } from "../../db/schema.js";

export const OPS_CHECK_STATUSES = ["ok", "warn", "crit"] as const;
export type OpsCheckStatus = (typeof OPS_CHECK_STATUSES)[number];

export interface OpsCheckInput {
  key: string;
  status: OpsCheckStatus;
  message: string;
}

export interface OpsCheckTransition {
  key: string;
  status: OpsCheckStatus;
  message: string;
  previousStatus: OpsCheckStatus | null;
  notify: boolean;
  reason: "transition" | "repeat_crit" | "none";
}

/** Interner Schlüssel (Auftrag E12-04c §3), wie `EMERGENCY_STOP_KEY`/`CREDITS_ALERT_STATE` NICHT über PATCH /api/admin/settings änderbar. */
const OPS_ALERT_STATE_KEY = "OPS_ALERT_STATE";
const REPEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface StoredCheckState {
  status: OpsCheckStatus;
  lastNotifiedStatus: OpsCheckStatus | null;
  lastNotifiedAt: string | null;
}
type StoredState = Record<string, StoredCheckState>;

async function readState(db: DbOrTx): Promise<StoredState> {
  const [row] = await db.select().from(runtimeSettings).where(eq(runtimeSettings.key, OPS_ALERT_STATE_KEY)).limit(1);
  return (row?.value as StoredState | undefined) ?? {};
}

async function writeState(db: DbOrTx, state: StoredState): Promise<void> {
  await db
    .insert(runtimeSettings)
    .values({ key: OPS_ALERT_STATE_KEY, value: state, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value: state, updatedAt: new Date(), updatedBy: null } });
}

/**
 * Auftrag E12-04c §3 ("Entprellung"): Mail nur bei Zustandswechsel je Prüfpunkt (jeder Wechsel
 * zwischen ok/warn/krit, nicht nur die beiden im Auftrag als Beispiel genannten Übergänge
 * ok->warn/krit und krit->ok - eine Eskalation warn->krit soll genauso eine Mail auslösen),
 * zusätzlich höchstens eine Wiederholungsmail je anhaltendem kritischem Zustand pro 24h. Der
 * allererste jemals beobachtete "ok"-Zustand eines Prüfpunkts löst keine Mail aus (kein
 * `previousStatus`, sonst würde der erste Lauf nach der Einrichtung für jeden Prüfpunkt mailen).
 *
 * Zustand liegt in `runtime_settings` (Schlüssel OPS_ALERT_STATE) - wie beim bestehenden
 * `CREDITS_ALERT_STATE`/`EMERGENCY_STOP` keine neue Tabelle/Migration nötig, und je Umgebung
 * (test/prod) durch die ohnehin getrennte Datenbank isoliert.
 */
export async function evaluateOpsChecks(db: DbOrTx, checks: readonly OpsCheckInput[]): Promise<{ transitions: OpsCheckTransition[]; state: StoredState }> {
  const state = await readState(db);
  const transitions: OpsCheckTransition[] = [];
  const now = new Date();

  for (const check of checks) {
    const prior = state[check.key];
    const previousStatus = prior?.status ?? null;
    let notify = false;
    let reason: OpsCheckTransition["reason"] = "none";

    if (check.status !== previousStatus) {
      if (check.status !== "ok" || previousStatus !== null) {
        notify = true;
        reason = "transition";
      }
    } else if (check.status === "crit" && prior?.lastNotifiedAt) {
      const sinceLastNotify = now.getTime() - new Date(prior.lastNotifiedAt).getTime();
      if (sinceLastNotify >= REPEAT_INTERVAL_MS) {
        notify = true;
        reason = "repeat_crit";
      }
    }

    transitions.push({ key: check.key, status: check.status, message: check.message, previousStatus, notify, reason });

    state[check.key] = {
      status: check.status,
      lastNotifiedStatus: notify ? check.status : prior?.lastNotifiedStatus ?? null,
      lastNotifiedAt: notify ? now.toISOString() : prior?.lastNotifiedAt ?? null,
    };
  }

  await writeState(db, state);
  return { transitions, state };
}

/** Nur für Tests: liest den rohen Zustand, ohne ihn zu verändern. */
export async function readOpsAlertStateForTests(db: DbOrTx): Promise<StoredState> {
  return readState(db);
}
