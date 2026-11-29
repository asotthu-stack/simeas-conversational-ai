-- Auftrag E7-06 §2 (E7-05-Pruefbericht.md §3.7): eigene Löschfrist für elevenlabs_call_reports.
-- Von drizzle-kit generate zunächst als reines "ADD COLUMN ... NOT NULL" erzeugt - hier von Hand
-- um einen Backfill für bereits bestehende Zeilen ergänzt (dasselbe Muster wie die manuellen
-- GRANT-Anweisungen in 0002_grant_n8n_readonly.sql: Ergänzung außerhalb dessen, was drizzle-kit
-- selbst generiert). Backfill nutzt die feste Obergrenze 30 Tage (config.ts RETENTION_DAYS.max)
-- statt der zur Laufzeit konfigurierten RETENTION_DAYS (der Migration steht kein App-Config zur
-- Verfügung) - das ist die längstmögliche, nie zu kurz greifende Frist für Altzeilen, nie länger
-- als jede zulässige Konfiguration.
ALTER TABLE "elevenlabs_call_reports" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "elevenlabs_call_reports" SET "delete_after" = "received_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "elevenlabs_call_reports" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "elevenlabs_call_reports_delete_after_idx" ON "elevenlabs_call_reports" USING btree ("delete_after");
