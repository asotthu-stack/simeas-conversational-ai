import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Zufälliges, sitzungsgebundenes Token (32 Byte, siehe Auftrag E4-01 §Bereits vorbereitet). */
export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Konstante Vergleichszeit, unabhängig davon ob die Längen abweichen. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}
