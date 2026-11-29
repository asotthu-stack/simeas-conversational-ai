CREATE TABLE "ticket_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"type" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_normalized" text NOT NULL,
	"email_display" text NOT NULL,
	"code_hash" text NOT NULL,
	"ticket_token_hash" text,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"budget_seconds" integer NOT NULL,
	"consumed_seconds" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'issued' NOT NULL,
	"request_ip_hash" text,
	"mail_state" text DEFAULT 'queued' NOT NULL,
	"mail_error" text,
	"resend_count" integer DEFAULT 0 NOT NULL,
	"attempts_failed" integer DEFAULT 0 NOT NULL,
	"blocked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "ticket_id" uuid;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tickets_email_normalized_idx" ON "tickets" USING btree ("email_normalized");--> statement-breakpoint
CREATE INDEX "tickets_ip_hash_created_idx" ON "tickets" USING btree ("request_ip_hash","created_at");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_active_ticket_idx" ON "sessions" USING btree ("ticket_id") WHERE "sessions"."state" in ('preparing','connecting','active') and "sessions"."ticket_id" is not null;