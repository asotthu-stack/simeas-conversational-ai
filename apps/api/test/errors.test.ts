import { ApiErrorSchema } from "@simeas/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

describe("unified error format", () => {
  it("returns 404 for unknown /api/* routes", async () => {
    const app = await buildServer(testConfig());
    const response = await app.inject({ method: "GET", url: "/api/nope" });

    expect(response.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe("not_found");

    await app.close();
  });

  it("maps a Zod validation error to 400", async () => {
    const app = await buildServer(testConfig());
    app.get("/__test/zod-error", () => {
      z.object({ required: z.string() }).parse({});
    });
    const response = await app.inject({ method: "GET", url: "/__test/zod-error" });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe("bad_request");

    await app.close();
  });

  it("maps an unexpected error to 500 without leaking details", async () => {
    const app = await buildServer(testConfig());
    app.get("/__test/boom", () => {
      throw new Error("boom - internal detail that must not leak");
    });
    const response = await app.inject({ method: "GET", url: "/__test/boom" });

    expect(response.statusCode).toBe(500);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe("internal_error");
    expect(response.payload).not.toContain("boom");

    await app.close();
  });
});
