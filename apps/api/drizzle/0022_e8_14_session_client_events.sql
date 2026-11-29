CREATE TABLE "session_client_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"type" text NOT NULL,
	"client_timestamp" timestamp with time zone NOT NULL,
	"ms_since_token_received" integer NOT NULL,
	"detail" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delete_after" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session_client_events" ADD CONSTRAINT "session_client_events_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_client_events_session_idx" ON "session_client_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "session_client_events_delete_after_idx" ON "session_client_events" USING btree ("delete_after");