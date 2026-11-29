CREATE TABLE "demo_shop_complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"complaint_ref" text NOT NULL,
	"order_ref" text,
	"sku" text,
	"category" text NOT NULL,
	"customer_wish" text NOT NULL,
	"description" text NOT NULL,
	"customer_mood" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"callback_due_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_shop_complaints_complaint_ref_unique" UNIQUE("complaint_ref")
);
--> statement-breakpoint
CREATE TABLE "demo_shop_restock_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"notification_ref" text NOT NULL,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"channel" text NOT NULL,
	"expected_at" text,
	"idempotency_key" text NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_shop_restock_notifications_notification_ref_unique" UNIQUE("notification_ref")
);
--> statement-breakpoint
-- Auftrag E8-12 §8 (Restpunkt E8-10 §3, Docs/Etappen/E8-10-Befundbehebung.md): vier
-- sitzungsbezogene Shop-Tabellen (`session_id`-FK auf `sessions`) liefen bisher ohne eigene
-- Löschfrist. Von drizzle-kit generate zunächst als reines "ADD COLUMN ... NOT NULL" erzeugt -
-- hier von Hand um einen Backfill für bereits bestehende Zeilen ergänzt, exakt dasselbe Muster
-- wie 0019_e8_10_service_tech_retention.sql: feste Obergrenze aus `config.ts` RETENTION_DAYS.max
-- (30 Tage) ab dem jeweils besten verfügbaren Zeitbezug der Zeile, weil der Migration kein
-- Session-Kontext (`reserved_until`) zur Laufzeit zur Verfügung steht. Neue Zeilen ab diesem
-- Auftrag erhalten die kürzere, sitzungsbezogene 24h-Frist (`lib/shop.ts` `computeShopDeleteAfter`).
ALTER TABLE "demo_carts" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_carts" SET "delete_after" = "updated_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_carts" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_hotel_guest_requests" ADD COLUMN "priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_operations" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_operations" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_operations" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_orders" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_orders" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_orders" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_service_cases" ADD COLUMN "priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_stock" ADD COLUMN "restock_expected_at" text;--> statement-breakpoint
ALTER TABLE "demo_stock" ADD COLUMN "restock_qty" integer;--> statement-breakpoint
-- demo_stock hat keine eigene Zeitspalte (weder created_at noch updated_at) - anders als bei
-- demo_carts/demo_operations/demo_orders gibt es hier keinen besseren Zeitbezug für Altzeilen als
-- den Migrationszeitpunkt selbst; dieselbe 30-Tage-Obergrenze wie oben.
ALTER TABLE "demo_stock" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "demo_stock" SET "delete_after" = now() + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "demo_stock" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint

ALTER TABLE "demo_shop_complaints" ADD CONSTRAINT "demo_shop_complaints_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_shop_restock_notifications" ADD CONSTRAINT "demo_shop_restock_notifications_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_shop_restock_notifications" ADD CONSTRAINT "demo_shop_restock_notifications_sku_demo_products_sku_fk" FOREIGN KEY ("sku") REFERENCES "public"."demo_products"("sku") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_shop_complaints_session_idx" ON "demo_shop_complaints" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_shop_complaints_delete_after_idx" ON "demo_shop_complaints" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_shop_restock_notifications_session_idx" ON "demo_shop_restock_notifications" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_shop_restock_notifications_delete_after_idx" ON "demo_shop_restock_notifications" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_carts_delete_after_idx" ON "demo_carts" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_operations_delete_after_idx" ON "demo_operations" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_orders_delete_after_idx" ON "demo_orders" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_stock_delete_after_idx" ON "demo_stock" USING btree ("delete_after");
