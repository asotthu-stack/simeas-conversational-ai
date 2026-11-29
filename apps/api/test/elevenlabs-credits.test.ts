import { afterEach, describe, expect, it, vi } from "vitest";
import { clearElevenLabsCreditsCacheForTests, clearElevenLabsCreditsLogDedupeForTests, fetchElevenLabsCredits } from "../src/lib/elevenlabs-credits.js";
import type { Config } from "../src/config.js";

// Auftrag E12-01 §1: reine Abruf-/Parsing-Tests (gemocktes `fetch`, kein DB-Zugriff nötig -
// `getElevenLabsCreditsStatus`/die Schwellenlogik laufen in den DB-gestützten Tests, siehe
// `test:db`-Suite). Keine echte Netzwerkverbindung, kein echter Schlüssel.
function configWithKey(key: string | undefined): Config {
  return { ELEVENLABS_API_KEY: key } as Config;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearElevenLabsCreditsCacheForTests();
  clearElevenLabsCreditsLogDedupeForTests();
});

describe("fetchElevenLabsCredits", () => {
  it("ok: liefert verbraucht/verfügbar/Tarif/Rücksetzdatum aus einer vollen Antwort", async () => {
    const resetUnix = 1_800_000_000;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ character_count: 1000, character_limit: 10_000, tier: "creator", next_character_count_reset_unix: resetUnix }), { status: 200 })),
    );
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("ok");
    expect(snapshot.usedCredits).toBe(1000);
    expect(snapshot.totalCredits).toBe(10_000);
    expect(snapshot.remainingCredits).toBe(9_000);
    expect(snapshot.percentRemaining).toBeCloseTo(90);
    expect(snapshot.tier).toBe("creator");
    expect(snapshot.nextResetAt?.getTime()).toBe(resetUnix * 1000);
  });

  it("knapp: niedriger Restanteil wird korrekt berechnet (keine Sonderbehandlung nötig)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ character_count: 9_500, character_limit: 10_000, tier: "starter" }), { status: 200 })));
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("ok");
    expect(snapshot.remainingCredits).toBe(500);
    expect(snapshot.percentRemaining).toBeCloseTo(5);
  });

  it("leer: 0 verbleibende Credits bleibt state ok (0 % - die Sperrschwelle entscheidet, nicht dieses Modul)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ character_count: 10_000, character_limit: 10_000 }), { status: 200 })));
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("ok");
    expect(snapshot.remainingCredits).toBe(0);
    expect(snapshot.percentRemaining).toBe(0);
  });

  it("401: fehlende Leseberechtigung liefert state unknown, blockiert nie", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 })));
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("unknown");
    expect(snapshot.remainingCredits).toBeNull();
  });

  it("401 mit detail.status/detail.code: loggt HTTP-Status + ElevenLabs-Code, nie den Schlüssel/die Rohantwort (Auftrag E12-04e Punkt 4)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: { status: "invalid_api_key", code: "missing_permissions", message: "geheimnisartiger Volltext" } }), { status: 401 })),
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged = warnSpy.mock.calls[0]![0] as string;
    expect(logged).toContain("HTTP 401");
    expect(logged).toContain("invalid_api_key");
    expect(logged).toContain("missing_permissions");
    expect(logged).not.toContain("test-key");
    expect(logged).not.toContain("geheimnisartiger Volltext");
    warnSpy.mockRestore();
  });

  it("200 ohne erwartete Felder: liefert state unknown und loggt die fehlenden Feldnamen", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ tier: "creator" }), { status: 200 })));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("unknown");
    const logged = warnSpy.mock.calls[0]![0] as string;
    expect(logged).toContain("character_count");
    expect(logged).toContain("character_limit");
    warnSpy.mockRestore();
  });

  it("loggt denselben Unknown-Grund nur einmal, bis sich der Zustand ändert", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { status: "invalid_api_key" } }), { status: 401 })));
    await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ character_count: 1, character_limit: 10 }), { status: 200 })));
    const okSnapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(okSnapshot.state).toBe("ok");

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { status: "invalid_api_key" } }), { status: 401 })));
    await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("Timeout/Netzwerkfehler liefert state unknown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      }),
    );
    const snapshot = await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    expect(snapshot.state).toBe("unknown");
  });

  it("ohne ELEVENLABS_API_KEY liefert state unknown, ohne fetch aufzurufen", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const snapshot = await fetchElevenLabsCredits(configWithKey(undefined), { force: true });
    expect(snapshot.state).toBe("unknown");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cacht mindestens 5 Minuten (kein zweiter fetch-Aufruf ohne force)", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ character_count: 0, character_limit: 100 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await fetchElevenLabsCredits(configWithKey("test-key"), { force: true });
    await fetchElevenLabsCredits(configWithKey("test-key"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
