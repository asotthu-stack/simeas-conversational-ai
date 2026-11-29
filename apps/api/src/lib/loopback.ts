const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Prüft die ECHTE Socket-Adresse einer Anfrage - nie `request.ip` (Fastify läuft mit
 * `trustProxy: true`, siehe `server.ts`, und würde dort einem `X-Forwarded-For`-Header
 * vertrauen). Gemeinsame Grundlage für `routes/internal.ts` (`requireLoopback`), die
 * Rate-Limit-Allowlist in `server.ts` und den Agenten-Tokenpfad in
 * `routes/admin/guards.ts` (Auftrag E7-01e §3) - ein von nginx durchgereichter Aufruf
 * mit gefälschtem `X-Forwarded-For` bleibt so in allen drei Fällen erkennbar nicht-loopback.
 */
export function isLoopbackAddress(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK_ADDRESSES.has(address);
}
