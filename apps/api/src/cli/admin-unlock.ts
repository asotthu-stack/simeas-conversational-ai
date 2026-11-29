import { ConfigError, loadConfig } from "../config.js";
import { createDbClient } from "../db/client.js";
import { getOwnerAccount, unlockAdminAccount } from "../lib/admin/accounts.js";

/**
 * `pnpm --filter api admin:unlock` (Auftrag E7-01 §1): hebt eine Sperre nach 5
 * Fehlversuchen auf. Wirkt nur auf den Inhaberzugang (Auftrag E7-01e §6) - der
 * Agentenzugang kennt kein Sperrmodell (siehe `db/schema.ts` Tabellenkommentar).
 */
async function main(): Promise<void> {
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

  const { db, close } = createDbClient(config.DATABASE_URL);
  try {
    const user = await getOwnerAccount(db);
    if (!user) {
      console.error("Kein Inhaberzugang vorhanden.");
      process.exitCode = 1;
      return;
    }
    await unlockAdminAccount(db, user.id);
    console.log(`Inhaberzugang "${user.username}" entsperrt (Fehlversuche zurückgesetzt).`);
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
