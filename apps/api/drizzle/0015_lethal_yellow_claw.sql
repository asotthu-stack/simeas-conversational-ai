CREATE TABLE "demo_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"scenario" text NOT NULL,
	"resource_key" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"case_ref" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_calendar_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scenario" text NOT NULL,
	"resource_key" text NOT NULL,
	"day_offset" integer NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "demo_calendar_resources" (
	"scenario" text NOT NULL,
	"resource_key" text NOT NULL,
	"display_name" text NOT NULL,
	"business_hours" jsonb NOT NULL,
	"slot_minutes" integer NOT NULL,
	CONSTRAINT "demo_calendar_resources_scenario_resource_key_pk" PRIMARY KEY("scenario","resource_key")
);
--> statement-breakpoint
CREATE TABLE "demo_role_instances" (
	"session_id" uuid NOT NULL,
	"role_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	CONSTRAINT "demo_role_instances_session_id_role_id_pk" PRIMARY KEY("session_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "demo_roles" (
	"id" text PRIMARY KEY NOT NULL,
	"scenario" text NOT NULL,
	"display_name" text NOT NULL,
	"summary" text NOT NULL,
	"contact" text NOT NULL,
	"seed" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "selected_role_id" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "role_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "t0_date" text;--> statement-breakpoint
ALTER TABLE "demo_appointments" ADD CONSTRAINT "demo_appointments_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_role_instances" ADD CONSTRAINT "demo_role_instances_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_role_instances" ADD CONSTRAINT "demo_role_instances_role_id_demo_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."demo_roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_appointments_session_idx" ON "demo_appointments" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_appointments_resource_range_idx" ON "demo_appointments" USING btree ("scenario","resource_key","session_id","starts_at");--> statement-breakpoint
CREATE INDEX "demo_role_instances_delete_after_idx" ON "demo_role_instances" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_roles_scenario_idx" ON "demo_roles" USING btree ("scenario");