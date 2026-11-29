import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { demoAppointments, demoCalendarResources, demoRoleInstances, demoRoles, demoServiceOrders, sessions } from "../src/db/schema.js";
import { civilDateTimeToUtc, formatCivilDate, nthUpcomingBusinessDay, parseCivilDate, t0Offset } from "../src/lib/demo-dates.js";
import { ensureServiceOrdersMaterialized } from "../src/lib/service.js";
import { SUPPORT_ROLES } from "../src/seed-data/support.js";
import { generateSessionToken, hashToken } from "../src/lib/session-token.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - T0-Übersetzungstests der Service-Seeds (Auftrag E8-03 §10) werden übersprungen.");
}

const BUSINESS_HOURS = { "1": { start: "08:00", end: "17:00" }, "2": { start: "08:00", end: "17:00" }, "3": { start: "08:00", end: "17:00" }, "4": { start: "08:00", end: "17:00" }, "5": { start: "08:00", end: "17:00" } };

type TestDb = ReturnType<typeof createDbClient>["db"];

async function insertTeams(db: TestDb): Promise<void> {
  for (const resourceKey of ["team-a", "team-b"]) {
    await db
      .insert(demoCalendarResources)
      .values({ scenario: "support", resourceKey, displayName: resourceKey, businessHours: BUSINESS_HOURS, slotMinutes: 30 })
      .onConflictDoUpdate({ target: [demoCalendarResources.scenario, demoCalendarResources.resourceKey], set: { businessHours: BUSINESS_HOURS, slotMinutes: 30 } });
  }
}

async function materializeRoleAt(db: TestDb, roleId: string, seed: (typeof SUPPORT_ROLES)[number]["seed"], t0Date: string) {
  const roleRowId = `${roleId}-${t0Date}`;
  await db.insert(demoRoles).values({ id: roleRowId, scenario: "support", displayName: "x", summary: "x", contact: "x@example.com", seed }).onConflictDoUpdate({ target: demoRoles.id, set: { seed } });
  const [session] = await db
    .insert(sessions)
    .values({
      env: "test",
      scenario: "support",
      mode: "dry",
      state: "active",
      sessionTokenHash: hashToken(generateSessionToken()),
      budgetSeconds: 900,
      reservedUntil: new Date(Date.now() + 900_000),
      t0Date,
      selectedRoleId: roleRowId,
    })
    .returning({ id: sessions.id });
  await db.insert(demoRoleInstances).values({ sessionId: session.id, roleId: roleRowId, data: seed, deleteAfter: new Date(Date.now() + 86_400_000) });
  await ensureServiceOrdersMaterialized(db, session.id, roleRowId);
  return session.id;
}

/**
 * Auftrag E8-03 §10: T0-Übersetzung der echten Seeds (`seed-data/support.ts`) über mehrere
 * T0-Beispieldaten hinweg, ausdrücklich inklusive eines Wochenendfalls (Jonas' `T0-2`) und der
 * beiden mitteleuropäischen Zeitumstellungen 2026 (Frühling 29.03., Herbst 25.10.).
 */
describe.skipIf(!realDatabaseUrl)("T0-Übersetzung der Service-Seeds (Auftrag E8-03 §2/§10, Briefing §0.4)", () => {
  const leaSeed = SUPPORT_ROLES.find((r) => r.id === "SV-C101")!.seed;
  const jonasSeed = SUPPORT_ROLES.find((r) => r.id === "SV-C102")!.seed;

  const T0_CASES = [
    "2026-01-05", // Montag
    "2026-01-02", // Freitag
    "2026-01-03", // Samstag (T0-2 fällt für Jonas auf einen Donnerstag; für Lea "2. Werktag" normal)
    "2026-03-26", // Donnerstag vor der Frühjahrs-Zeitumstellung (29.03.2026)
    "2026-03-29", // Der Umstellungstag selbst (Sonntag, 02:00->03:00 MESZ)
    "2026-10-22", // Donnerstag vor der Herbst-Zeitumstellung (25.10.2026)
    "2026-10-25", // Der Umstellungstag selbst (Sonntag, 03:00->02:00 MEZ)
  ];

  it.each(T0_CASES)("Lea (SV-C101): 'zweiter kommender Werktag 09:00-10:30' materialisiert korrekt für T0=%s", async (t0DateStr) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const t0 = parseCivilDate(t0DateStr);
    const expectedDate = nthUpcomingBusinessDay(t0, 2);
    const expectedStartUtc = civilDateTimeToUtc(expectedDate, 9, 0);
    const expectedEndUtc = civilDateTimeToUtc(expectedDate, 10, 30);

    const sessionId = await materializeRoleAt(db, "SV-C101", leaSeed, t0DateStr);
    const [order] = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
    expect(order.status).toBe("appointment_confirmed");
    const [appt] = await db.select().from(demoAppointments).where(eq(demoAppointments.id, order.appointmentId!));
    expect(appt.startsAt.toISOString()).toBe(expectedStartUtc.toISOString());
    expect(appt.endsAt.toISOString()).toBe(expectedEndUtc.toISOString());
    expect(formatCivilDate(expectedDate) >= t0DateStr).toBe(true);

    await close();
  });

  it.each(T0_CASES)("Jonas (SV-C102): 'T0-2 Kalendertage' materialisiert korrekt (auch am Wochenende) für T0=%s", async (t0DateStr) => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    await insertTeams(db);
    const t0 = parseCivilDate(t0DateStr);
    const expectedDate = t0Offset(t0, -2);
    const expectedStartUtc = civilDateTimeToUtc(expectedDate, 10, 0);

    const sessionId = await materializeRoleAt(db, "SV-C102", jonasSeed, t0DateStr);
    const [order] = await db.select().from(demoServiceOrders).where(eq(demoServiceOrders.sessionId, sessionId));
    expect(order.status).toBe("completed");
    const [appt] = await db.select().from(demoAppointments).where(eq(demoAppointments.id, order.appointmentId!));
    expect(appt.startsAt.toISOString()).toBe(expectedStartUtc.toISOString());

    await close();
  });
});
