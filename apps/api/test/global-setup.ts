import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gte, inArray, like, lt, sql } from "drizzle-orm";
import { createDbClient } from "../src/db/client.js";
import { adminUsers, analysisJobs, elevenlabsCallReports, sessions, ticketRedeemFailures, tickets } from "../src/db/schema.js";
import { assertAllowedTestDatabase } from "./db-guard.js";

/**
 * Ergebnisdatei für `testConfig()` (Auftrag E8-10 §1, Befund A-01): der aktuelle
 * Monatsminuten-Bestand direkt nach der Bereinigung unten, relativ dazu setzt
 * `test/helpers.ts` `MAX_MINUTES_PER_DAY`/`MAX_MINUTES_PER_MONTH` (Basiswert + Marge, analog
 * dem bestehenden Muster `concurrentSessionLimit()` in `test/ticket-session.test.ts`). Eine
 * echte Datei statt eines `process.env`-Werts, weil `globalSetup` und die eigentlichen
 * Testdateien je nach Vitest-Poolkonfiguration in getrennten Prozessen laufen können - eine
 * Datei ist der einzige Übergabeweg, der davon unabhängig funktioniert. Gitignored
 * (`.gitignore`), nie Teil des Repository-Inhalts.
 */
const QUOTA_FILE = fileURLToPath(new URL("./.test-quota.json", import.meta.url));

const STALE_SESSION_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Vitest `globalSetup`: läuft einmal vor der gesamten Suite, bevor irgendein Test eine DB-
 * Verbindung öffnet. Auftrag E8-10 §1 (Befund A-01/K-03, `Docs/Etappen/E8-09-Audit.md` §7/§8):
 * `simeas_vitest` wird zwischen `test:db`-Läufen nie zurückgesetzt - ohne automatische
 * Bereinigung sammeln sich über Wochen genug Sitzungsminuten an, um den bewusst „praktisch
 * unbegrenzten" Testwert für die globale Monats-/Tagesminutenquote zu überschreiten (79/524
 * Testfehlschläge im Audit), und liegen gebliebene `admin-test-%`-Testkonten aus abgebrochenen
 * Läufen blockieren den nächsten Lauf (K-03). Diese Bereinigung läuft AUSSCHLIESSLICH gegen die
 * durch `assertAllowedTestDatabase` erzwungene `*_vitest`-Datenbank, nie gegen `simeas_test`.
 */
export default async function setup(): Promise<void> {
  assertAllowedTestDatabase(process.env.DATABASE_URL);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    // Normaler `pnpm test`-Lauf ohne DB - nichts zu bereinigen, `testConfig()` fällt auf den
    // bisherigen "praktisch unbegrenzten" Wert zurück (keine Quotendatei vorhanden).
    return;
  }

  const { db, close } = createDbClient(databaseUrl);
  try {
    const cutoff = new Date(Date.now() - STALE_SESSION_AGE_MS);
    const [{ count: sessionsBefore }] = await db.select({ count: sql<number>`count(*)` }).from(sessions);

    // Auftrag E8-10 §1a: `sessions`-Zeilen mit `started_at` älter als 24h, mit abhängigen
    // Zeilen, Reihenfolge nach FK. `elevenlabs_call_reports.session_id` hat als einzige
    // `sessionId`-Spalte im Schema KEIN `onDelete:"cascade"` (schema.ts) - ohne vorheriges
    // Löschen verletzt der anschließende `DELETE FROM sessions` sonst die
    // Fremdschlüsselprüfung. Alle übrigen `sessionId`-Spalten (Transkripte/Werkzeugprotokoll/
    // Analyseergebnisse/Ereignisse/Warenkorb/Aufträge/Rolleninstanzen/Termine/Service-/
    // Technik-/Hotel-Fachdaten, `demo_operations`) sind bereits `onDelete:"cascade"` und räumen
    // sich beim Löschen der Sitzungszeile selbst mit auf.
    const staleSessionIds = (await db.select({ id: sessions.id }).from(sessions).where(lt(sessions.startedAt, cutoff))).map((row) => row.id);
    if (staleSessionIds.length > 0) {
      await db.delete(elevenlabsCallReports).where(inArray(elevenlabsCallReports.sessionId, staleSessionIds));
    }
    const deletedSessions = staleSessionIds.length > 0 ? await db.delete(sessions).where(inArray(sessions.id, staleSessionIds)).returning({ id: sessions.id }) : [];

    // Auftrag E8-10 §1b (Befund K-03): liegen gebliebene Testkonten aus abgebrochenen Läufen
    // (beide Testmuster `admin-test-%`/`admin-test-agent-%`, siehe `test/helpers.ts`) blockieren
    // sonst den nächsten Lauf (`persistAdminAccount` erzwingt genau ein Konto je Rolle). Alle
    // Verweise auf `admin_users.id` sind `onDelete:"cascade"` oder `"set null"` (schema.ts) -
    // keine manuelle Reihenfolge nötig. Andreas' echtes Konto trägt nie dieses Präfix.
    const deletedAdmins = await db.delete(adminUsers).where(like(adminUsers.username, "admin-test-%")).returning({ id: adminUsers.id });

    // Auftrag E8-10 §1c, bekanntes Muster aus `Docs/Etappen/E7-05-Pruefbericht.md` §3.1/§8
    // Befund 1: `analysis_jobs.session_ids` ist ein `uuid[]`, kein Fremdschlüssel - Aufträge
    // überleben die Sitzungslöschung oben unverändert und sammeln sich sonst über Testläufe
    // hinweg an (bereits einmal von Hand bereinigt, siehe E7-05). `session_analysis_results`
    // referenziert `analysis_job_id` mit `onDelete:"set null"` (schema.ts) - keine verwaisten
    // Fremdschlüssel.
    const deletedJobs = await db.delete(analysisJobs).where(lt(analysisJobs.createdAt, cutoff)).returning({ id: analysisJobs.id });

    // Auftrag E8-12b (Nachtrag zu E8-10 §1/E8-10d §1), erweitert in E9-04b um `kind:"application"`:
    // `redeemTicket`/`findRedeemCandidates` (`lib/tickets.ts`) behandelt beim Code-only-Weg (kein
    // `email`) ALLE noch lebenden `kind:"test"`/`kind:"application"`-Tickets GEMEINSAM als
    // Kandidaten - ein falscher Code erhöht `attempts_failed` auf jedem von ihnen, ein bereits
    // gesperrtes zählt sofort als "429" für jeden weiteren Versuch. Ohne Bereinigung sammeln sich
    // über Testläufe hinweg genug solcher Tickets an, bis eines gesperrt ist und jeder weitere
    // Code-only-Testlauf fälschlich 429 statt 401 sieht - E9-04 hat mit `issueApplicationTicket`
    // einen zweiten, gleichermaßen betroffenen `kind` eingeführt, ohne diese Bereinigung
    // mitzuziehen (genau das hat am 02.10.2026 `test/ticket-redeem.test.ts` zum Scheitern
    // gebracht, siehe Bericht E9-04b). Beide Arten sind in `simeas_vitest` ausschließlich
    // Testfixtures (Andreas' echtes Testticket/echte Bewerbercodes liegen in `simeas_test`, einer
    // anderen Datenbank) - unbedingt löschbar wie die admin-test-Konten oben. `sessions.ticket_id`
    // referenziert `tickets.id` ohne `onDelete` (schema.ts) - referenzierende Sitzungen (samt
    // `elevenlabs_call_reports`, wie beim 24h-Fristenlauf oben) zuerst räumen.
    const codeOnlyTicketKinds = ["test", "application"] as const;
    const codeOnlyTicketIds = (await db.select({ id: tickets.id }).from(tickets).where(inArray(tickets.kind, codeOnlyTicketKinds))).map((row) => row.id);
    if (codeOnlyTicketIds.length > 0) {
      const sessionsForCodeOnlyTickets = (await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.ticketId, codeOnlyTicketIds))).map((row) => row.id);
      if (sessionsForCodeOnlyTickets.length > 0) {
        await db.delete(elevenlabsCallReports).where(inArray(elevenlabsCallReports.sessionId, sessionsForCodeOnlyTickets));
        await db.delete(sessions).where(inArray(sessions.id, sessionsForCodeOnlyTickets));
      }
    }
    const deletedTestTickets = await db.delete(tickets).where(inArray(tickets.kind, codeOnlyTicketKinds)).returning({ id: tickets.id, kind: tickets.kind });

    // Auftrag E9-04c §A6: `ticket_redeem_failures` (Drosselung des Code-only-Wegs je IP-Hash,
    // siehe `lib/tickets.ts`) ist reine, kurzlebige Betriebstelemetrie ohne Fremdschlüssel -
    // zwischen Testläufen vollständig löschbar, analog den admin-test-Konten/Test-/
    // Bewerbercode-Tickets oben. Ohne diese Bereinigung könnte ein Testlauf mit niedrigem
    // `CODE_ONLY_FAILS_GLOBAL_PER_HOUR`-Grenzwert Zeilen eines vorherigen Laufs mitzählen.
    const deletedRedeemFailures = await db.delete(ticketRedeemFailures).returning({ id: ticketRedeemFailures.id });

    const [{ count: sessionsAfter }] = await db.select({ count: sql<number>`count(*)` }).from(sessions);
    console.log(
      `[global-setup] simeas_vitest bereinigt: ${deletedSessions.length} Sitzung(en) älter als 24h gelöscht (${sessionsBefore} -> ${sessionsAfter}), ` +
        `${deletedAdmins.length} Testkonto/-konten (admin-test-%), ${deletedJobs.length} Analyseauftrag/-aufträge älter als 24h, ` +
        `${deletedTestTickets.length} Test-/Bewerbercode-Ticket(s) (kind:"test"/"application"), ` +
        `${deletedRedeemFailures.length} Code-only-Drosselungszeile(n) (ticket_redeem_failures).`,
    );

    // Auftrag E8-10 §1 (Befund A-01): MAX_MINUTES_PER_DAY/MONTH in `testConfig()` relativ zum
    // JETZT (nach der Bereinigung oben) tatsächlichen Bestand setzen statt eines erneut
    // unterlaufbaren absoluten Werts - analog dem bestehenden Muster `concurrentSessionLimit()`
    // (`test/ticket-session.test.ts`): Basiswert + großzügige Marge. Dieselbe Summenformel wie
    // `getMinuteQuotaStatus` (`lib/tickets.ts`), hier bewusst für den ganzen Monat (die größere
    // der beiden Grenzen) berechnet und für Tag UND Monat als Marge verwendet.
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [{ minutes: monthMinutesRaw }] = await db
      .select({ minutes: sql<number>`coalesce(sum(extract(epoch from (coalesce(${sessions.endedAt}, now()) - ${sessions.startedAt}))), 0) / 60` })
      .from(sessions)
      .where(gte(sessions.startedAt, monthStart));
    const MARGIN_MINUTES = 5_000;
    const maxMinutesPerMonth = Math.ceil(Number(monthMinutesRaw)) + MARGIN_MINUTES;
    writeFileSync(QUOTA_FILE, JSON.stringify({ maxMinutesPerMonth, maxMinutesPerDay: maxMinutesPerMonth }), "utf8");
  } finally {
    await close();
  }
}
