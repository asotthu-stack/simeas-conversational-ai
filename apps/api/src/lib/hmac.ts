import { createHmac, timingSafeEqual } from "node:crypto";

export function signBody(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function safeEqualHex(expectedHex: string, receivedHex: string): boolean {
  let expectedBuf: Buffer;
  let receivedBuf: Buffer;
  try {
    expectedBuf = Buffer.from(expectedHex, "hex");
    receivedBuf = Buffer.from(receivedHex, "hex");
  } catch {
    return false;
  }
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, receivedBuf);
}

/** Vergleicht die gesendete Signatur konstant in der Zeit gegen den erwarteten HMAC. */
export function verifySignature(rawBody: string, secret: string, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) {
    return false;
  }
  return safeEqualHex(signBody(rawBody, secret), signatureHeader);
}

export type ElevenLabsSignatureFailure = "missing_header" | "malformed_header" | "timestamp_out_of_tolerance" | "signature_mismatch";
export type ElevenLabsSignatureResult = { ok: true } | { ok: false; reason: ElevenLabsSignatureFailure };

/** Zeitstempeltoleranz für den ElevenLabs-Webhook (Auftrag E6-03 §1, ElevenLabs-Doku). */
export const ELEVENLABS_SIGNATURE_TOLERANCE_MS = 30 * 60 * 1000;

/**
 * Prüft die ElevenLabs-Post-Call-Webhook-Signatur (Auftrag E6-03 §1, ElevenLabs-Doku
 * "Post-call webhooks"): Header-Format `t=<unix_seconds>,v0=<hmac-sha256 hex>`, HMAC
 * über die Zeichenkette `"<t>.<rawBody>"`. Ein zu alter/zu neuer Zeitstempel (>30min
 * Abstand zur Serverzeit) gilt auch bei korrektem HMAC als ungültig (Replay-Schutz).
 */
export function verifyElevenLabsSignature(rawBody: string, secret: string, headerValue: string | undefined, now: Date = new Date()): ElevenLabsSignatureResult {
  if (!headerValue) {
    return { ok: false, reason: "missing_header" };
  }
  const parts = new Map<string, string>();
  for (const piece of headerValue.split(",")) {
    const [key, value] = piece.split("=", 2);
    if (key && value) {
      parts.set(key.trim(), value.trim());
    }
  }
  const timestampRaw = parts.get("t");
  const signature = parts.get("v0");
  if (!timestampRaw || !signature) {
    return { ok: false, reason: "malformed_header" };
  }
  const timestampSeconds = Number(timestampRaw);
  if (!Number.isFinite(timestampSeconds)) {
    return { ok: false, reason: "malformed_header" };
  }
  if (Math.abs(now.getTime() - timestampSeconds * 1000) > ELEVENLABS_SIGNATURE_TOLERANCE_MS) {
    return { ok: false, reason: "timestamp_out_of_tolerance" };
  }
  const expected = createHmac("sha256", secret).update(`${timestampRaw}.${rawBody}`, "utf8").digest("hex");
  if (!safeEqualHex(expected, signature)) {
    return { ok: false, reason: "signature_mismatch" };
  }
  return { ok: true };
}

/** Gegenstück zu `verifyElevenLabsSignature` - für Tests und den `scenario=webhook`-Selbsttest (Auftrag E6-03 §5). */
export function signElevenLabsWebhook(rawBody: string, secret: string, timestampSeconds: number = Math.floor(Date.now() / 1000)): string {
  const t = String(timestampSeconds);
  const v0 = createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
  return `t=${t},v0=${v0}`;
}
