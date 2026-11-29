CREATE TABLE "demo_tech_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_tech_devices" (
	"session_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'online' NOT NULL,
	"signal_level" integer,
	"location" text,
	"known_issue" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_tech_devices_session_id_device_id_pk" PRIMARY KEY("session_id","device_id")
);
--> statement-breakpoint
CREATE TABLE "demo_tech_diagnostics" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"test_type" text NOT NULL,
	"code" text,
	"values" jsonb NOT NULL,
	"simulated" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_tech_tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"diagnostic_ids" jsonb NOT NULL,
	"steps_taken" jsonb NOT NULL,
	"contact_preference" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"appointment_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo_tech_actions" ADD CONSTRAINT "demo_tech_actions_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_tech_devices" ADD CONSTRAINT "demo_tech_devices_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_tech_diagnostics" ADD CONSTRAINT "demo_tech_diagnostics_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_tech_tickets" ADD CONSTRAINT "demo_tech_tickets_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_tech_tickets" ADD CONSTRAINT "demo_tech_tickets_appointment_id_demo_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."demo_appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_tech_actions_session_device_idx" ON "demo_tech_actions" USING btree ("session_id","device_id");--> statement-breakpoint
CREATE INDEX "demo_tech_diagnostics_session_idx" ON "demo_tech_diagnostics" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_tech_tickets_session_idx" ON "demo_tech_tickets" USING btree ("session_id");