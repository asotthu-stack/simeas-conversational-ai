import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QUALITY_ANALYSIS_MODES } from "@simeas/shared";
import { z } from "zod";

/**
 * Wandelt eine Env-Zeichenkette in ein Bool um (nur die Zeichenkette "true"
 * ergibt `true`, alles andere inkl. Fehlen der Variable `false`/Vorgabewert).
 * `z.coerce.boolean()` wäre hier ein Fehlerköder: jede nichtleere Zeichenkette
 * (auch "false") gilt dort als wahr.
 */
function booleanEnv(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((value) => (value === undefined ? defaultValue : value === "true"));
}

const EnvSchema = z.object({
  SIMEAS_ENV: z.enum(["prod", "test", "dev"]),
  PORT: z.coerce.number().int().positive().default(3100),
  HOST: z.string().min(1).default("127.0.0.1"),
  DATABASE_URL: z.string().min(1),
  // Nur wirksam bei SIMEAS_ENV=test: überschreibt DATABASE_URL (ADR-008, getrennte Testumgebung).
  DATABASE_URL_TEST: z.string().min(1).optional(),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:5173"),
  // Nachbesserung E7-01c (Befund 1): nur wirksam bei SIMEAS_ENV=test - überschreibt
  // PUBLIC_BASE_URL nach demselben Muster wie DATABASE_URL_TEST (ADR-008: getrennte
  // Secrets-/Konfigurationsschlüssel je Umgebung "*_TEST"). PUBLIC_BASE_URL steht in der
  // von prod und test GEMEINSAM gelesenen /etc/simeas/config.env und kann dort nicht
  // gleichzeitig "https://simeas.org" und "https://test.simeas.org" sein; wirkt auf die
  // Origin-/Referer-Prüfung (routes/admin/guards.ts verifyOrigin), @fastify/cors
  // (server.ts) sowie transitiv auf jede Stelle, die config.PUBLIC_BASE_URL liest
  // (Ticket-Mail-Einstiegslink lib/mail.ts, Selbsttest-Origin routes/internal.ts) - kein
  // separater Getter nötig, weil die Überschreibung hier zentral (einmalig beim
  // Konfigurationsladen) statt an jeder Lesestelle passiert. Kein Secret, deshalb NICHT
  // in config.env, sondern als Environment=-Zeile in deploy/systemd/simeas-api-test.service.
  PUBLIC_BASE_URL_TEST: z.string().url().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_WINDOW: z.string().min(1).default("1 minute"),
  ELEVENLABS_API_KEY: z.string().min(1).optional(),
  // Auftrag E6-03 §1: HMAC-Secret für POST /api/webhooks/elevenlabs (Post-Call-Webhook).
  // Ohne gesetzten Wert antwortet die Route 503 "not_configured". Von ElevenLabs beim
  // Einrichten des Webhooks einmalig angezeigt; setzen mit:
  // echo "<wert>" | sudo -n simeas-secret set ELEVENLABS_WEBHOOK_SECRET
  ELEVENLABS_WEBHOOK_SECRET: z.string().min(1).optional(),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(1).default("info@simeas.org"),
  MAIL_FROM_NAME: z.string().min(1).default("SIMEAS Demo"),
  ADMIN_SESSION_SECRET: z.string().min(1).optional(),
  // Auftrag E4-01: Testsitzung, ElevenLabs-Token, Werkzeug "Bestand prüfen".
  ELEVENLABS_AGENT_ID_SHOP_TEST: z.string().min(1).optional(),
  // Auftrag E8-01 §1: ein Agent je Szenario statt des bisherigen alleinigen Shop-Schlüssels
  // (Briefing §4.1: "eine möglicherweise noch shop-spezifische Agent-ID-Konfiguration darf
  // nicht für alle Szenarien wiederverwendet werden"). Alle vier optional - `resolveAgentId`
  // in lib/agents.ts fällt für `shop` weiterhin auf ELEVENLABS_AGENT_ID_SHOP_TEST zurück, wenn
  // ELEVENLABS_AGENT_ID_SHOP fehlt (Andreas muss die bestehende Konfiguration nicht anfassen).
  // Keine Geheimnisse, aber wie jede Konfiguration per `sudo -n simeas-secret set KEY` gesetzt.
  // Stand E12-04a/E12-04b: diese vier (de) sowie alle acht `_EN`/`_HU`-Werte unten sind für die
  // Testumgebung inzwischen gesetzt (nur `ELEVENLABS_AGENT_ID_SHOP` selbst fehlt weiterhin -
  // `shop`/de nutzt deshalb nach wie vor den `_TEST`-Rückfall) - dieselben Schlüssel gelten bei
  // `SIMEAS_ENV=prod` NICHT (siehe `_PROD`-Block unten, kein Rückfall auf diese Werte in prod).
  ELEVENLABS_AGENT_ID_SHOP: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE: z.string().min(1).optional(),
  // Auftrag E10-02a (PM-Entscheidung): englische Gegenstücke zu den vier Werten oben. KEIN
  // Rückfall auf den deutschen Agenten (auch nicht für `shop`): `resolveAgentId`
  // (lib/agents.ts) liefert für `language="en"` ausschließlich diese vier Werte. Andreas setzt sie
  // per `sudo -n simeas-secret set ELEVENLABS_AGENT_ID_<SZENARIO>_EN`.
  ELEVENLABS_AGENT_ID_SHOP_EN: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT_EN: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT_EN: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL_EN: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE_EN: z.string().min(1).optional(),
  // Auftrag E11-02a §3: ungarische Gegenstücke, gleiche Regel wie oben bei Englisch. KEIN
  // Rückfall auf den deutschen/englischen Agenten: `resolveAgentId` (lib/agents.ts) liefert für
  // `language="hu"` ausschließlich diese vier Werte. Andreas setzt sie per
  // `sudo -n simeas-secret set ELEVENLABS_AGENT_ID_<SZENARIO>_HU`.
  ELEVENLABS_AGENT_ID_SHOP_HU: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT_HU: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT_HU: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL_HU: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE_HU: z.string().min(1).optional(),
  // Auftrag E12-04b §1 (E12-04a A.2, empfohlene Variante): eigene Agenten-IDs für `SIMEAS_ENV=prod`,
  // je Szenario und optional je Sprache - analog zu den `_EN`/`_HU`-Blöcken oben, aber mit
  // `_PROD`-Suffix statt einer Sprache. `resolveAgentId` (lib/agents.ts) liest in prod
  // AUSSCHLIESSLICH diese zwölf Werte, OHNE Rückfall auf die obigen (test-/de-)Werte - ein in
  // prod fehlender `_PROD`-Wert gilt bewusst als "Szenario/Sprache nicht konfiguriert"
  // (`agentConfigured:false`, Sitzungsstart -> 503 "scenario_unavailable"), damit prod nie
  // versehentlich den Test-Agenten eines anderen Werkzeug-/Wissensbasis-Stands verwendet. In
  // `test`/`dev` bleiben diese zwölf Werte wirkungslos (dort gilt weiterhin die bisherige
  // Logik oben inkl. `SHOP_TEST`-Rückfall). Andreas setzt sie per
  // `sudo -n simeas-secret set ELEVENLABS_AGENT_ID_<SZENARIO>[_EN|_HU]_PROD`, erst nachdem die
  // zwölf Prod-Agenten bei ElevenLabs angelegt sind (E12-04a Abschnitt D).
  ELEVENLABS_AGENT_ID_SHOP_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SHOP_EN_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT_EN_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT_EN_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL_EN_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE_EN_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SHOP_HU_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_SUPPORT_HU_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_TECHSUPPORT_HU_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_HOTEL_HU_PROD: z.string().min(1).optional(),
  ELEVENLABS_AGENT_ID_EMOTIVE_HU_PROD: z.string().min(1).optional(),
  // Nur in SIMEAS_ENV=test/dev wirksam (paralleler Weg neben dem Ticketsystem, siehe /api/session/start).
  TEST_ACCESS_CODE: z.string().min(1).optional(),
  N8N_WEBHOOK_SECRET: z.string().min(1).optional(),
  N8N_BASE_URL: z.string().url().default("http://127.0.0.1:5678"),
  // Auftrag E7-03b: optionaler n8n-API-Schlüssel (Header X-N8N-API-KEY) für
  // GET/DELETE /api/v1/executions (lib/n8n.ts) - löst den Restpunkt aus E7-03 §8. Fehlt er,
  // bleibt purgeSessionData()'s n8n-Ziel bei status:"skipped" wie zuvor (kein Bruch). Nie
  // ausgeben (auch nicht in Logs/Selbsttests - nur Statuscodes/Feldnamen, siehe Bericht
  // E7-03b). Setzen mit: echo "<wert>" | sudo -n simeas-secret set N8N_API_KEY
  N8N_API_KEY: z.string().min(1).optional(),
  SESSION_BUDGET_SECONDS: z.coerce.number().int().positive().default(900),

  // Auftrag E6-01 (Konzept §5/§10/§12, ADR-003, ADR-006): E-Mail-Tickets, gemeinsames
  // Zeitbudget, Kontingente, Betriebsschutz. Startwerte des Projektmanagers, später im
  // Admin änderbar (siehe Docs/Auftraege/E6-01-tickets-backend.md).
  TICKETING_ENABLED: booleanEnv(true),
  // Server-Pepper für den Code-Hash (nie im Klartext, SHA-256+Pepper, siehe lib/tickets.ts).
  // openssl rand -hex 32; setzen mit: echo "<wert>" | sudo -n simeas-secret set TICKET_PEPPER
  TICKET_PEPPER: z.string().min(1).optional(),
  TICKETS_PER_EMAIL_PER_DAY: z.coerce.number().int().positive().default(1),
  TICKETS_PER_DAY_GLOBAL: z.coerce.number().int().positive().default(20),
  TICKET_BUDGET_SECONDS: z.coerce.number().int().positive().default(900),
  TICKET_TTL_HOURS: z.coerce.number().int().positive().default(24),
  MAX_CONCURRENT_SESSIONS: z.coerce.number().int().positive().default(2),
  TICKET_REQUESTS_PER_IP_PER_HOUR: z.coerce.number().int().positive().default(5),
  CODE_ATTEMPTS_PER_TICKET: z.coerce.number().int().positive().default(5),
  // Auftrag E9-04c §A2/§A3: Drosselung des Code-only-Wegs (Test-/Bewerbercodes ohne E-Mail) je
  // IP-Hash bzw. global je Stunde - ersetzt die bisherige automatische Sperrung ALLER lebenden
  // Test-/Bewerbercodes nach CODE_ATTEMPTS_PER_TICKET Fehlversuchen (siehe lib/tickets.ts).
  CODE_ONLY_FAILS_PER_IP_PER_HOUR: z.coerce.number().int().positive().default(10),
  CODE_ONLY_FAILS_GLOBAL_PER_HOUR: z.coerce.number().int().positive().default(300),
  MAINTENANCE_MODE: booleanEnv(false),
  MAX_MINUTES_PER_DAY: z.coerce.number().int().positive().default(120),
  MAX_MINUTES_PER_MONTH: z.coerce.number().int().positive().default(1500),
  // Auftrag E7-01 §2: Env-Standard für den laufzeit-änderbaren Wartungstext (leer =
  // kein Hinweistext). SCENARIOS_ENABLED hat bewusst KEINEN Env-Schlüssel (siehe
  // lib/admin/runtime-settings.ts, Begründung im Bericht) - eine Pro-Szenario-Map
  // passt nicht sinnvoll in eine einzelne Env-Variable, der Standard steht dort fest.
  MAINTENANCE_MESSAGE: z.string().max(300).default(""),

  // Auftrag E7-01 §1 (ADR-002): AES-256-GCM-Schlüssel zur Verschlüsselung des
  // TOTP-Geheimnisses in admin_users.totp_secret_encrypted (64 Hex-Zeichen = 32
  // Byte). Ohne gesetzten Wert antworten alle /api/admin/*-Routen 503
  // "not_configured". openssl rand -hex 32; setzen mit:
  // echo "<wert>" | sudo -n simeas-secret set ADMIN_TOTP_KEY
  ADMIN_TOTP_KEY: z.string().min(1).optional(),
  // Auftrag E7-01 §4: optionale Kostenschätzung (Euro je 1000 ElevenLabs-Credits) für
  // GET /api/admin/overview - nur angezeigt, wenn gesetzt, keine erfundene Umrechnung.
  CREDIT_PRICE_EUR: z.coerce.number().positive().optional(),

  // Auftrag E7-03 §2 (Konzept §5 Punkt 5/§8, Etappenplan §9): höchstens 30 Tage
  // Aufbewahrung für optional eingewilligte Transkripte/Werkzeugprotokolle/abgeleitete
  // Analyseergebnisse, ab Gesprächsende gerechnet (`lib/retention.ts` computeDeleteAfter).
  // `.max(30)` erzwingt die Obergrenze strukturell - ein Umgebungswert >30 lässt
  // loadConfig() mit ConfigError scheitern statt die Grenze still zu ignorieren.
  RETENTION_DAYS: z.coerce.number().int().positive().max(30).default(30),

  // Auftrag E9-02 §B1 (Entscheidung Andreas 29.09.2026): Umschalter für die Qualitätsanalyse -
  // Env-Standard, zur Laufzeit über die Admin-Einstellungslogik änderbar (siehe
  // lib/admin/runtime-settings.ts). "off" speichert nie eine Einwilligung; ein Wechsel auf
  // "claude_api" scheitert mit 409, solange ANTHROPIC_API_KEY fehlt. Kein Aufruf der
  // Anthropic-API in diesem Auftrag - die Auswertung folgt in einem eigenen Auftrag.
  QUALITY_ANALYSIS_MODE: z.enum(QUALITY_ANALYSIS_MODES).default("off"),
  // Secret, nie ausgeben (auch nicht in Logs/Selbsttests - nur der Name). Andreas setzt ihn
  // selbst: echo "<wert>" | sudo -n simeas-secret set ANTHROPIC_API_KEY
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANALYSIS_MODEL: z.string().min(1).optional(),

  // Auftrag E12-01 §4: optionale Empfängeradresse für die ElevenLabs-Guthabenwarnung (kein
  // Secret, kein Standard - ohne gesetzten Wert verschickt der Reaper nie eine Mail). Dieser
  // Auftrag setzt sie bewusst NICHT; Andreas setzt sie selbst:
  // echo "<adresse>" | sudo -n simeas-secret set OPS_ALERT_EMAIL
  OPS_ALERT_EMAIL: z.string().email().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export interface Config extends Env {
  version: string;
}

export class ConfigError extends Error {
  readonly missingKeys: string[];

  constructor(missingKeys: string[]) {
    super(`Ungültige oder fehlende Konfiguration: ${missingKeys.join(", ")}`);
    this.name = "ConfigError";
    this.missingKeys = missingKeys;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new ConfigError(keys);
  }
  const data = result.data;
  const databaseUrl = data.SIMEAS_ENV === "test" && data.DATABASE_URL_TEST ? data.DATABASE_URL_TEST : data.DATABASE_URL;
  const publicBaseUrl = data.SIMEAS_ENV === "test" && data.PUBLIC_BASE_URL_TEST ? data.PUBLIC_BASE_URL_TEST : data.PUBLIC_BASE_URL;
  return { ...data, DATABASE_URL: databaseUrl, PUBLIC_BASE_URL: publicBaseUrl, version: readPackageVersion() };
}

function readPackageVersion(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pkgPath = path.join(here, "..", "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
  return pkg.version ?? "0.0.0";
}
