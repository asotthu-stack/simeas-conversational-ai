import { afterEach, describe, expect, it, vi } from "vitest";
import { callScenarioWebhook } from "../src/lib/n8n.js";
import { signBody } from "../src/lib/hmac.js";
import { testConfig } from "./helpers.js";
import { z } from "zod";

const ResultSchema = z.object({ ok: z.boolean() });

describe("callScenarioWebhook – Umgebungsweiche (Auftrag E12-04b §2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("appends env:'test' to the sent body for SIMEAS_ENV=test, without changing the signature", async () => {
    const config = testConfig({ SIMEAS_ENV: "test", N8N_WEBHOOK_SECRET: "secret-abc" });
    let capturedBody = "";
    let capturedSignature = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        capturedBody = String(init.body);
        capturedSignature = String(init.headers["x-simeas-signature"]);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    await callScenarioWebhook(config, "shop", "check-stock", { sessionId: "s1", toolCallId: "t1" }, ResultSchema);

    expect(JSON.parse(capturedBody)).toEqual({ sessionId: "s1", toolCallId: "t1", env: "test" });
    // Die Signatur bleibt über die fachlichen Felder OHNE `env` berechnet (siehe Kommentar in
    // lib/n8n.ts) - jeder der 22 Workflows verifiziert sein eigenes, aus den fachlichen Feldern
    // rekonstruiertes Objekt, das `env` nie enthält.
    expect(capturedSignature).toBe(signBody(JSON.stringify({ sessionId: "s1", toolCallId: "t1" }), "secret-abc"));
  });

  it("appends env:'prod' to the sent body for SIMEAS_ENV=prod", async () => {
    const config = testConfig({ SIMEAS_ENV: "prod", N8N_WEBHOOK_SECRET: "secret-abc" });
    let capturedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        capturedBody = String(init.body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    await callScenarioWebhook(config, "shop", "check-stock", { sessionId: "s1", toolCallId: "t1" }, ResultSchema);

    expect(JSON.parse(capturedBody)).toEqual({ sessionId: "s1", toolCallId: "t1", env: "prod" });
  });

  it("treats SIMEAS_ENV=dev the same as test (env:'test')", async () => {
    const config = testConfig({ SIMEAS_ENV: "dev", N8N_WEBHOOK_SECRET: "secret-abc" });
    let capturedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        capturedBody = String(init.body);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    await callScenarioWebhook(config, "shop", "check-stock", { sessionId: "s1", toolCallId: "t1" }, ResultSchema);

    expect(JSON.parse(capturedBody).env).toBe("test");
  });
});
