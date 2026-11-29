import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Admin-Routenschutz-Test (Auftrag E7-01 §1/§5) wird übersprungen.");
}

function config(overrides: Parameters<typeof testConfig>[0] = {}) {
  return testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, ADMIN_TOTP_KEY: randomUUID().replace(/-/g, "").padEnd(64, "0"), ...overrides });
}

/** `:param`-Platzhalter durch eine harmlose UUID ersetzen, damit die Route überhaupt greift (404 vs. 401 wäre sonst nicht aussagekräftig). */
function fillParams(url: string): string {
  return url.replace(/:([a-zA-Z]+)/g, () => randomUUID());
}

describe.skipIf(!realDatabaseUrl)("Jede geschützte Admin-Route ohne Cookie -> 401 (Auftrag E7-01 §1/§5)", () => {
  it("app.adminProtectedRoutes ist nicht leer und enthält keine Login-Routen", async () => {
    const app = await buildServer(config());
    expect(app.adminProtectedRoutes.length).toBeGreaterThan(0);
    const loginUrls = app.adminProtectedRoutes.filter((r) => r.url === "/api/admin/login" || r.url === "/api/admin/login/totp");
    expect(loginUrls).toHaveLength(0);
    await app.close();
  });

  it("rejects every registered protected admin route with 401 when no cookie is sent", async () => {
    const app = await buildServer(config());

    // Fastify erzeugt für jede GET-Route automatisch eine HEAD-Route (exposeHeadRoutes,
    // Standardverhalten) - dieselbe preHandler-Kette wie die zugehörige GET-Route, aber laut
    // HTTP-Spezifikation ohne Body (kein .json() möglich). Die GET-Variante deckt denselben
    // Codepfad bereits ab, HEAD wird deshalb übersprungen statt gesondert geprüft.
    const routes = app.adminProtectedRoutes.filter((route) => route.method !== "HEAD");
    expect(routes.length).toBeGreaterThan(0);

    for (const route of routes) {
      const response = await app.inject({ method: route.method as "GET" | "POST" | "PATCH" | "DELETE", url: fillParams(route.url) });
      expect(response.statusCode, `${route.method} ${route.url} sollte 401 liefern, war ${response.statusCode}`).toBe(401);
      expect(response.json().error.code).toBe("unauthorized");
    }

    await app.close();
  });
});
