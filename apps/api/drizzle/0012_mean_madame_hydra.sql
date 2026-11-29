CREATE TABLE "analysis_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_ids" uuid[] NOT NULL,
	"kind" text NOT NULL,
	"dimensions" text[] NOT NULL,
	"prompt_hint" text,
	"requested_by_admin_user_id" uuid,
	"requested_by_role" text,
	"state" text DEFAULT 'queued' NOT NULL,
	"claimed_at" timestamp with time zone,
	"claimed_by" uuid,
	"finished_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "config_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"version_label" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL,
	"note" text,
	"captured_by_admin_user_id" uuid,
	"captured_by_role" text
);
--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "analysis_job_id" uuid;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "dimension" text;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "severity" text;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "suggestion" text;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "sources" jsonb;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "status" text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "status_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD COLUMN "status_updated_by" uuid;--> statement-breakpoint
ALTER TABLE "session_transcripts" ADD COLUMN "search_text" text;--> statement-breakpoint
ALTER TABLE "analysis_jobs" ADD CONSTRAINT "analysis_jobs_requested_by_admin_user_id_admin_users_id_fk" FOREIGN KEY ("requested_by_admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_jobs" ADD CONSTRAINT "analysis_jobs_claimed_by_admin_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_versions" ADD CONSTRAINT "config_versions_captured_by_admin_user_id_admin_users_id_fk" FOREIGN KEY ("captured_by_admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analysis_jobs_state_created_idx" ON "analysis_jobs" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "config_versions_kind_external_idx" ON "config_versions" USING btree ("kind","external_id","captured_at");--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD CONSTRAINT "session_analysis_results_analysis_job_id_analysis_jobs_id_fk" FOREIGN KEY ("analysis_job_id") REFERENCES "public"."analysis_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_analysis_results" ADD CONSTRAINT "session_analysis_results_status_updated_by_admin_users_id_fk" FOREIGN KEY ("status_updated_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_analysis_results_job_idx" ON "session_analysis_results" USING btree ("analysis_job_id");--> statement-breakpoint
CREATE INDEX "session_analysis_results_dimension_idx" ON "session_analysis_results" USING btree ("dimension");--> statement-breakpoint
-- Auftrag E7-04 §2: Postgres-Volltextsuche über `session_transcripts.search_text`
-- (`GET /api/admin/transcripts/search`) - ein Ausdrucksindex statt einer generierten Spalte,
-- damit drizzle-kit ihn nicht als vom Schema abweichend erkennt (schema.ts kennt nur die
-- Spalte selbst, nicht diesen Index - dasselbe Muster wie die manuellen GRANT-Anweisungen in
-- 0002_grant_n8n_readonly.sql, außerhalb der von drizzle-kit verwalteten Objekte).
CREATE INDEX "session_transcripts_search_idx" ON "session_transcripts" USING gin (to_tsvector('german', coalesce("search_text", '')));