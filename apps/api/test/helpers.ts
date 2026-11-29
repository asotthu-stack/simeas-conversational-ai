import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ScenarioId } from "@simeas/shared";
import { and, eq, like } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Config } from "../src/config.js";
import type { Db } from "../src/db/client.js";
import { adminUsers, runtimeSettings } from "../src/db/schema.js";
import { persistAdminAccount, prepareAdminSetup } from "../src/lib/admin/accounts.js";
import { clearRuntimeSettingsCacheForTests, DEFAULT_SCENARIOS_ENABLED } from "../src/lib/admin/runtime-settings.js";
import { ADMIN_AGENT_TOKEN_HEADER, generateAdminToken, hashAdminToken } from "../src/lib/admin/session.js";
import { generateTotpCode } from "../src/lib/admin/totp.js";

const TEST_QUOTA_FALLBACK = { maxMinutesPerDay: 100_000, maxMinutesPerMonth: 100_000 };
let cachedTestQuotaOverride: typeof TEST_QUOTA_FALLBACK | undefined;

/**
 * Liest die von `global-setup.ts` einmal je Lauf geschriebene, auf den tatsächlichen Bestand
 * bezogene Quote (Auftrag E8-10 §1, Befund A-01) - gecached, damit nicht jeder `testConfig()`-
 * Aufruf (in praktisch jeder Testdatei) erneut vom Dateisystem liest. Fehlt die Datei (kein
 * DATABASE_URL gesetzt, `pnpm test` ohne DB), fällt dies auf den bisherigen, praktisch
 * unbegrenzten Wert zurück.
 */
function readTestQuotaOverride(): typeof TEST_QUOTA_FALLBACK {
  if (cachedTestQuotaOverride) {
    return cachedTestQuotaOverride;
  }
  try {
    const raw = readFileSync(fileURLToPath(new URL("./.test-quota.json", import.meta.url)), "utf8");
    const parsed = JSON.parse(raw) as Partial<typeof TEST_QUOTA_FALLBACK>;
    if (typeof parsed.maxMinutesPerDay === "number" && typeof parsed.maxMinutesPerMonth === "number") {
      cachedTestQuotaOverride = { maxMinutesPerDay: parsed.maxMinutesPerDay, maxMinutesPerMonth: parsed.maxMinutesPerMonth };
      return cachedTestQuotaOverride;
    }
  } catch {
    // Keine Datei (s. o.) oder unerwarteter Inhalt - Rückfall unten.
  }
  cachedTestQuotaOverride = TEST_QUOTA_FALLBACK;
  return cachedTestQuotaOverride;
}

/**
 * Zufällige Testnetz-Adresse (RFC 5737) für Tests, die eine simulierte
 * Besucher-IP brauchen. Zufällig statt fest kodiert, damit wiederholte
 * Testläufe gegen dieselbe (nicht zurückgesetzte) Datenbank nicht an
 * liegen gebliebenen "aktiven" Sitzungen aus einem früheren Lauf scheitern
 * (Auftrag E4-01: eine aktive Sitzung je Testcode/IP).
 */
export function randomTestIp(): string {
  const octet = () => 1 + Math.floor(Math.random() * 253);
  return `10.${octet()}.${octet()}.${octet()}`;
}

/**
 * Auftrag E7-01 §2: `runtime_settings` überschreibt den Env-Standard, sobald eine Zeile
 * existiert - für die dedizierte, nie zurückgesetzte Testdatenbank (`simeas_vitest`, siehe
 * `randomTestIp()`-Kommentar oben) heißt das: ein Test, der `config.X` direkt gegen das
 * erwartete Verhalten prüft (z. B. "MAINTENANCE_MODE:true wirkt"), muss vorher sicherstellen,
 * dass keine DB-Zeile (aus einem früheren Testlauf oder dem `?scenario=admin`-Selbsttest) den
 * Env-Wert überschreibt. Löscht ALLE Zeilen (nicht nur einzelne Schlüssel) und leert den
 * In-Prozess-Cache, damit der nächste `getSetting()`-Aufruf wieder frisch aus der (jetzt
 * leeren) Tabelle liest. Anders als `createTestAdmin` unten lässt sich das nicht auf ein
 * Testmuster eingrenzen: `runtime_settings`-Zeilen sind anonyme globale Overrides ohne
 * Testkennzeichen (Auftrag E7-01d §4) - der Schutz kommt hier ausschließlich aus dem
 * globalen Datenbank-Guard (`test/db-guard.ts`), der einen Lauf gegen jede Nicht-`_vitest`-DB
 * von vornherein verhindert.
 */
export async function resetRuntimeSettings(db: Db): Promise<void> {
  await db.delete(runtimeSettings);
  clearRuntimeSettingsCacheForTests();
}

/**
 * Auftrag E8-01 §1: `SCENARIOS_ENABLED` schaltet standardmäßig nur `shop` frei
 * (`DEFAULT_SCENARIOS_ENABLED`); Tests für `support`/`techsupport`/`hotel` (Rollenwahl,
 * Kalender, Werkzeugrahmen) müssen ihr Szenario selbst freischalten. Überschreibt gezielt nur
 * die übergebenen Schlüssel, ausgehend vom bekannten Standard (nicht vom aktuellen DB-Stand -
 * die Testdatenbank wird zwischen Läufen nie zurückgesetzt, siehe `resetRuntimeSettings` oben).
 */
export async function setScenariosEnabled(db: Db, overrides: Partial<Record<ScenarioId, boolean>>): Promise<void> {
  const value = { ...DEFAULT_SCENARIOS_ENABLED, ...overrides };
  await db
    .insert(runtimeSettings)
    .values({ key: "SCENARIOS_ENABLED", value, updatedAt: new Date(), updatedBy: null })
    .onConflictDoUpdate({ target: runtimeSettings.key, set: { value, updatedAt: new Date(), updatedBy: null } });
  clearRuntimeSettingsCacheForTests();
}

export interface TestAdmin {
  adminUserId: string;
  username: string;
  password: string;
  totpSecret: string;
  recoveryCodes: string[];
}

/**
 * Namensmuster für Testadmin-Konten (Auftrag E7-01d §4). `createTestAdmin` darf beim
 * Aufräumen NIE „alle" `admin_users`-Zeilen löschen (das hat am 22.09.2026 Andreas' echtes
 * Admin-Konto in `simeas_test` zerstört) - nur Zeilen, die diesem Muster entsprechen.
 */
export const ADMIN_TEST_USERNAME_PREFIX = "admin-test-";
const ADMIN_TEST_USERNAME_SQL_PATTERN = `${ADMIN_TEST_USERNAME_PREFIX}%`;

/**
 * Legt ein Testadmin-Konto direkt an (Auftrag E7-01 §5) - ohne CLI-I/O, für Tests. Räumt
 * zuerst vorhandene *eigene* Testkonten auf (Muster `admin-test-%`, s. o.): `persistAdminAccount`
 * erzwingt "genau ein Admin-Konto" (Konzept §7, wie die echte CLI es auch tut), ein liegen
 * gebliebenes Testkonto aus einem früheren Lauf würde den nächsten sonst blockieren. Ein
 * echtes, anders benanntes Admin-Konto (z. B. Andreas' eigenes) bleibt unangetastet - dann
 * schlägt `persistAdminAccount` unten mit einer klaren Fehlermeldung fehl statt eine reale
 * Zeile zu löschen. Nur in Tests vertretbar (Produktionscode nutzt ausschließlich die echte CLI).
 */
export async function createTestAdmin(db: Db, config: Config, overrides: Partial<Pick<TestAdmin, "username" | "password">> = {}): Promise<TestAdmin> {
  const username = overrides.username ?? `${ADMIN_TEST_USERNAME_PREFIX}${randomUUID()}`;
  if (!username.startsWith(ADMIN_TEST_USERNAME_PREFIX)) {
    throw new Error(`createTestAdmin: username muss mit "${ADMIN_TEST_USERNAME_PREFIX}" beginnen, war "${username}".`);
  }
  // Nur role="owner" (Auftrag E7-01e): ein per createTestAgent() angelegter Testagent (siehe
  // unten, eigenes Namensmuster) darf hier nie mitgelöscht werden, selbst wenn sein Name
  // zufällig auf dasselbe Präfix träfe.
  await db.delete(adminUsers).where(and(like(adminUsers.username, ADMIN_TEST_USERNAME_SQL_PATTERN), eq(adminUsers.role, "owner")));
  const password = overrides.password ?? "test-admin-password-123";
  const prepared = prepareAdminSetup(username);
  const result = await persistAdminAccount(db, config, { username, password }, prepared);
  return { adminUserId: result.adminUserId, username, password, totpSecret: prepared.totpSecret, recoveryCodes: prepared.recoveryCodes };
}

export interface TestAgent {
  adminUserId: string;
  username: string;
  token: string;
}

const ADMIN_TEST_AGENT_USERNAME_PREFIX = "admin-test-agent-";

/**
 * Legt den (einzigen) Testagenten direkt an (Auftrag E7-01e §9) - ohne CLI-I/O, für Tests.
 * Eigenes Namensmuster (`admin-test-agent-%`, nie `admin-test-%`), damit `createTestAdmin`s
 * eigene Aufräumlogik (oben) einen Testagenten nie versehentlich mitlöscht - beide Helfer
 * räumen nur ihre eigene Rolle auf.
 */
export async function createTestAgent(db: Db): Promise<TestAgent> {
  await db.delete(adminUsers).where(eq(adminUsers.role, "agent"));
  const token = generateAdminToken();
  const [row] = await db
    .insert(adminUsers)
    .values({ username: `${ADMIN_TEST_AGENT_USERNAME_PREFIX}${randomUUID()}`, role: "agent", authKind: "token", agentTokenHash: hashAdminToken(token) })
    .returning({ id: adminUsers.id, username: adminUsers.username });
  return { adminUserId: row.id, username: row.username, token };
}

/** Header für eine authentifizierte Anfrage des Agentenzugangs (Auftrag E7-01e §3: kein Cookie, kein CSRF). */
export function adminAgentHeaders(agent: Pick<TestAgent, "token">): Record<string, string> {
  return { [ADMIN_AGENT_TOKEN_HEADER]: agent.token };
}

/**
 * Führt den vollständigen Login-Ablauf gegen die echten Routen aus (Auftrag E7-01 §1: Passwort
 * -> TOTP -> Cookie) und liefert Header, die eine authentifizierte, CSRF-gültige Folgeanfrage
 * direkt verwenden kann (`app.inject({..., headers})`).
 */
export async function adminLogin(
  app: FastifyInstance,
  admin: Pick<TestAdmin, "username" | "password" | "totpSecret">,
  origin = "http://localhost:5173",
): Promise<{ headers: Record<string, string>; sessionCookie: string; csrfCookie: string }> {
  const loginRes = await app.inject({ method: "POST", url: "/api/admin/login", payload: { username: admin.username, password: admin.password }, headers: { origin } });
  if (loginRes.statusCode !== 200) {
    throw new Error(`adminLogin: /login fehlgeschlagen (${loginRes.statusCode}): ${loginRes.body}`);
  }
  const { pendingToken } = loginRes.json() as { pendingToken: string };

  const totpRes = await app.inject({
    method: "POST",
    url: "/api/admin/login/totp",
    payload: { pendingToken, code: generateTotpCode(admin.totpSecret) },
    headers: { origin },
  });
  if (totpRes.statusCode !== 200) {
    throw new Error(`adminLogin: /login/totp fehlgeschlagen (${totpRes.statusCode}): ${totpRes.body}`);
  }
  const sessionCookie = totpRes.cookies.find((c) => c.name === "simeas_admin")?.value;
  const csrfCookie = totpRes.cookies.find((c) => c.name === "simeas_admin_csrf")?.value;
  if (!sessionCookie || !csrfCookie) {
    throw new Error("adminLogin: Cookies fehlen in der Antwort.");
  }
  return {
    sessionCookie,
    csrfCookie,
    headers: { origin, cookie: `simeas_admin=${sessionCookie}; simeas_admin_csrf=${csrfCookie}`, "x-simeas-csrf": csrfCookie },
  };
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    SIMEAS_ENV: "test",
    PORT: 3100,
    HOST: "127.0.0.1",
    DATABASE_URL: "postgres://invalid",
    PUBLIC_BASE_URL: "http://localhost:5173",
    LOG_LEVEL: "silent",
    RATE_LIMIT_MAX: 60,
    RATE_LIMIT_WINDOW: "1 minute",
    N8N_BASE_URL: "http://127.0.0.1:5678",
    SESSION_BUDGET_SECONDS: 900,
    MAIL_FROM: "info@simeas.org",
    MAIL_FROM_NAME: "SIMEAS Demo",
    TICKETING_ENABLED: true,
    TICKET_PEPPER: "test-pepper-not-a-secret",
    TICKETS_PER_EMAIL_PER_DAY: 1,
    // Praktisch unbegrenzt, aus demselben Grund wie MAX_MINUTES_PER_DAY/MONTH unten:
    // die Testdatenbank sammelt Tickets über alle bisherigen Testläufe des Tages an.
    // Der dedizierte Test für dieses Kontingent setzt die Grenze gezielt relativ zum
    // aktuellen Bestand (siehe ticket-request.test.ts).
    TICKETS_PER_DAY_GLOBAL: 100_000,
    TICKET_BUDGET_SECONDS: 900,
    TICKET_TTL_HOURS: 24,
    // Praktisch unbegrenzt, aus demselben Grund wie MAX_MINUTES_PER_DAY/MONTH unten:
    // gilt jetzt auch für den Testcode-Weg (Auftrag E6-01 §6), viele bestehende Tests
    // starten mehrere Sitzungen ohne diesen Wert gezielt zu testen. Der dedizierte
    // Kapazitätstest überschreibt die Grenze gezielt relativ zum aktuellen Bestand.
    MAX_CONCURRENT_SESSIONS: 100_000,
    TICKET_REQUESTS_PER_IP_PER_HOUR: 5,
    CODE_ATTEMPTS_PER_TICKET: 5,
    MAINTENANCE_MODE: false,
    MAINTENANCE_MESSAGE: "",
    // Auftrag E8-10 §1 (Befund A-01): die Testdatenbank wird zwischen Testläufen nicht
    // zurückgesetzt (siehe randomTestIp()-Kommentar oben) - ein fester absoluter Wert wurde
    // deshalb über Wochen unterlaufen (100.227 kumulierte Minuten bei einem Testwert von
    // 100_000, siehe Docs/Etappen/E8-09-Audit.md §8). `global-setup.ts` löscht zwar jetzt
    // Sitzungen älter als 24h VOR jedem Lauf, aber relativ zum tatsächlichen Restbestand
    // DANACH bleibt robuster als erneut ein festes "praktisch unbegrenzt" zu raten - analog dem
    // bestehenden Muster `concurrentSessionLimit()` (ticket-session.test.ts): Basiswert (aus der
    // von `global-setup.ts` geschriebenen Datei) + Marge. Ohne DATABASE_URL (Läufe ohne DB) oder
    // vor dem ersten global-setup-Lauf: Rückfall auf den bisherigen praktisch unbegrenzten Wert.
    // Tests für die Betriebsschutz-Grenze selbst überschreiben diesen Wert weiterhin gezielt.
    MAX_MINUTES_PER_DAY: readTestQuotaOverride().maxMinutesPerDay,
    MAX_MINUTES_PER_MONTH: readTestQuotaOverride().maxMinutesPerMonth,
    // Produktions-Standardwert (config.ts default 30) - anders als die "praktisch
    // unbegrenzten" Werte oben braucht dieser Schlüssel keinen Testlauf-Sonderwert, aber MUSS
    // eine Zahl sein: `computeDeleteAfter`/`storeConsentedCallData` (lib/retention.ts) rechnen
    // direkt damit (`reference.getTime() + RETENTION_DAYS * ...`) - ein fehlender Override
    // ergäbe `NaN`/"Invalid time value" beim Insert, kein TS-Fehler (Partial<Config>-Spread am
    // Ende dieses Objekts wird von TypeScript nicht als "alle Pflichtfelder fehlen" erkannt,
    // gefunden beim Schreiben von Auftrag E7-04).
    RETENTION_DAYS: 30,
    // Auftrag E9-02 §B1: Standard "off" wie in config.ts - Tests, die "claude_api" brauchen,
    // überschreiben dies gezielt (siehe session-consent.test.ts, admin-settings.test.ts).
    QUALITY_ANALYSIS_MODE: "off",
    version: "0.1.0-test",
    ...overrides,
  };
}
