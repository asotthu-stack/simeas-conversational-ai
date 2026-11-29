CREATE TABLE "demo_cart_items" (
	"session_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	CONSTRAINT "demo_cart_items_session_id_sku_pk" PRIMARY KEY("session_id","sku")
);
--> statement-breakpoint
CREATE TABLE "demo_carts" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"customer_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_customer_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_ref" text NOT NULL,
	"customer_id" text NOT NULL,
	"order_date" text NOT NULL,
	"items" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_customers" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"segment" text NOT NULL,
	"note" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_operations" (
	"operation_id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"result_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"customer_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"total_cents" integer NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "demo_payment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"order_id" text NOT NULL,
	"order_version" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "selected_customer_id" text;--> statement-breakpoint
ALTER TABLE "demo_cart_items" ADD CONSTRAINT "demo_cart_items_session_id_demo_carts_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."demo_carts"("session_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_cart_items" ADD CONSTRAINT "demo_cart_items_sku_demo_products_sku_fk" FOREIGN KEY ("sku") REFERENCES "public"."demo_products"("sku") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_carts" ADD CONSTRAINT "demo_carts_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_carts" ADD CONSTRAINT "demo_carts_customer_id_demo_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."demo_customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_customer_orders" ADD CONSTRAINT "demo_customer_orders_customer_id_demo_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."demo_customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_operations" ADD CONSTRAINT "demo_operations_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_orders" ADD CONSTRAINT "demo_orders_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_orders" ADD CONSTRAINT "demo_orders_customer_id_demo_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."demo_customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_payment_events" ADD CONSTRAINT "demo_payment_events_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_payment_events" ADD CONSTRAINT "demo_payment_events_order_id_demo_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."demo_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_reservations" ADD CONSTRAINT "demo_reservations_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_reservations" ADD CONSTRAINT "demo_reservations_sku_demo_products_sku_fk" FOREIGN KEY ("sku") REFERENCES "public"."demo_products"("sku") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "demo_payment_events_order_version_idx" ON "demo_payment_events" USING btree ("order_id","order_version");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_reservations_session_sku_idx" ON "demo_reservations" USING btree ("session_id","sku");