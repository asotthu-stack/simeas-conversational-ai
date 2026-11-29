import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { buildServer } from "../src/server.js";
import { insertEmotiveSession } from "./emotive-helpers.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Sitzungsrouten-Tests (Auftrag E15-01 §3) werden übersprungen.");
}

function config() {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl });
}

describe.skipIf(!realDatabaseUrl)("GET /api/session/:id/emotive/state und POST .../emotive/feedback (Auftrag E15-01 §3)", () => {
  it("liefert vor der Rollenwahl einen leeren Zustand", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db, null);
    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/emotive/state`, headers: { authorization: `Bearer ${session.token}` } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ role: null, patient: null, appointments: [], activeOffer: null, cases: [], handoff: null, feedback: null, outbox: [] });
    await app.close();
    await close();
  });

  it("liefert nach der Rollenwahl Patientin und abgesagten Termin; Token auch per ?token=", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db, "EM-R03");
    const response = await app.inject({ method: "GET", url: `/api/session/${session.id}/emotive/state?token=${session.token}` });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.role).toMatchObject({ id: "EM-R03", displayName: "Unsicher und mit vielen Rückfragen" });
    expect(body.patient).toEqual({ demoId: "EMO-DEMO-001", displayName: "Erika Beispiel", version: 1 });
    expect(body.appointments).toHaveLength(1);
    expect(body.appointments[0]).toMatchObject({ label: "Kontrolltermin", state: "cancelled" });
    // Der Spielhinweis für den Agenten gehört nicht in die Oberflächen-Sicht.
    expect(JSON.stringify(body)).not.toContain("rolePlayHint");
    await app.close();
    await close();
  });

  it("401 ohne Token, mit fremdem Token, mit Token einer Sitzung eines anderen Szenarios", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const a = await insertEmotiveSession(db);
    const b = await insertEmotiveSession(db);
    const hotel = await insertEmotiveSession(db, null, { scenario: "hotel" });

    expect((await app.inject({ method: "GET", url: `/api/session/${a.id}/emotive/state` })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `/api/session/${a.id}/emotive/state`, headers: { authorization: `Bearer ${b.token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `/api/session/${hotel.id}/emotive/state`, headers: { authorization: `Bearer ${hotel.token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: `/api/session/${a.id}/emotive/feedback`, payload: { takenSeriously: "yes", pace: "ok", nextStepClear: "yes" } })).statusCode).toBe(401);
    await app.close();
    await close();
  });

  it("ungültige UUID -> 401 vor jeder Datenbankabfrage (requireUuidParam)", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: "postgres://invalid" }));
    for (const [method, url] of [
      ["GET", "/api/session/foobar/emotive/state"],
      ["POST", "/api/session/foobar/emotive/feedback"],
    ] as const) {
      const response = await app.inject({ method, url, headers: { authorization: "Bearer irrelevant" }, payload: method === "POST" ? {} : undefined });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Sitzungstoken ungültig." } });
    }
    await app.close();
  });

  it("Feedback: drei Pflichtwerte, Kommentar <= 300 Zeichen, zweiter Aufruf überschreibt den ersten", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(config());
    const session = await insertEmotiveSession(db);
    const headers = { authorization: `Bearer ${session.token}` };
    const post = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/session/${session.id}/emotive/feedback`, headers, payload });

    expect((await post({ takenSeriously: "yes", pace: "ok" })).statusCode).toBe(400);
    expect((await post({ takenSeriously: "maybe", pace: "ok", nextStepClear: "yes" })).statusCode).toBe(400);
    expect((await post({ takenSeriously: "yes", pace: "ok", nextStepClear: "yes", comment: "x".repeat(301) })).statusCode).toBe(400);

    expect((await post({ takenSeriously: "no", pace: "too_fast", nextStepClear: "no", comment: "x".repeat(300) })).statusCode).toBe(200);
    const second = await post({ takenSeriously: "partly", pace: "too_slow", nextStepClear: "yes" });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ ok: true, feedback: { takenSeriously: "partly", pace: "too_slow", nextStepClear: "yes", comment: null } });

    const state = await app.inject({ method: "GET", url: `/api/session/${session.id}/emotive/state`, headers });
    expect(state.json().feedback).toEqual({ takenSeriously: "partly", pace: "too_slow", nextStepClear: "yes", comment: null });
    await app.close();
    await close();
  });
});
