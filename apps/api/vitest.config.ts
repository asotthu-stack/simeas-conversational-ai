import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Auftrag E7-01d §2: bricht den gesamten Lauf ab, BEVOR ein Test eine DB-Verbindung
    // öffnet, wenn DATABASE_URL nicht auf eine dedizierte Testdatenbank zeigt (siehe
    // test/db-guard.ts) - unabhängig davon, wie die einzelnen Testhelfer aufräumen.
    globalSetup: ["./test/global-setup.ts"],
    testTimeout: 8000,
    // Auftrag E6-01: einige Tests prüfen global geteilte Zähler (Tageskontingent
    // Tickets, gleichzeitige Sitzungen) gegen die gemeinsam genutzte, zwischen
    // Läufen nicht zurückgesetzte Testdatenbank (siehe test/helpers.ts). Parallel
    // laufende Testdateien würden sich diese Zähler gegenseitig verschieben
    // (TOCTOU zwischen Basiswert-Messung und Prüfung) - Dateien laufen deshalb
    // sequenziell statt parallel.
    fileParallelism: false,
  },
});
