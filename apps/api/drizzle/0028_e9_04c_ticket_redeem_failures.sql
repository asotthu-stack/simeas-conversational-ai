CREATE TABLE "ticket_redeem_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ticket_redeem_failures_ip_hash_created_idx" ON "ticket_redeem_failures" USING btree ("ip_hash","created_at");