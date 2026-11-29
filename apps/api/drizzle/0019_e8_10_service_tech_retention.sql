-- Auftrag E8-10 §2 (Befund A-02, Docs/Etappen/E8-09-Audit.md §3.10): Löschfrist für die sieben
-- Service-/Technik-Tabellen, die bisher unbegrenzt bestehen blieben (nur Hotel/Rolleninstanzen
-- hatten schon `delete_after`). Von drizzle-kit generate zunächst als reines
-- "ADD COLUMN ... NOT NULL" erzeugt - hier von Hand um einen Backfill für bereits bestehende
-- Zeilen ergänzt, exakt dasselbe Muster wie 0013_elevenlabs_call_reports_retention.sql:
-- `created_at + 30 Tage` (die feste Obergrenze aus config.ts RETENTION_DAYS.max) statt der
-- session-bezogenen 24h-Frist, mit der neue Zeilen ab diesem Auftrag angelegt werden
-- (`lib/calendar.ts`/`lib/service.ts`/`lib/tech-simulator.ts`) - der Migration steht kein
-- Session-Kontext zur Laufzeit zur Verfügung, 30 Tage ist die längstmögliche, nie zu kurz
-- greifende Frist für Altzeilen.
ALTER TABLE "demo_appointments" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_appointments" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_appointments" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_service_orders" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_service_orders" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_service_orders" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_service_cases" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_service_cases" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_service_cases" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_tech_devices" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_tech_devices" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_tech_devices" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_tech_diagnostics" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_tech_diagnostics" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_tech_diagnostics" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_tech_actions" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_tech_actions" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_tech_actions" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_tech_tickets" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_tech_tickets" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_tech_tickets" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

CREATE INDEX "demo_appointments_delete_after_idx" ON "demo_appointments" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_service_orders_delete_after_idx" ON "demo_service_orders" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_service_cases_delete_after_idx" ON "demo_service_cases" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_tech_devices_delete_after_idx" ON "demo_tech_devices" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_tech_diagnostics_delete_after_idx" ON "demo_tech_diagnostics" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_tech_actions_delete_after_idx" ON "demo_tech_actions" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_tech_tickets_delete_after_idx" ON "demo_tech_tickets" USING btree ("delete_after");
