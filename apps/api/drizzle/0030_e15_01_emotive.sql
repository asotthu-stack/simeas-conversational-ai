CREATE TABLE "demo_emotive_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"appointment_id" text NOT NULL,
	"label" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_minutes" integer NOT NULL,
	"state" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"offer_id" text,
	"slot_id" text,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_emotive_appointments_state_check" CHECK ("demo_emotive_appointments"."state" in ('cancelled', 'booked'))
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"case_no" text NOT NULL,
	"kind" text NOT NULL,
	"summary" varchar(200) NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"idempotency_key" text,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_emotive_cases_kind_check" CHECK ("demo_emotive_cases"."kind" in ('waitlist', 'callback', 'other'))
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"taken_seriously" text NOT NULL,
	"pace" text NOT NULL,
	"next_step_clear" text NOT NULL,
	"comment" varchar(300),
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_handoffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"state" text DEFAULT 'noted' NOT NULL,
	"note" varchar(200),
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"offer_id" text NOT NULL,
	"slot_ids" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"committed" boolean DEFAULT false NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_patients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"demo_id" text NOT NULL,
	"display_name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"role_play_hint" text,
	"hint_visible_to_agent" boolean DEFAULT true NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_emotive_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"slot_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"duration_minutes" integer NOT NULL,
	"label" text NOT NULL,
	"taken" boolean DEFAULT false NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo_emotive_appointments" ADD CONSTRAINT "demo_emotive_appointments_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_cases" ADD CONSTRAINT "demo_emotive_cases_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_feedback" ADD CONSTRAINT "demo_emotive_feedback_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_handoffs" ADD CONSTRAINT "demo_emotive_handoffs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_offers" ADD CONSTRAINT "demo_emotive_offers_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_patients" ADD CONSTRAINT "demo_emotive_patients_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_emotive_slots" ADD CONSTRAINT "demo_emotive_slots_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_appointments_session_appt_unique" ON "demo_emotive_appointments" USING btree ("session_id","appointment_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_appointments_session_idx" ON "demo_emotive_appointments" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_appointments_delete_after_idx" ON "demo_emotive_appointments" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_cases_session_case_unique" ON "demo_emotive_cases" USING btree ("session_id","case_no");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_cases_session_kind_unique" ON "demo_emotive_cases" USING btree ("session_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_cases_session_key_unique" ON "demo_emotive_cases" USING btree ("session_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "demo_emotive_cases_session_idx" ON "demo_emotive_cases" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_cases_delete_after_idx" ON "demo_emotive_cases" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_feedback_session_unique" ON "demo_emotive_feedback" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_feedback_delete_after_idx" ON "demo_emotive_feedback" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_handoffs_session_unique" ON "demo_emotive_handoffs" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_handoffs_delete_after_idx" ON "demo_emotive_handoffs" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_offers_session_offer_unique" ON "demo_emotive_offers" USING btree ("session_id","offer_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_offers_session_idx" ON "demo_emotive_offers" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_offers_delete_after_idx" ON "demo_emotive_offers" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_patients_session_unique" ON "demo_emotive_patients" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_patients_delete_after_idx" ON "demo_emotive_patients" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_emotive_slots_session_slot_unique" ON "demo_emotive_slots" USING btree ("session_id","slot_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_slots_session_idx" ON "demo_emotive_slots" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_emotive_slots_delete_after_idx" ON "demo_emotive_slots" USING btree ("delete_after");