import { describe, expect, it } from "vitest";
import { assertAllowedTestDatabase, isAllowedTestDatabaseName } from "./db-guard.js";

// Auftrag E7-01d §2: reiner Logiktest ohne DB, läuft immer (auch bei `pnpm test` ohne
// DATABASE_URL) - prüft, dass der globale Setup-Hook (global-setup.ts) bei falschem
// Datenbanknamen tatsächlich abbricht.
describe("isAllowedTestDatabaseName", () => {
  it("accepts the dedicated test database", () => {
    expect(isAllowedTestDatabaseName("simeas_vitest")).toBe(true);
  });

  it("accepts any name ending in _vitest", () => {
    expect(isAllowedTestDatabaseName("foo_vitest")).toBe(true);
  });

  it("rejects the shared environment database simeas_test", () => {
    expect(isAllowedTestDatabaseName("simeas_test")).toBe(false);
  });

  it("rejects other real databases", () => {
    expect(isAllowedTestDatabaseName("simeas")).toBe(false);
    expect(isAllowedTestDatabaseName("postgres")).toBe(false);
  });
});

describe("assertAllowedTestDatabase", () => {
  it("does nothing when DATABASE_URL is not set", () => {
    expect(() => assertAllowedTestDatabase(undefined)).not.toThrow();
  });

  it("passes for the dedicated test database", () => {
    expect(() => assertAllowedTestDatabase("postgres://simeas_ci:pw@127.0.0.1:5432/simeas_vitest")).not.toThrow();
  });

  it("aborts with a clear German error when pointed at the shared simeas_test database", () => {
    expect(() => assertAllowedTestDatabase("postgres://simeas_ci:pw@127.0.0.1:5432/simeas_test")).toThrow(/simeas_test/);
  });

  it("never includes the credentials from DATABASE_URL in the error message", () => {
    try {
      assertAllowedTestDatabase("postgres://simeas_ci:super-secret-pw@127.0.0.1:5432/simeas_test");
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain("super-secret-pw");
    }
  });

  it("aborts on a malformed DATABASE_URL instead of connecting", () => {
    expect(() => assertAllowedTestDatabase("not-a-url")).toThrow();
  });
});
