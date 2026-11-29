import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { requestTicket } from "../src/lib/tickets.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Test 'keine Geheimnisse in Admin-Antworten' (Auftrag E7-01 §5) wird übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    TICKET_PEPPER: `pepper-${randomUUID()}`,
    ...overrides,
  });
}

// Auftrag E7-01 §4: "Keine Route gibt Code-Hashes, Ticket-Token-Hashes, Sitzungstoken oder
// IP-Hashes aus" - diese Schlüsselnamen (camelCase wie snake_case) dürfen in keiner
// Admin-JSON-Antwort als Objektschlüssel vorkommen.
const FORBIDDEN_KEYS = [
  "codeHash",
  "code_hash",
  "ticketTokenHash",
  "ticket_token_hash",
  "sessionTokenHash",
  "session_token_hash",
  "ipHash",
  "ip_hash",
  "passwordHash",
  "password_hash",
  "totpSecretEncrypted",
  "totp_secret_encrypted",
  "tokenHash",
  "token_hash",
  "agentTokenHash",
  "agent_token_hash",
];

function findForbiddenKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findForbiddenKeys(item, `${path}[${index}]`));
  }
  if (value && typeof value === "object") {
    const hits: string[] = [];
    for (const [key, nested] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.includes(key)) {
        hits.push(`${path}.${key}`);
      }
      hits.push(...findForbiddenKeys(nested, `${path}.${key}`));
    }
    return hits;
  }
  return [];
}

describe.skipIf(!realDatabaseUrl)("Admin-Antworten enthalten keine Hashes/Token (Auftrag E7-01 §4)", () => {
  it("overview, sessions list/detail, tickets list/detail, settings, audit never leak forbidden keys", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })));
    const cfg = config({ TEST_ACCESS_CODE: `code-${randomUUID()}`, ELEVENLABS_API_KEY: "xi-test-key", ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test" });
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const agent = await createTestAgent(db);
    const agentHeaders = adminAgentHeaders(agent);

    const email = `no-secrets-${randomUUID()}@example.org`;
    const requested = await requestTicket(db, cfg, { emailRaw: email, ip: randomTestIp() });
    if (requested.kind !== "issued") throw new Error("unexpected outcome");
    await app.inject({ method: "POST", url: "/api/session/start", payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE }, remoteAddress: "10.6.6.6" });
    vi.unstubAllGlobals();

    const checks: Array<{ label: string; method: "GET"; url: string }> = [
      { label: "overview", method: "GET", url: "/api/admin/overview" },
      { label: "sessions list", method: "GET", url: "/api/admin/sessions?limit=5" },
      { label: "tickets list", method: "GET", url: `/api/admin/tickets?q=${encodeURIComponent(email)}` },
      { label: "ticket detail", method: "GET", url: `/api/admin/tickets/${requested.ticketId}` },
      { label: "settings", method: "GET", url: "/api/admin/settings" },
      { label: "audit", method: "GET", url: "/api/admin/audit?limit=10" },
      { label: "me", method: "GET", url: "/api/admin/me" },
    ];

    // Auftrag E7-01e §4: dieselben Prüfungen für den Agentenzugang - er sieht andere Werte
    // (z. B. maskierte Ticket-Adresse), aber nie einen der verbotenen Schlüssel.
    for (const authHeaders of [headers, agentHeaders]) {
      for (const check of checks) {
        const response = await app.inject({ method: check.method, url: check.url, headers: authHeaders });
        expect(response.statusCode, check.label).toBe(200);
        const hits = findForbiddenKeys(response.json());
        expect(hits, `${check.label}: ${hits.join(", ")}`).toEqual([]);
      }
    }

    await app.close();
    await close();
  });
});
