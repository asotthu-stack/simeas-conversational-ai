import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signBody } from "../src/lib/hmac.js";
import { buildServer } from "../src/server.js";
import { randomTestIp, testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - SSE-Test (Integration) wird übersprungen.");
}

const N8N_WEBHOOK_SECRET = "n8n-secret-for-tests";

function parseSseFrames(text: string): Array<{ id?: string; event?: string; data: unknown }> {
  return text
    .split("\n\n")
    .filter((chunk) => chunk.trim().length > 0 && !chunk.startsWith(":"))
    .map((chunk) => {
      const frame: { id?: string; event?: string; data: unknown } = { data: undefined };
      for (const line of chunk.split("\n")) {
        if (line.startsWith("id: ")) frame.id = line.slice(4);
        if (line.startsWith("event: ")) frame.event = line.slice(7);
        if (line.startsWith("data: ")) frame.data = JSON.parse(line.slice(6));
      }
      return frame;
    });
}

describe.skipIf(!realDatabaseUrl)("GET /api/session/:id/events (SSE)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("replays only events newer than Last-Event-ID on reconnect", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })),
    );

    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
      N8N_WEBHOOK_SECRET,
    });
    const app = await buildServer(cfg);

    const startResponse = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    const { sessionId, sessionToken } = startResponse.json() as { sessionId: string; sessionToken: string };
    vi.unstubAllGlobals();

    // Zwei bereits abgeschlossene Ereignisse simulieren, wie sie n8n vor dem
    // Verbindungsaufbau des Clients gemeldet hätte (sequence 1 und 2).
    for (const [stepId, status] of [
      ["request_check", "requested"],
      ["request_check", "running"],
    ] as const) {
      const event = {
        eventId: `evt-${randomUUID()}`,
        sessionId,
        toolCallId: "tool-1",
        executionId: "exec-1",
        workflowVersion: "1",
        stepId,
        attempt: 1,
        sequence: 0,
        timestamp: new Date().toISOString(),
        status,
        display: { schritt: "Anfrage geprüft" },
      };
      const body = JSON.stringify(event);
      const response = await app.inject({
        method: "POST",
        url: "/api/internal/events",
        payload: body,
        headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
      });
      expect(response.statusCode).toBe(202);
    }

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (typeof address !== "object" || address === null) {
      throw new Error("Server-Adresse nicht verfügbar");
    }
    const port = address.port;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`http://127.0.0.1:${port}/api/session/${sessionId}/events?token=${sessionToken}`, {
      headers: { "Last-Event-ID": "1" },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("kein Response-Body");
    }
    const decoder = new TextDecoder();
    let received = "";
    let frames: Array<{ id?: string; event?: string; data: unknown }> = [];
    while (frames.filter((f) => f.event === "workflow").length < 1) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
      frames = parseSseFrames(received);
    }
    controller.abort();
    clearTimeout(timeout);

    const workflowFrames = frames.filter((f) => f.event === "workflow");
    expect(workflowFrames).toHaveLength(1);
    expect(workflowFrames[0].id).toBe("2");
    expect((workflowFrames[0].data as { status: string }).status).toBe("running");

    await app.close();
  }, 10000);

  it("replays from lastEventId query param when no Last-Event-ID header is present (reload restore)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "conv-token-123", conversation_id: "conv_123" }), { status: 200 })),
    );

    const cfg = testConfig({
      SIMEAS_ENV: "test",
      DATABASE_URL: realDatabaseUrl,
      TEST_ACCESS_CODE: `code-${randomUUID()}`,
      ELEVENLABS_API_KEY: "xi-test-key",
      ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_shop_test",
      N8N_WEBHOOK_SECRET,
    });
    const app = await buildServer(cfg);

    const startResponse = await app.inject({
      method: "POST",
      url: "/api/session/start",
      payload: { scenario: "shop", testCode: cfg.TEST_ACCESS_CODE },
      remoteAddress: randomTestIp(),
    });
    const { sessionId, sessionToken } = startResponse.json() as { sessionId: string; sessionToken: string };
    vi.unstubAllGlobals();

    const event = {
      eventId: `evt-${randomUUID()}`,
      sessionId,
      toolCallId: "tool-1",
      executionId: "exec-1",
      workflowVersion: "1",
      stepId: "request_check",
      attempt: 1,
      sequence: 0,
      timestamp: new Date().toISOString(),
      status: "requested",
      display: { schritt: "Anfrage geprüft" },
    };
    const body = JSON.stringify(event);
    const posted = await app.inject({
      method: "POST",
      url: "/api/internal/events",
      payload: body,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(body, N8N_WEBHOOK_SECRET) },
    });
    expect(posted.statusCode).toBe(202);

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (typeof address !== "object" || address === null) {
      throw new Error("Server-Adresse nicht verfügbar");
    }
    const port = address.port;

    // Kein Last-Event-ID-Header (wie bei einer frisch erstellten EventSource nach
    // Seiten-Neuladen); stattdessen der gleichwertige Query-Parameter aus Auftrag E4-02.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`http://127.0.0.1:${port}/api/session/${sessionId}/events?token=${sessionToken}&lastEventId=0`, {
      signal: controller.signal,
    });
    expect(response.status).toBe(200);

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("kein Response-Body");
    }
    const decoder = new TextDecoder();
    let received = "";
    let frames: Array<{ id?: string; event?: string; data: unknown }> = [];
    while (frames.filter((f) => f.event === "workflow").length < 1) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
      frames = parseSseFrames(received);
    }
    controller.abort();
    clearTimeout(timeout);

    const workflowFrames = frames.filter((f) => f.event === "workflow");
    expect(workflowFrames).toHaveLength(1);
    expect((workflowFrames[0].data as { status: string }).status).toBe("requested");

    await app.close();
  }, 10000);
});
