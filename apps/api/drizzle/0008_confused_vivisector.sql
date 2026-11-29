CREATE TABLE "elevenlabs_call_reports" (
	"conversation_id" text PRIMARY KEY NOT NULL,
	"session_id" uuid,
	"agent_id" text NOT NULL,
	"call_duration_secs" integer NOT NULL,
	"cost_credits" integer,
	"status" text NOT NULL,
	"termination_reason" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload_hash" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "elevenlabs_duration_secs" integer;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "elevenlabs_cost_credits" integer;--> statement-breakpoint
ALTER TABLE "elevenlabs_call_reports" ADD CONSTRAINT "elevenlabs_call_reports_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE no action ON UPDATE no action;