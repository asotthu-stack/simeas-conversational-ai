import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;

if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - DB-abhängiger Teil von /api/ready wird übersprungen.");
}

describe("GET /api/ready", () => {
  it("responds 503 when the database is unreachable", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "dev", DATABASE_URL: "postgres://invalid-host:5432/nope" }));
    const response = await app.inject({ method: "GET", url: "/api/ready" });

    expect(response.statusCode).toBe(503);

    await app.close();
  });

  it.skipIf(!realDatabaseUrl)("responds 200 against a reachable database", async () => {
    const app = await buildServer(testConfig({ SIMEAS_ENV: "dev", DATABASE_URL: realDatabaseUrl }));
    const response = await app.inject({ method: "GET", url: "/api/ready" });

    expect(response.statusCode).toBe(200);

    await app.close();
  });

  describe("in SIMEAS_ENV=test (Auftrag E4-01 §10: zusätzlicher Beleg elevenlabs/n8n)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("reports db, elevenlabs and n8n as separate fields", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL) => {
          const url = input.toString();
          if (url.includes("elevenlabs.io")) {
            return new Response(null, { status: 200 });
          }
          if (url.includes("/healthz")) {
            return new Response(null, { status: 200 });
          }
          throw new Error(`unerwarteter Aufruf in diesem Test: ${url}`);
        }),
      );

      const app = await buildServer(
        testConfig({
          SIMEAS_ENV: "test",
          DATABASE_URL: "postgres://invalid-host:5432/nope",
          ELEVENLABS_API_KEY: "test-key",
          ELEVENLABS_AGENT_ID_SHOP_TEST: "agent_test",
        }),
      );
      const response = await app.inject({ method: "GET", url: "/api/ready" });
      const body = response.json();

      expect(body).toMatchObject({ db: "error", elevenlabs: "ok", n8n: "ok" });
      expect(response.statusCode).toBe(503);

      await app.close();
    });

    it("marks elevenlabs as error when the agent is not configured", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status: 200 })),
      );

      const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: "postgres://invalid-host:5432/nope" }));
      const response = await app.inject({ method: "GET", url: "/api/ready" });

      expect(response.json()).toMatchObject({ elevenlabs: "error" });

      await app.close();
    });
  });
});
