CREATE TABLE "session_reconnect_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"previous_conversation_id" text NOT NULL,
	"new_conversation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delete_after" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "reconnect_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "session_reconnect_history" ADD CONSTRAINT "session_reconnect_history_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_reconnect_history_session_idx" ON "session_reconnect_history" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "session_reconnect_history_previous_conversation_idx" ON "session_reconnect_history" USING btree ("previous_conversation_id");--> statement-breakpoint
CREATE INDEX "session_reconnect_history_delete_after_idx" ON "session_reconnect_history" USING btree ("delete_after");