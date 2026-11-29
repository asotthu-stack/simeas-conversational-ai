import { execFileSync } from "node:child_process";
import { chmodSync, chownSync, mkdirSync, writeFileSync } from "node:fs";
import { ConfigError, loadConfig } from "../config.js";
import { createDbClient } from "../db/client.js";
import { persistOrRotateAgentToken } from "../lib/admin/accounts.js";

/** Auftrag E12-04e Punkt 5: getrennte Tokendateien je Umgebung - ein `SIMEAS_ENV=prod`-Lauf darf
 * das Testtoken nie überschreiben (Stolperstein 2 dieses Auftrags). */
function tokenFileForEnv(tokenDir: string, env: string): string {
  return env === "prod" ? `${tokenDir}/agent-admin-prod.token` : `${tokenDir}/agent-admin.token`;
}

/** Uid, Gid und Home-Verzeichnis des Betriebsbenutzers aus der Systemdatenbank (`getent passwd`),
 * nicht per Zeichenkette zusammengesetzt. */
function lookupOwner(username: string): { uid: number; gid: number; home: string } {
  const entry = execFileSync("getent", ["passwd", username], { encoding: "utf8" }).trim();
  // name:passwd:uid:gid:gecos:home:shell
  const fields = entry.split(":");
  const uid = Number(fields[2]);
  const gid = Number(fields[3]);
  const home = fields[5];
  if (!Number.isInteger(uid) || !Number.isInteger(gid) || !home) {
    throw new Error(`Benutzer "${username}" konnte nicht aufgeloest werden (getent passwd).`);
  }
  return { uid, gid, home };
}

/**
 * `pnpm --filter api admin:agent-token` (Auftrag E7-01e §6). Legt den Agentenzugang der
 * jeweiligen Umgebung (`config.SIMEAS_ENV`, je eigene DB) an oder erneuert sein Token. Der
 * Klartext-Token wird NIE auf dem Terminal ausgegeben, sondern direkt in
 * `<Home des Betriebsbenutzers>/.simeas/agent-admin.token` (test/dev) bzw. `agent-admin-prod.token` (prod,
 * Auftrag E12-04e Punkt 5 - getrennt, damit ein Prod-Lauf das Testtoken nie überschreibt)
 * geschrieben (Verzeichnis 700, Datei je 600, Eigentümer ist der Betriebsbenutzer aus `SIMEAS_AGENT_TOKEN_OWNER`) - das ist die einzige Stelle,
 * an der er außerhalb der Datenbank (dort nur als Hash) liegt, und der einzige Secret-Ort, den
 * Claude-Code-Agenten lesen dürfen (CLAUDE.md "Admin-Zugänge"). Muss deshalb als root laufen
 * (chown auf den Betriebsbenutzer erfordert das), NICHT wie `admin:setup` als `simeas` - der Dienstbenutzer
 * `simeas` hat ohnehin keinen Zugriff auf das Home-Verzeichnis des Betriebsbenutzers (0700). Andreas hat eigenen
 * Root-/Sudo-Zugriff auf dem Server (siehe Docs/Sudo-Whitelist.md), Beispielaufruf im Bericht
 * bzw. CLAUDE.md.
 */
async function main(): Promise<void> {
  console.log("Legt den Agentenzugang an oder erneuert sein Token (Rolle 'agent', nur loopback) - fuer den Inhaberzugang: pnpm --filter api admin:setup.\n");

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  if (!config.ADMIN_TOTP_KEY) {
    // Kein harter Abbruch: der Agentenzugang selbst braucht ADMIN_TOTP_KEY nicht (kein TOTP),
    // aber ALLE /api/admin/*-Routen antworten ohne ihn 503 "not_configured" (routes/admin/guards.ts
    // requireAdminConfigured) - ein Hinweis genügt, das Konto wird trotzdem angelegt.
    console.error("Hinweis: ADMIN_TOTP_KEY ist nicht gesetzt - /api/admin/* antwortet bis dahin 503, auch fuer den Agentenzugang. Token wird trotzdem angelegt.");
  }

  const ownerName = process.env.SIMEAS_AGENT_TOKEN_OWNER?.trim();
  if (!ownerName) {
    console.error(
      "SIMEAS_AGENT_TOKEN_OWNER ist nicht gesetzt (Pflicht): Name des Betriebsbenutzers, dem die Tokendatei gehoeren soll.\n" +
        "Beispiel: SIMEAS_AGENT_TOKEN_OWNER=<benutzer> (siehe Docs/Betrieb/Runbook.md).",
    );
    process.exitCode = 1;
    return;
  }

  if (process.getuid?.() !== 0) {
    console.error(
      `Muss als root laufen (fuer chown auf "${ownerName}"). Beispiel (test):\n` +
        `  sudo bash -c 'cd /opt/simeas/apps/api && set -a; source /etc/simeas/config.env; SIMEAS_ENV=test; SIMEAS_AGENT_TOKEN_OWNER=<benutzer>; set +a; node dist/cli/admin-agent-token.js'\n` +
        `Beispiel (prod, schreibt nach agent-admin-prod.token):\n` +
        `  sudo bash -c 'cd /opt/simeas/apps/api && set -a; source /etc/simeas/config.env; SIMEAS_ENV=prod; SIMEAS_AGENT_TOKEN_OWNER=<benutzer>; set +a; node dist/cli/admin-agent-token.js'`,
    );
    process.exitCode = 1;
    return;
  }

  const { db, close } = createDbClient(config.DATABASE_URL);
  try {
    const { uid, gid, home } = lookupOwner(ownerName);
    const tokenDir = `${home}/.simeas`;
    const tokenFile = tokenFileForEnv(tokenDir, config.SIMEAS_ENV);
    const result = await persistOrRotateAgentToken(db);

    mkdirSync(tokenDir, { recursive: true, mode: 0o700 });
    chownSync(tokenDir, uid, gid);
    chmodSync(tokenDir, 0o700);
    writeFileSync(tokenFile, `${result.token}\n`, { mode: 0o600 });
    chownSync(tokenFile, uid, gid);
    chmodSync(tokenFile, 0o600);

    console.log(`\nAgentenzugang "${result.username}" (id ${result.adminUserId}) ${result.rotated ? "erneuert" : "angelegt"}.`);
    console.log(`Token geschrieben nach ${tokenFile} (Eigentümer ${ownerName}, Modus 600) - wird hier nicht angezeigt.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
