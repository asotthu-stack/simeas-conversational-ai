CREATE TABLE "demo_products" (
	"sku" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"price_cents" integer NOT NULL,
	"physical" integer NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"compatible_with" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_stock" (
	"session_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"physical" integer NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "demo_stock_session_id_sku_pk" PRIMARY KEY("session_id","sku")
);
--> statement-breakpoint
CREATE TABLE "session_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"execution_id" text NOT NULL,
	"workflow_version" text NOT NULL,
	"step_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"sequence" integer NOT NULL,
	"timestamp" text NOT NULL,
	"status" text NOT NULL,
	"display" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"env" text NOT NULL,
	"scenario" text NOT NULL,
	"mode" text DEFAULT 'live' NOT NULL,
	"state" text NOT NULL,
	"session_token_hash" text NOT NULL,
	"test_code_hash" text,
	"client_ip" text,
	"elevenlabs_conversation_id" text,
	"budget_seconds" integer NOT NULL,
	"reserved_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"request_json" jsonb NOT NULL,
	"response_json" jsonb,
	"status" text NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo_stock" ADD CONSTRAINT "demo_stock_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_stock" ADD CONSTRAINT "demo_stock_sku_demo_products_sku_fk" FOREIGN KEY ("sku") REFERENCES "public"."demo_products"("sku") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "session_events_session_event_idx" ON "session_events" USING btree ("session_id","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_active_test_code_idx" ON "sessions" USING btree ("test_code_hash") WHERE "sessions"."state" in ('preparing','connecting','active');--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_active_client_ip_idx" ON "sessions" USING btree ("client_ip") WHERE "sessions"."state" in ('preparing','connecting','active');