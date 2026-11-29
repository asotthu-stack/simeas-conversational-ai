import qrcodeTerminal from "qrcode-terminal";
import { ConfigError, loadConfig } from "../config.js";
import { createDbClient } from "../db/client.js";
import { getOwnerAccount, persistAdminTotpReset, prepareAdminSetup } from "../lib/admin/accounts.js";
import { createCliPrompt } from "../lib/admin/cli-prompt.js";
import { verifyTotpCode } from "../lib/admin/totp.js";

/**
 * `pnpm --filter api admin:reset-totp` (Auftrag E7-01 §1). Erzeugt ein neues
 * TOTP-Geheimnis und neue Wiederherstellungscodes für den Inhaberzugang (Rolle
 * "owner") - erst nach bestätigtem TOTP-Code wird etwas gespeichert (wie
 * `admin:setup`), damit ein Tippfehler nicht versehentlich aussperrt. Wirkt
 * NIE auf den Agentenzugang (Auftrag E7-01e §6: der hat kein TOTP, dafür
 * `admin:agent-token`).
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
  if (!config.ADMIN_TOTP_KEY) {
    console.error("ADMIN_TOTP_KEY ist nicht gesetzt.");
    process.exitCode = 1;
    return;
  }

  const { db, close } = createDbClient(config.DATABASE_URL);
  const prompt = createCliPrompt();
  try {
    const user = await getOwnerAccount(db);
    if (!user) {
      console.error("Kein Inhaberzugang vorhanden - zuerst admin:setup ausführen.");
      process.exitCode = 1;
      return;
    }

    const prepared = prepareAdminSetup(user.username);
    console.log(`\nNeues TOTP-Geheimnis für "${user.username}":`);
    console.log(prepared.otpauthUri);
    console.log("\nQR-Code:");
    await new Promise<void>((resolve) => {
      qrcodeTerminal.generate(prepared.otpauthUri, { small: true }, (qr: string) => {
        console.log(qr);
        resolve();
      });
    });
    console.log("Neue Wiederherstellungscodes (ersetzen die alten, nur jetzt sichtbar):");
    for (const code of prepared.recoveryCodes) {
      console.log(`  ${code}`);
    }

    const confirmCode = await prompt.ask("\nZur Bestätigung aktuellen TOTP-Code aus der Authenticator-App eingeben: ");
    if (verifyTotpCode(confirmCode, prepared.totpSecret) === null) {
      console.error("TOTP-Code ungültig - es wurde NICHTS geändert. Bitte erneut ausführen.");
      process.exitCode = 1;
      return;
    }

    await persistAdminTotpReset(db, config, user.id, prepared);
    console.log(`\nTOTP-Geheimnis für "${user.username}" ersetzt.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    prompt.close();
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
