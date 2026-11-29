import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RoleListResponseSchema } from "@simeas/shared";
import { createDbClient } from "../src/db/client.js";
import { demoRoles } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - GET /api/session/roles-Tests (Auftrag E8-02 §2) werden übersprungen.");
}

async function insertRole(db: ReturnType<typeof createDbClient>["db"], overrides: Partial<typeof demoRoles.$inferInsert> = {}): Promise<string> {
  const id = overrides.id ?? `SV-TEST-${randomUUID().slice(0, 8)}`;
  await db.insert(demoRoles).values({
    id,
    scenario: "support",
    displayName: "Testrolle",
    summary: "Kurzanliegen für die Startkarte",
    contact: "lea.sommer@example.com",
    seed: { orders: [{ ref: "SV-O101", status: "confirmed" }], visibleIds: ["SV-O101"] },
    ...overrides,
  });
  return id;
}

describe.skipIf(!realDatabaseUrl)("GET /api/session/roles (Auftrag E8-02 §2)", () => {
  it("returns only id/displayName/summary/visibleIds for the requested scenario - never contact or the rest of the seed", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db);
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));

    const response = await app.inject({ method: "GET", url: "/api/session/roles?scenario=support" });
    expect(response.statusCode).toBe(200);
    const body = RoleListResponseSchema.parse(response.json());
    const entry = body.roles.find((role) => role.id === roleId);
    expect(entry).toEqual({ id: roleId, displayName: "Testrolle", summary: "Kurzanliegen für die Startkarte", visibleIds: ["SV-O101"] });
    expect(JSON.stringify(entry)).not.toContain("example.com");
    expect(JSON.stringify(entry)).not.toContain("confirmed");

    await app.close();
    await close();
  });

  it("does not require a session token (public route)", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    const response = await app.inject({ method: "GET", url: "/api/session/roles?scenario=support" });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  it("liefert für emotive die Demo-Identität aus dem Backend, für andere Szenarien keine (Auftrag E15-04a)", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    const emotive = RoleListResponseSchema.parse((await app.inject({ method: "GET", url: "/api/session/roles?scenario=emotive&language=de" })).json());
    expect(emotive.demoIdentity).toEqual({ patientName: "Erika Beispiel", patientId: "EMO-DEMO-001", cancelledAppointmentLabel: "Kontrolltermin" });
    const hotel = RoleListResponseSchema.parse((await app.inject({ method: "GET", url: "/api/session/roles?scenario=hotel" })).json());
    expect(hotel.demoIdentity).toBeUndefined();
    await app.close();
  });

  it("returns an empty list for a scenario with no seeded roles", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    const response = await app.inject({ method: "GET", url: "/api/session/roles?scenario=shop" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ roles: [] });
    await app.close();
  });

  it("defaults visibleIds to an empty array when the seed does not declare any", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const roleId = await insertRole(db, { id: `HT-TEST-${randomUUID().slice(0, 8)}`, scenario: "hotel", seed: { guests: 2 } });
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));

    const response = await app.inject({ method: "GET", url: "/api/session/roles?scenario=hotel" });
    const body = RoleListResponseSchema.parse(response.json());
    expect(body.roles.find((role) => role.id === roleId)).toEqual({ id: roleId, displayName: "Testrolle", summary: "Kurzanliegen für die Startkarte", visibleIds: [] });

    await app.close();
    await close();
  });

  it("Auftrag E10-02b/E10-02b2 §2.3: liefert summary auf Englisch für language=en, Eigenname (displayName) bleibt unverändert", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    // Upsert statt insertRole()/plain insert: "SV-C101" ist ein echter geseedeter Rollencode
    // (seed-data/support.ts) - könnte in simeas_vitest schon existieren (anders als die
    // synthetischen `SV-TEST-…`-IDs der übrigen Tests in dieser Datei).
    await db
      .insert(demoRoles)
      .values({ id: "SV-C101", scenario: "support", displayName: "Lea Sommer", summary: "Termin für die Büroreinigung verschieben", contact: "lea.sommer@example.com", seed: { orders: [{ ref: "SV-O101", status: "confirmed" }], visibleIds: ["SV-O101"] } })
      .onConflictDoUpdate({
        target: demoRoles.id,
        set: { scenario: "support", displayName: "Lea Sommer", summary: "Termin für die Büroreinigung verschieben", seed: { orders: [{ ref: "SV-O101", status: "confirmed" }], visibleIds: ["SV-O101"] } },
      });
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));

    const response = await app.inject({ method: "GET", url: "/api/session/roles?scenario=support&language=en" });
    expect(response.statusCode).toBe(200);
    const body = RoleListResponseSchema.parse(response.json());
    const entry = body.roles.find((role) => role.id === "SV-C101");
    expect(entry).toEqual({ id: "SV-C101", displayName: "Lea Sommer", summary: "Reschedule the office cleaning appointment", visibleIds: ["SV-O101"] });

    await app.close();
    await close();
  });

  it("rejects a missing or invalid scenario with 400", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl }));
    const missing = await app.inject({ method: "GET", url: "/api/session/roles" });
    expect(missing.statusCode).toBe(400);
    const invalid = await app.inject({ method: "GET", url: "/api/session/roles?scenario=not-a-scenario" });
    expect(invalid.statusCode).toBe(400);
    await app.close();
  });
});
