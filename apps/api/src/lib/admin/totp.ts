import { authenticator } from "otplib";
import { randomBytes } from "node:crypto";

// RFC 6238: 30s-Schritt, ±1 Schrittfenster (Auftrag E7-01 §1).
authenticator.options = { step: 30, digits: 6, window: 1 };

export function generateTotpSecret(): string {
  return authenticator.generateSecret();
}

export function totpKeyUri(username: string, secret: string): string {
  return authenticator.keyuri(username, "SIMEAS Admin", secret);
}

/** Nur für den Selbsttest (`?scenario=admin`, Auftrag E7-01 §6): berechnet den aktuell gültigen Code. */
export function generateTotpCode(secret: string): string {
  return authenticator.generate(secret);
}

/**
 * Prüft einen TOTP-Code und liefert den tatsächlich getroffenen Zeitschritt
 * zurück (Auftrag E7-01 §1: "Wiederverwendung desselben Codes verhindert").
 * `null` bei ungültigem Code. Der Aufrufer vergleicht den Schritt gegen
 * `admin_users.totp_last_step` und lehnt eine exakte Wiederholung ab, auch
 * wenn der Code selbst innerhalb des ±1-Fensters weiterhin gültig wäre.
 */
export function verifyTotpCode(code: string, secret: string): number | null {
  const delta = authenticator.checkDelta(code.trim(), secret);
  if (delta === null || delta === undefined) {
    return null;
  }
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  return currentStep + delta;
}

const RECOVERY_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Zehn Wiederherstellungscodes im Format XXXX-XXXX (Auftrag E7-01 §1), nur einmal im Klartext sichtbar. */
export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let raw = "";
    for (let j = 0; j < 8; j++) {
      raw += RECOVERY_CODE_ALPHABET[bytes[j] % RECOVERY_CODE_ALPHABET.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}
