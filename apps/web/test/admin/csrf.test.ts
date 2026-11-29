import { afterEach, describe, expect, it } from "vitest";
import { readAdminCsrfCookie } from "../../src/admin/csrf";

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  }
}

describe("readAdminCsrfCookie", () => {
  afterEach(() => {
    clearCookies();
  });

  it("returns null when the cookie is absent", () => {
    expect(readAdminCsrfCookie()).toBeNull();
  });

  it("reads the simeas_admin_csrf cookie value", () => {
    document.cookie = "simeas_admin_csrf=abc123; path=/";
    expect(readAdminCsrfCookie()).toBe("abc123");
  });

  it("decodes a URL-encoded value and ignores other cookies", () => {
    document.cookie = "other=1; path=/";
    document.cookie = "simeas_admin_csrf=a%2Fb%3Dc; path=/";
    expect(readAdminCsrfCookie()).toBe("a/b=c");
  });
});
