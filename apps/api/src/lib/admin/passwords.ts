import * as argon2 from "argon2";

export const ADMIN_PASSWORD_MIN_LENGTH = 12;

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/**
 * Argon2id-Hash eines beliebigen, festen Werts - wird bei unbekanntem Benutzernamen
 * anstelle des echten Passwort-Hashes verifiziert (Auftrag E7-01 §1: "einheitliche
 * Fehlermeldung ohne Hinweis, ob Benutzer existiert; zeitkonstante Vergleiche"), damit
 * ein fehlender Benutzer nicht durch eine kürzere Antwortzeit erkennbar wird.
 */
let cachedDummyHash: Promise<string> | undefined;
export function dummyPasswordHash(): Promise<string> {
  if (!cachedDummyHash) {
    cachedDummyHash = hashPassword("dummy-password-not-a-real-account-000");
  }
  return cachedDummyHash;
}
