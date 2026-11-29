import { describe, expect, it } from "vitest";
import {
  budapestDayRange,
  generateTicketCode,
  hashTicketCode,
  isDisposableEmail,
  isValidEmailSyntax,
  loadDisposableDomains,
  maskEmail,
  normalizeEmail,
} from "../src/lib/tickets.js";

// Auftrag E6-01 §1: keine DB nötig, laufen deshalb auch unter `pnpm test` (ohne test:db).
describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Visitor@Example.ORG  ")).toBe("visitor@example.org");
  });

  it("ignores dots and +tag only for gmail.com/googlemail.com", () => {
    expect(normalizeEmail("First.Last+demo@gmail.com")).toBe("firstlast@gmail.com");
    expect(normalizeEmail("a.b.c+x@googlemail.com")).toBe("abc@googlemail.com");
  });

  it("leaves dots and +tags untouched for every other provider (Konzept §5: vorsichtige Normalisierung)", () => {
    expect(normalizeEmail("First.Last+demo@example.org")).toBe("first.last+demo@example.org");
    expect(normalizeEmail("a.b+x@outlook.com")).toBe("a.b+x@outlook.com");
  });
});

describe("isValidEmailSyntax", () => {
  it("accepts well-formed addresses", () => {
    expect(isValidEmailSyntax("visitor@example.org")).toBe(true);
  });

  it("rejects obvious nonsense", () => {
    expect(isValidEmailSyntax("not-an-email")).toBe(false);
    expect(isValidEmailSyntax("missing-domain@")).toBe(false);
    expect(isValidEmailSyntax("@missing-local.org")).toBe(false);
    expect(isValidEmailSyntax("no-tld@example")).toBe(false);
  });
});

describe("generateTicketCode", () => {
  it("returns 8 characters from the reduced alphabet (no 0/O/1/I)", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateTicketCode();
      expect(code).toHaveLength(8);
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });

  it("is not trivially constant across calls", () => {
    const codes = new Set(Array.from({ length: 20 }, () => generateTicketCode()));
    expect(codes.size).toBeGreaterThan(1);
  });
});

describe("hashTicketCode", () => {
  it("is deterministic for the same code+pepper", () => {
    expect(hashTicketCode("ABCD2345", "pepper-1")).toBe(hashTicketCode("ABCD2345", "pepper-1"));
  });

  it("differs when the pepper differs (server secret matters)", () => {
    expect(hashTicketCode("ABCD2345", "pepper-1")).not.toBe(hashTicketCode("ABCD2345", "pepper-2"));
  });

  it("never contains the plaintext code", () => {
    expect(hashTicketCode("ABCD2345", "pepper-1")).not.toContain("ABCD2345");
  });
});

describe("maskEmail", () => {
  it("keeps only the first character and the domain", () => {
    expect(maskEmail("visitor@example.org")).toBe("v***@example.org");
  });
});

describe("loadDisposableDomains / isDisposableEmail", () => {
  it("loads at least 200 domains (Auftrag E6-01 §2)", () => {
    const domains = loadDisposableDomains();
    expect(domains.size).toBeGreaterThanOrEqual(200);
  });

  it("recognizes a well-known disposable domain", () => {
    expect(isDisposableEmail("someone@mailinator.com")).toBe(true);
    expect(isDisposableEmail("someone@guerrillamail.com")).toBe(true);
  });

  it("does not flag an ordinary domain", () => {
    expect(isDisposableEmail("someone@simeas.org")).toBe(false);
  });
});

describe("budapestDayRange", () => {
  it("returns a 24h-ish window that contains the reference instant", () => {
    const now = new Date("2026-09-21T10:00:00.000Z");
    const { start, end } = budapestDayRange(now);
    expect(start.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(end.getTime()).toBeGreaterThan(now.getTime());
    expect(end.getTime() - start.getTime()).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(end.getTime() - start.getTime()).toBeLessThan(25 * 60 * 60 * 1000);
  });

  it("accounts for the Budapest UTC+2 summer offset (21.09.2026 is CEST)", () => {
    // Budapest-Mitternacht am 21.09. (Sommerzeit, UTC+2) entspricht 20.09. 22:00 UTC.
    const { start } = budapestDayRange(new Date("2026-09-21T10:00:00.000Z"));
    expect(start.toISOString()).toBe("2026-09-20T22:00:00.000Z");
  });

  it("accounts for the Budapest UTC+1 winter offset", () => {
    // Budapest-Mitternacht am 21.01. (Winterzeit, UTC+1) entspricht 20.01. 23:00 UTC.
    const { start } = budapestDayRange(new Date("2026-01-21T10:00:00.000Z"));
    expect(start.toISOString()).toBe("2026-01-20T23:00:00.000Z");
  });
});
