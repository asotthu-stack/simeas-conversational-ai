import qrcodeTerminal from "qrcode-terminal";
import { ConfigError, loadConfig } from "../config.js";
import { createDbClient } from "../db/client.js";
import { persistAdminAccount, prepareAdminSetup } from "../lib/admin/accounts.js";
import { createCliPrompt } from "../lib/admin/cli-prompt.js";
import { ADMIN_PASSWORD_MIN_LENGTH } from "../lib/admin/passwords.js";
import { verifyTotpCode } from "../lib/admin/totp.js";

/**
 * `pnpm --filter api admin:setup` (Auftrag E7-01 §1). Legt AUSSCHLIESSLICH den
 * Inhaberzugang an (Rolle "owner", Passwort+TOTP, für Andreas' Browser/Dashboard-
 * Login) - für den Agentenzugang (Rolle "agent", Token, nur loopback) gibt es das
 * getrennte Kommando `pnpm --filter api admin:agent-token` (Auftrag E7-01e §6);
 * beide bestehen unabhängig voneinander nebeneinander. Fragt Benutzername/Passwort
 * interaktiv ab, zeigt das TOTP-Geheimnis als `otpauth://`-URI und QR-Code sowie
 * zehn Wiederherstellungscodes NUR EINMAL auf dem Terminal, verlangt zur
 * Bestätigung einen gültigen TOTP-Code, bevor irgendetwas gespeichert wird. Schreibt
 * nie Geheimnisse in Logs/Dateien (nur `process.stdout` innerhalb dieses Laufs).
 */
async function main(): Promise<void> {
  console.log("Legt den Inhaberzugang an (Rolle 'owner', Passwort+TOTP) - fuer den Agentenzugang: pnpm --filter api admin:agent-token.\n");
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
    console.error("ADMIN_TOTP_KEY ist nicht gesetzt. Zuerst: openssl rand -hex 32 | sudo -n simeas-secret set ADMIN_TOTP_KEY (danach den Dienst neu laden).");
    process.exitCode = 1;
    return;
  }

  const { db, close } = createDbClient(config.DATABASE_URL);
  const prompt = createCliPrompt();
  try {
    const username = await prompt.ask("Benutzername: ");
    if (!username) {
      console.error("Benutzername darf nicht leer sein.");
      process.exitCode = 1;
      return;
    }

    let password = "";
    for (;;) {
      const first = await prompt.askHidden(`Passwort (min. ${ADMIN_PASSWORD_MIN_LENGTH} Zeichen): `);
      if (first.length < ADMIN_PASSWORD_MIN_LENGTH) {
        console.error(`Zu kurz - mindestens ${ADMIN_PASSWORD_MIN_LENGTH} Zeichen.`);
        continue;
      }
      const second = await prompt.askHidden("Passwort wiederholen: ");
      if (first !== second) {
        console.error("Passwörter stimmen nicht überein, bitte erneut.");
        continue;
      }
      password = first;
      break;
    }

    const prepared = prepareAdminSetup(username);
    console.log("\notpauth-URI (für Authenticator-Apps ohne QR-Scan):");
    console.log(prepared.otpauthUri);
    console.log("\nQR-Code:");
    await new Promise<void>((resolve) => {
      qrcodeTerminal.generate(prepared.otpauthUri, { small: true }, (qr: string) => {
        console.log(qr);
        resolve();
      });
    });
    console.log("Wiederherstellungscodes (nur jetzt sichtbar - offline sichern, z. B. ausdrucken):");
    for (const code of prepared.recoveryCodes) {
      console.log(`  ${code}`);
    }

    const confirmCode = await prompt.ask("\nZur Bestätigung aktuellen TOTP-Code aus der Authenticator-App eingeben: ");
    if (verifyTotpCode(confirmCode, prepared.totpSecret) === null) {
      console.error("TOTP-Code ungültig - es wurde NICHTS gespeichert. Bitte erneut ausführen.");
      process.exitCode = 1;
      return;
    }

    const result = await persistAdminAccount(db, config, { username, password }, prepared);
    console.log(`\nAdmin-Konto "${username}" eingerichtet (id ${result.adminUserId}).`);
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
