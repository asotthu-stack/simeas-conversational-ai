import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { adminAudit, configVersions } from "../src/db/schema.js";
import { buildServer } from "../src/server.js";
import { adminAgentHeaders, adminLogin, createTestAdmin, createTestAgent, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Versionierungs-Tests (Auftrag E7-04 §5) werden übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({
    SIMEAS_ENV: "test",
    DATABASE_URL: realDatabaseUrl,
    ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"),
    ELEVENLABS_API_KEY: "xi-test-key",
    N8N_API_KEY: "n8n-test-key",
    ...overrides,
  });
}

// Die Mock-Antworten enthalten dieselben Konto-/Verwaltungsfelder wie die echten Anbieter-APIs
// (Auftrag E7-07 §1/§5: "gemockte ElevenLabs-Antwort mit zusätzlichem access_info-Feld → landet
// nicht in der Datenbank") - jeder Erfassungstest prüft die Positivliste damit automatisch mit,
// ohne eine echte E-Mail-Adresse zu verwenden (Platzhalter aus der reservierten Test-Domain
// example.invalid, RFC 2606).
function stubElevenLabsAgent(agentId: string, prompt: string) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString();
    expect(url).toContain(`/v1/convai/agents/${agentId}`);
    if ((init?.method ?? "GET") === "PATCH") {
      return new Response(null, { status: 200 });
    }
    return new Response(
      JSON.stringify({
        agent_id: agentId,
        name: "Shop-Agent",
        conversation_config: { agent: { prompt: { prompt } } },
        platform_settings: {},
        access_info: { creator_email: "creator@example.invalid", creator_name: "Platzhalter", is_creator: true },
        access_permissions: ["admin"],
        phone_numbers: [],
        whatsapp_accounts: [],
      }),
      { status: 200 },
    );
  });
}

function stubN8nWorkflow(workflowId: string, name: string) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString();
    expect(url).toContain(`/workflows/${workflowId}`);
    if ((init?.method ?? "GET") === "PUT") {
      return new Response(JSON.stringify({ id: workflowId, name }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        id: workflowId,
        name,
        nodes: [{ id: "n1" }],
        connections: {},
        active: true,
        settings: {},
        shared: [{ role: "workflow:owner", project: { type: "personal", name: "creator@example.invalid" } }],
      }),
      { status: 200 },
    );
  });
}

describe.skipIf(!realDatabaseUrl)("POST /api/admin/versions/capture (Auftrag E7-04 §5)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requires authentication", async () => {
    const app = await buildServer(config());
    const response = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: "agent_x" } });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("captures an agent_prompt version read-only via the ElevenLabs API, with an increasing version label", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const agentId = `agent_${randomUUID()}`;
    vi.stubGlobal("fetch", stubElevenLabsAgent(agentId, "Du bist ein hilfreicher Verkaufsassistent."));

    const first = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId, note: "Vor Prompt-Anpassung" }, headers });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ ok: true, versionLabel: "v1" });

    const second = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers });
    expect(second.json().versionLabel).toBe("v2");

    const [row] = await db.select().from(configVersions).where(eq(configVersions.id, first.json().id));
    // Auftrag E7-07 §1/§5: nur die Positivliste landet in der Datenbank - agent_id/access_info/
    // access_permissions/phone_numbers/whatsapp_accounts aus der (gemockten) Antwort fehlen.
    expect(row.payload).toEqual({
      name: "Shop-Agent",
      conversation_config: { agent: { prompt: { prompt: "Du bist ein hilfreicher Verkaufsassistent." } } },
      platform_settings: {},
    });

    const audit = await db.select().from(adminAudit).where(and(eq(adminAudit.action, "config_version.capture"), eq(adminAudit.target, `agent_prompt:${agentId}`)));
    expect(audit).toHaveLength(2);

    await close();
    await app.close();
  });

  it("captures a workflow version read-only via the n8n API", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const workflowId = `wf_${randomUUID()}`;
    vi.stubGlobal("fetch", stubN8nWorkflow(workflowId, "shop-check-stock"));

    const response = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "workflow", externalId: workflowId }, headers });
    expect(response.statusCode).toBe(201);

    const [row] = await db.select().from(configVersions).where(eq(configVersions.id, response.json().id));
    // Auftrag E7-07 §1/§5: nur die Positivliste landet in der Datenbank - id/active/shared
    // (inkl. n8n's Besitzer-Freigabeeintrag) aus der (gemockten) Antwort fehlen.
    expect(row.payload).toEqual({ name: "shop-check-stock", nodes: [{ id: "n1" }], connections: {}, settings: {} });

    await close();
    await app.close();
  });

  it("responds 502 capture_failed when the provider API errors, without writing a version row", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const agentId = `agent_err_${randomUUID()}`;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("server error", { status: 500 })));

    const response = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers });
    expect(response.statusCode).toBe(502);

    const rows = await db.select().from(configVersions).where(eq(configVersions.externalId, agentId));
    expect(rows).toHaveLength(0);

    await close();
    await app.close();
  });

  it("the agent access may also capture and restore versions (Rechtematrix §7)", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const agent = await createTestAgent(db);
    const agentId = `agent_ag_${randomUUID()}`;
    vi.stubGlobal("fetch", stubElevenLabsAgent(agentId, "Prompt A"));

    const response = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers: adminAgentHeaders(agent) });
    expect(response.statusCode).toBe(201);

    await close();
    await app.close();
  });
});

describe.skipIf(!realDatabaseUrl)("GET /api/admin/versions, /diff, and POST /:id/restore (Auftrag E7-04 §5)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists versions and returns a server-computed diff between two of them", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const agentId = `agent_diff_${randomUUID()}`;

    vi.stubGlobal("fetch", stubElevenLabsAgent(agentId, "Prompt Version 1"));
    const v1 = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers }).then((r) => r.json());
    vi.stubGlobal("fetch", stubElevenLabsAgent(agentId, "Prompt Version 2, komplett anders"));
    const v2 = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers }).then((r) => r.json());

    const listRes = await app.inject({ method: "GET", url: `/api/admin/versions?kind=agent_prompt&externalId=${agentId}`, headers });
    expect(listRes.json().items.map((item: { id: string }) => item.id).sort()).toEqual([v1.id, v2.id].sort());

    const diffRes = await app.inject({ method: "GET", url: `/api/admin/versions/diff?from=${v1.id}&to=${v2.id}`, headers });
    expect(diffRes.statusCode).toBe(200);
    const diff = diffRes.json();
    const promptDiff = diff.diff.find((entry: { path: string }) => entry.path === "conversation_config.agent.prompt.prompt");
    expect(promptDiff).toMatchObject({ before: "Prompt Version 1", after: "Prompt Version 2, komplett anders" });

    await close();
    await app.close();
  });

  it("restore auto-saves the current live state first, writes it back, and logs the audit entry", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);
    const agentId = `agent_restore_${randomUUID()}`;

    vi.stubGlobal("fetch", stubElevenLabsAgent(agentId, "Ursprünglicher Prompt"));
    const original = await app.inject({ method: "POST", url: "/api/admin/versions/capture", payload: { kind: "agent_prompt", externalId: agentId }, headers }).then((r) => r.json());

    let patchedBody: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        if ((init?.method ?? "GET") === "PATCH") {
          patchedBody = JSON.parse(init!.body as string);
          return new Response(null, { status: 200 });
        }
        // "Live"-Stand hat sich inzwischen geändert - genau das muss vor dem Zurückschreiben gesichert werden.
        return new Response(JSON.stringify({ agent_id: agentId, conversation_config: { agent: { prompt: { prompt: "Zwischenzeitlich geänderter Live-Prompt" } } }, platform_settings: {} }), { status: 200 });
      }),
    );

    const restoreRes = await app.inject({ method: "POST", url: `/api/admin/versions/${original.id}/restore`, payload: { reason: "Rückführung auf geprüften Stand" }, headers });
    expect(restoreRes.statusCode).toBe(200);
    const body = restoreRes.json();
    expect(body.restoredFromVersionId).toBe(original.id);
    expect(body.preRestoreVersionId).not.toBe(original.id);

    // Die Live-Änderung wurde vor dem Zurückschreiben automatisch als eigene Version gesichert.
    const [preRestoreRow] = await db.select().from(configVersions).where(eq(configVersions.id, body.preRestoreVersionId));
    expect(preRestoreRow.payload).toMatchObject({ conversation_config: { agent: { prompt: { prompt: "Zwischenzeitlich geänderter Live-Prompt" } } } });
    expect(preRestoreRow.note).toContain("Automatische Sicherung");

    // Zurückgeschrieben wurde der ursprünglich gespeicherte (v1) Prompt, nicht der Live-Stand.
    expect(patchedBody).toMatchObject({ conversation_config: { agent: { prompt: { prompt: "Ursprünglicher Prompt" } } } });

    const audit = await db.select().from(adminAudit).where(and(eq(adminAudit.action, "config_version.restore"), eq(adminAudit.target, original.id)));
    expect(audit).toHaveLength(1);
    expect(audit[0].reason).toBe("Rückführung auf geprüften Stand");

    await close();
    await app.close();
  });

  it("responds 404 when restoring an unknown version id", async () => {
    const cfg = config();
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(cfg);
    const admin = await createTestAdmin(db, cfg);
    const { headers } = await adminLogin(app, admin);

    const response = await app.inject({ method: "POST", url: `/api/admin/versions/${randomUUID()}/restore`, payload: { reason: "Test 404" }, headers });
    expect(response.statusCode).toBe(404);

    await close();
    await app.close();
  });

  it("the migration from Auftrag E7-07 §2 strips account metadata from an already-stored (pre-filter) row", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const agentId = `agent_legacy_${randomUUID()}`;
    const workflowId = `wf_legacy_${randomUUID()}`;

    // Zeilen im "alten" Format (vollständiger Rohstand, wie vor Auftrag E7-07 gespeichert) -
    // direkt eingefügt, nicht über /capture (das filtert bereits selbst).
    const [agentRow] = await db
      .insert(configVersions)
      .values({
        kind: "agent_prompt",
        externalId: agentId,
        versionLabel: "v1",
        payload: {
          agent_id: agentId,
          name: "Legacy-Agent",
          conversation_config: { agent: { prompt: { prompt: "Alter Prompt" } } },
          platform_settings: {},
          access_info: { creator_email: "creator@example.invalid", creator_name: "Platzhalter" },
          access_permissions: ["admin"],
          phone_numbers: [],
          whatsapp_accounts: [],
        },
      })
      .returning({ id: configVersions.id });
    const [workflowRow] = await db
      .insert(configVersions)
      .values({
        kind: "workflow",
        externalId: workflowId,
        versionLabel: "v1",
        payload: {
          id: workflowId,
          name: "Legacy-Workflow",
          nodes: [{ id: "n1" }],
          connections: {},
          active: true,
          settings: {},
          shared: [{ role: "workflow:owner", project: { type: "personal", name: "creator@example.invalid" } }],
        },
      })
      .returning({ id: configVersions.id });

    const migrationPath = fileURLToPath(new URL("../drizzle/0014_config_versions_field_allowlist.sql", import.meta.url));
    const migrationSql = await readFile(migrationPath, "utf8");
    for (const statement of migrationSql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) {
        await db.execute(sql.raw(trimmed));
      }
    }

    const [migratedAgent] = await db.select().from(configVersions).where(eq(configVersions.id, agentRow.id));
    expect(migratedAgent.payload).toEqual({
      name: "Legacy-Agent",
      conversation_config: { agent: { prompt: { prompt: "Alter Prompt" } } },
      platform_settings: {},
    });

    const [migratedWorkflow] = await db.select().from(configVersions).where(eq(configVersions.id, workflowRow.id));
    expect(migratedWorkflow.payload).toEqual({ name: "Legacy-Workflow", nodes: [{ id: "n1" }], connections: {}, settings: {} });

    await close();
  });
});
