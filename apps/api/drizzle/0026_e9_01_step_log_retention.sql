ALTER TABLE "session_events" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD COLUMN "delete_after" timestamp with time zone;--> statement-breakpoint
UPDATE "session_events" SET "delete_after" = "received_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
UPDATE "tool_calls" SET "delete_after" = "created_at" + interval '30 days' WHERE "delete_after" IS NULL;--> statement-breakpoint
ALTER TABLE "session_events" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tool_calls" ALTER COLUMN "delete_after" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "session_events_delete_after_idx" ON "session_events" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "tool_calls_delete_after_idx" ON "tool_calls" USING btree ("delete_after");
