import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { ConfigError, loadConfig } from "./config.js";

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

  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = path.join(here, "..", "drizzle");

  const client = postgres(config.DATABASE_URL, { max: 1 });
  try {
    await migrate(drizzle(client), { migrationsFolder });
    console.log(`Migrationen angewendet (${config.SIMEAS_ENV}).`);
  } finally {
    await client.end({ timeout: 1 });
  }
}

main().catch((error: unknown) => {
  // Nie das rohe Error-Objekt loggen: postgres-js hängt bei ungültigen URLs die
  // Eingabe (inkl. Zugangsdaten) als zusätzliche Eigenschaft an und console.error
  // würde sie ausgeben (Vorfall E3-02: Testpasswort landete dadurch im Journal).
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
