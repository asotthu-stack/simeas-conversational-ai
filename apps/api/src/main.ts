import { ConfigError, loadConfig } from "./config.js";
import { buildServer } from "./server.js";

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

  const app = await buildServer(config);

  const shutdown = async (): Promise<void> => {
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    app.log.error({ msg: "listen fehlgeschlagen", reason: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  // Nie das rohe Error-Objekt loggen (kann bei postgres-js z. B. die Verbindungs-URL
  // inkl. Zugangsdaten als Zusatzfeld enthalten, siehe migrate.ts).
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
