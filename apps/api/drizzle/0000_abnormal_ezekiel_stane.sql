CREATE TABLE "app_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value", "updated_at") VALUES ('schema_version', '1', now());
