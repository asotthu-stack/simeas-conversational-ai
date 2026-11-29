import { HealthResponseSchema } from "@simeas/shared";
import { describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

describe("GET /api/health", () => {
  it("responds ok:true without touching the database", async () => {
    const app = await buildServer(testConfig());
    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    expect(HealthResponseSchema.parse(response.json())).toEqual({
      ok: true,
      env: "test",
      version: "0.1.0-test",
    });
    expect(response.headers["x-powered-by"]).toBeUndefined();

    await app.close();
  });
});
