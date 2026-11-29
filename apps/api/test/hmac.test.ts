import { describe, expect, it } from "vitest";
import { signBody, signElevenLabsWebhook, verifyElevenLabsSignature, verifySignature } from "../src/lib/hmac.js";

describe("verifySignature", () => {
  it("accepts a signature computed with the same secret", () => {
    const body = JSON.stringify({ hello: "world" });
    const signature = signBody(body, "secret-1");
    expect(verifySignature(body, "secret-1", signature)).toBe(true);
  });

  it("rejects a signature computed with a different secret", () => {
    const body = JSON.stringify({ hello: "world" });
    const signature = signBody(body, "secret-1");
    expect(verifySignature(body, "secret-2", signature)).toBe(false);
  });

  it("rejects a tampered body", () => {
    const signature = signBody(JSON.stringify({ hello: "world" }), "secret-1");
    expect(verifySignature(JSON.stringify({ hello: "mars" }), "secret-1", signature)).toBe(false);
  });

  it("rejects a missing signature header", () => {
    expect(verifySignature("{}", "secret-1", undefined)).toBe(false);
  });

  it("rejects a non-hex signature header without throwing", () => {
    expect(verifySignature("{}", "secret-1", "not-hex-!!")).toBe(false);
  });
});

// Auftrag E6-03 §1: ElevenLabs-Post-Call-Webhook-Signatur (t=<unix>,v0=<hmac-sha256 hex über "<t>.<body>">).
describe("verifyElevenLabsSignature", () => {
  const body = JSON.stringify({ type: "post_call_transcription", data: { conversation_id: "conv_1" } });

  it("accepts a signature computed with the same secret and a fresh timestamp", () => {
    const now = new Date();
    const header = signElevenLabsWebhook(body, "wh-secret-1", Math.floor(now.getTime() / 1000));
    expect(verifyElevenLabsSignature(body, "wh-secret-1", header, now)).toEqual({ ok: true });
  });

  it("rejects a signature computed with a different secret", () => {
    const now = new Date();
    const header = signElevenLabsWebhook(body, "wh-secret-1", Math.floor(now.getTime() / 1000));
    expect(verifyElevenLabsSignature(body, "wh-secret-2", header, now)).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("rejects a tampered body", () => {
    const now = new Date();
    const header = signElevenLabsWebhook(body, "wh-secret-1", Math.floor(now.getTime() / 1000));
    const tampered = JSON.stringify({ type: "post_call_transcription", data: { conversation_id: "conv_evil" } });
    expect(verifyElevenLabsSignature(tampered, "wh-secret-1", header, now)).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("rejects a missing signature header", () => {
    expect(verifyElevenLabsSignature(body, "wh-secret-1", undefined)).toEqual({ ok: false, reason: "missing_header" });
  });

  it("rejects a malformed header (missing v0 part)", () => {
    const now = new Date();
    expect(verifyElevenLabsSignature(body, "wh-secret-1", `t=${Math.floor(now.getTime() / 1000)}`, now)).toEqual({ ok: false, reason: "malformed_header" });
  });

  it("rejects a timestamp more than 30 minutes in the past even with a correct HMAC", () => {
    const now = new Date();
    const staleTimestamp = Math.floor(now.getTime() / 1000) - 31 * 60;
    const header = signElevenLabsWebhook(body, "wh-secret-1", staleTimestamp);
    expect(verifyElevenLabsSignature(body, "wh-secret-1", header, now)).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" });
  });

  it("rejects a timestamp more than 30 minutes in the future even with a correct HMAC", () => {
    const now = new Date();
    const futureTimestamp = Math.floor(now.getTime() / 1000) + 31 * 60;
    const header = signElevenLabsWebhook(body, "wh-secret-1", futureTimestamp);
    expect(verifyElevenLabsSignature(body, "wh-secret-1", header, now)).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" });
  });

  it("accepts a timestamp exactly at the 30 minute boundary", () => {
    // Ganzzahlige Sekunde, damit der Header-Zeitstempel (immer Ganzzahlsekunden) exakt
    // 30*60*1000ms vor "now" liegt, statt durch Millisekunden-Rundung leicht darüber.
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const boundaryTimestamp = Math.floor(now.getTime() / 1000) - 30 * 60;
    const header = signElevenLabsWebhook(body, "wh-secret-1", boundaryTimestamp);
    expect(verifyElevenLabsSignature(body, "wh-secret-1", header, now)).toEqual({ ok: true });
  });
});
