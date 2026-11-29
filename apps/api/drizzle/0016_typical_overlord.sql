CREATE TABLE "demo_service_cases" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"order_ref" text,
	"description" text NOT NULL,
	"eligible" boolean NOT NULL,
	"reason" text NOT NULL,
	"allowed_service_kind" text,
	"status" text DEFAULT 'open' NOT NULL,
	"appointment_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_service_orders" (
	"session_id" uuid NOT NULL,
	"order_ref" text NOT NULL,
	"service_kind" text NOT NULL,
	"object_label" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"appointment_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_service_orders_session_id_order_ref_pk" PRIMARY KEY("session_id","order_ref")
);
--> statement-breakpoint
ALTER TABLE "demo_service_cases" ADD CONSTRAINT "demo_service_cases_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_service_cases" ADD CONSTRAINT "demo_service_cases_appointment_id_demo_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."demo_appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_service_orders" ADD CONSTRAINT "demo_service_orders_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_service_orders" ADD CONSTRAINT "demo_service_orders_appointment_id_demo_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."demo_appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_service_cases_session_idx" ON "demo_service_cases" USING btree ("session_id");