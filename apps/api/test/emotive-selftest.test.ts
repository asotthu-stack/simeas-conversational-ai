import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoRoles } from "../src/db/schema.js";
import { EMOTIVE_ROLES } from "../src/seed-data/emotive.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Selbsttest (Auftrag E15-02 §3) wird übersprungen.");
}

describe.skipIf(!realDatabaseUrl)("GET /api/internal/selftest?scenario=dry-active&demo=emotive (Auftrag E15-02 §3)", () => {
  // E15-09e (B-15): in jeder Sitzungssprache, damit der Prüfer nicht wieder an einer Sprache hängt.
  it.each(["de", "en", "hu"] as const)("läuft den kompletten Durchlauf ohne übersprungene oder fehlgeschlagene Schritte (%s)", async (lang) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    for (const role of EMOTIVE_ROLES) {
      await db
        .insert(demoRoles)
        .values(role)
        .onConflictDoUpdate({ target: demoRoles.id, set: { scenario: "emotive", displayName: role.displayName, summary: role.summary, contact: role.contact, seed: role.seed } });
    }
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET: "n8n-secret-emotive-selftest" }));
    try {
      const response = await app.inject({ method: "GET", url: `/api/internal/selftest?scenario=dry-active&demo=emotive&lang=${lang}` });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { demo: string; state: string; selftest: { ok: boolean; failed: number; skipped: number; steps: Array<{ step: string; status: string }> } };
      expect(body.demo).toBe("emotive");
      expect(body.state).toBe("active");
      const failing = body.selftest.steps.filter((s) => s.status !== "passed");
      expect(failing).toEqual([]);
      expect(body.selftest).toMatchObject({ ok: true, failed: 0, skipped: 0 });
      const names = body.selftest.steps.map((s) => s.step);
      for (const required of ["context", "find_morning", "offer", "offer_expired", "slot_taken", "stale_version", "book", "book_repeat", "create_case", "create_case_idempotent", "request_handoff", "spoken_times"]) {
        expect(names).toContain(required);
      }
    } finally {
      await app.close();
      await close();
    }
  });
});
