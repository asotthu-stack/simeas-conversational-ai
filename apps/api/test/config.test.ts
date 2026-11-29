import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const validEnv = {
  SIMEAS_ENV: "dev",
  DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/simeas",
};

describe("loadConfig", () => {
  it("applies defaults for optional keys", () => {
    const config = loadConfig(validEnv as unknown as NodeJS.ProcessEnv);
    expect(config.PORT).toBe(3100);
    expect(config.HOST).toBe("127.0.0.1");
    expect(config.LOG_LEVEL).toBe("info");
  });

  it("throws a ConfigError naming only the missing key, never a value", () => {
    const { DATABASE_URL: _omit, ...withoutDatabaseUrl } = validEnv;
    try {
      loadConfig(withoutDatabaseUrl as unknown as NodeJS.ProcessEnv);
      expect.unreachable("loadConfig should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const configError = error as ConfigError;
      expect(configError.missingKeys).toEqual(["DATABASE_URL"]);
      expect(configError.message).not.toContain("postgres://");
    }
  });

  it("rejects an unknown SIMEAS_ENV value", () => {
    expect(() => loadConfig({ ...validEnv, SIMEAS_ENV: "staging" } as unknown as NodeJS.ProcessEnv)).toThrow(ConfigError);
  });
});

// Auftrag E7-03 §2: RETENTION_DAYS Standard 30, Obergrenze 30 strukturell (nicht nur per
// Konvention) erzwungen - ein Umgebungswert >30 lässt loadConfig() scheitern statt die
// Grenze still zu ignorieren oder zu kappen.
describe("loadConfig – RETENTION_DAYS (Auftrag E7-03 §2)", () => {
  it("defaults to 30 when unset", () => {
    const config = loadConfig(validEnv as unknown as NodeJS.ProcessEnv);
    expect(config.RETENTION_DAYS).toBe(30);
  });

  it("accepts a smaller configured value", () => {
    const config = loadConfig({ ...validEnv, RETENTION_DAYS: "14" } as unknown as NodeJS.ProcessEnv);
    expect(config.RETENTION_DAYS).toBe(14);
  });

  it("rejects a configured value above 30 - the 30-day cap is not configurable", () => {
    expect(() => loadConfig({ ...validEnv, RETENTION_DAYS: "31" } as unknown as NodeJS.ProcessEnv)).toThrow(ConfigError);
  });

  it("rejects zero/negative values", () => {
    expect(() => loadConfig({ ...validEnv, RETENTION_DAYS: "0" } as unknown as NodeJS.ProcessEnv)).toThrow(ConfigError);
  });
});

// Auftrag E7-03b §1: N8N_API_KEY ist optional, kein Standardwert - fehlt er, bleibt das
// bisherige Verhalten von purgeSessionData (status:"skipped") unverändert.
describe("loadConfig – N8N_API_KEY (Auftrag E7-03b §1)", () => {
  it("is undefined when unset (no default)", () => {
    const config = loadConfig(validEnv as unknown as NodeJS.ProcessEnv);
    expect(config.N8N_API_KEY).toBeUndefined();
  });

  it("passes through a configured value unchanged", () => {
    const config = loadConfig({ ...validEnv, N8N_API_KEY: "n8n-real-key" } as unknown as NodeJS.ProcessEnv);
    expect(config.N8N_API_KEY).toBe("n8n-real-key");
  });
});

// Nachbesserung E7-01c (Befund 1): PUBLIC_BASE_URL_TEST überschreibt PUBLIC_BASE_URL nur
// bei SIMEAS_ENV=test, nach demselben Muster wie DATABASE_URL_TEST (siehe oben, ADR-008).
describe("loadConfig – PUBLIC_BASE_URL_TEST (Nachbesserung E7-01c)", () => {
  const base = {
    ...validEnv,
    SIMEAS_ENV: "test",
    PUBLIC_BASE_URL: "https://simeas.org",
    PUBLIC_BASE_URL_TEST: "https://test.simeas.org",
  };

  it("uses PUBLIC_BASE_URL_TEST when SIMEAS_ENV=test and it is set", () => {
    const config = loadConfig(base as unknown as NodeJS.ProcessEnv);
    expect(config.PUBLIC_BASE_URL).toBe("https://test.simeas.org");
  });

  it("falls back to PUBLIC_BASE_URL when SIMEAS_ENV=test but PUBLIC_BASE_URL_TEST is unset", () => {
    const { PUBLIC_BASE_URL_TEST: _omit, ...withoutOverride } = base;
    const config = loadConfig(withoutOverride as unknown as NodeJS.ProcessEnv);
    expect(config.PUBLIC_BASE_URL).toBe("https://simeas.org");
  });

  it("never applies PUBLIC_BASE_URL_TEST when SIMEAS_ENV=prod (prod behaviour unchanged)", () => {
    const config = loadConfig({ ...base, SIMEAS_ENV: "prod" } as unknown as NodeJS.ProcessEnv);
    expect(config.PUBLIC_BASE_URL).toBe("https://simeas.org");
  });
});
