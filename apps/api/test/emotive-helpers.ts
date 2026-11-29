import { expect } from "vitest";
import type { createDbClient } from "../src/db/client.js";
import { demoRoles, sessions } from "../src/db/schema.js";
import { computeT0, formatCivilDate } from "../src/lib/demo-dates.js";
import { resetEmotiveForRole } from "../src/lib/emotive.js";
import { selectRoleForSession } from "../src/lib/roles.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";
import { EMOTIVE_ROLES } from "../src/seed-data/emotive.js";

type TestDb = ReturnType<typeof createDbClient>["db"];
export const TODAY_T0 = formatCivilDate(computeT0());

/**
 * Legt eine `emotive`-Sitzung an und wählt (optional) eine Startkarte. Die Rollenzeilen werden per
 * Upsert bereitgestellt - kein Seed-Lauf gegen `simeas_vitest` nötig.
 */
export async function insertEmotiveSession(
  db: TestDb,
  roleId: string | null = "EM-R01",
  opts: { hideHint?: boolean; t0Date?: string; scenario?: string; mode?: string } = {},
): Promise<{ id: string; token: string }> {
  for (const role of EMOTIVE_ROLES) {
    await db
      .insert(demoRoles)
      .values(role)
      .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "emotive", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
  }
  const token = generateSessionToken();
  const [row] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: opts.scenario ?? "emotive",
      mode: opts.mode ?? "dry",
      state: "active",
      sessionTokenHash: hashToken(token),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      startedAt: new Date(),
      t0Date: opts.t0Date ?? TODAY_T0,
    })
    .returning({ id: sessions.id });
  if (roleId) {
    const selected = await selectRoleForSession(db, row.id, "emotive", roleId);
    expect(selected.ok).toBe(true);
    await resetEmotiveForRole(db, row.id, { hideHint: opts.hideHint });
  }
  return { id: row.id, token };
}

