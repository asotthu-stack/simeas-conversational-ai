CREATE TABLE "demo_hotel_bookings" (
	"session_id" uuid NOT NULL,
	"id" text NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"room_id" text NOT NULL,
	"category" text NOT NULL,
	"arrival_day_offset" integer NOT NULL,
	"departure_day_offset" integer NOT NULL,
	"adults" integer NOT NULL,
	"children_ages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"breakfast" boolean DEFAULT false NOT NULL,
	"parking" boolean DEFAULT false NOT NULL,
	"positions" jsonb NOT NULL,
	"total_eur" integer NOT NULL,
	"arrival_note" text,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_hotel_bookings_session_id_id_pk" PRIMARY KEY("session_id","id")
);
--> statement-breakpoint
CREATE TABLE "demo_hotel_guest_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"booking_id" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"description" text NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_hotel_parking_blocks" (
	"day_offset" integer PRIMARY KEY NOT NULL,
	"occupied_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_hotel_quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"role_id" text,
	"category" text NOT NULL,
	"arrival_day_offset" integer NOT NULL,
	"departure_day_offset" integer NOT NULL,
	"adults" integer NOT NULL,
	"children_ages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"breakfast" boolean DEFAULT false NOT NULL,
	"parking" boolean DEFAULT false NOT NULL,
	"accessible" boolean DEFAULT false NOT NULL,
	"booking_id" text,
	"expected_version" integer,
	"positions" jsonb NOT NULL,
	"total_eur" integer NOT NULL,
	"previous_total_eur" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_booking_id" text,
	"consumed_at" timestamp with time zone,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_hotel_room_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" text NOT NULL,
	"day_offset" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_hotel_rooms" (
	"room_id" text PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"accessible" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "demo_hotel_bookings" ADD CONSTRAINT "demo_hotel_bookings_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_hotel_guest_requests" ADD CONSTRAINT "demo_hotel_guest_requests_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_hotel_quotes" ADD CONSTRAINT "demo_hotel_quotes_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_hotel_bookings_session_room_idx" ON "demo_hotel_bookings" USING btree ("session_id","room_id");--> statement-breakpoint
CREATE INDEX "demo_hotel_bookings_delete_after_idx" ON "demo_hotel_bookings" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_hotel_guest_requests_session_idx" ON "demo_hotel_guest_requests" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_hotel_guest_requests_delete_after_idx" ON "demo_hotel_guest_requests" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "demo_hotel_quotes_session_idx" ON "demo_hotel_quotes" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "demo_hotel_quotes_delete_after_idx" ON "demo_hotel_quotes" USING btree ("delete_after");--> statement-breakpoint
CREATE UNIQUE INDEX "demo_hotel_room_blocks_room_day_idx" ON "demo_hotel_room_blocks" USING btree ("room_id","day_offset");--> statement-breakpoint
CREATE INDEX "demo_hotel_rooms_category_idx" ON "demo_hotel_rooms" USING btree ("category");