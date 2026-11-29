/**
 * Schutz gegen Rückfall (Auftrag E7-01d): am 22.09.2026 hat `pnpm --filter api test:db`
 * gegen die vom Dienst `simeas-api-test` mitgenutzte Datenbank `simeas_test` ein echtes
 * Admin-Konto gelöscht (`createTestAdmin` räumt "alle" `admin_users`-Zeilen auf, siehe
 * `helpers.ts`). Diese Funktion ist die zweite, unabhängige Sicherung: sie prüft den
 * Datenbanknamen aus `DATABASE_URL`, BEVOR irgendein Test eine Verbindung öffnet, und
 * bricht den gesamten Testlauf ab, wenn er nicht auf eine dedizierte Testdatenbank zeigt
 * - unabhängig davon, wie sorgfältig einzelne Testhelfer aufräumen.
 */
export function isAllowedTestDatabaseName(name: string): boolean {
  return name.endsWith("_vitest");
}

/**
 * Liest nur den Datenbanknamen (Pfadanteil) aus der URL - niemals Benutzername/Passwort,
 * auch nicht in einer Fehlermeldung (`DATABASE_URL` enthält das Passwort der Rolle
 * `simeas_ci`, siehe CLAUDE.md Regel 4).
 */
function extractDatabaseName(databaseUrl: string): string {
  try {
    return new URL(databaseUrl).pathname.replace(/^\//, "");
  } catch {
    throw new Error(
      "Testlauf abgebrochen: DATABASE_URL ist keine gültige Postgres-Verbindungs-URL " +
        "(erwartetes Format: postgres://user:pass@host:port/datenbank). Prüfe apps/api/test.env.",
    );
  }
}

export function assertAllowedTestDatabase(databaseUrl: string | undefined): void {
  if (!databaseUrl) {
    // Kein DATABASE_URL gesetzt: normaler `pnpm test`-Lauf ohne DB, einzelne Testdateien
    // überspringen ihre DB-Tests bereits selbst (siehe z. B. admin-auth.test.ts). Nichts zu prüfen.
    return;
  }
  const dbName = extractDatabaseName(databaseUrl);
  if (isAllowedTestDatabaseName(dbName)) {
    return;
  }
  throw new Error(
    `Testlauf abgebrochen: DATABASE_URL zeigt auf die Datenbank "${dbName}" - das ist nicht die dedizierte Testdatenbank.\n` +
      "Die Testsuite darf NIE gegen eine Datenbank laufen, die eine laufende Umgebung bedient (z. B. \"simeas_test\", " +
      "die dem Dienst simeas-api-test gehört) - genau das hat am 22.09.2026 ein echtes Admin-Konto gelöscht (Auftrag E7-01d).\n" +
      'Erlaubt sind nur Datenbanknamen, die auf "_vitest" enden (Standard: "simeas_vitest").\n' +
      "Prüfe/korrigiere apps/api/test.env (DATABASE_URL) und lade es mit: set -a; . ./test.env; set +a",
  );
}
