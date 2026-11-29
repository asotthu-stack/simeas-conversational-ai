ALTER TABLE "admin_users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ALTER COLUMN "totp_secret_encrypted" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_audit" ADD COLUMN "actor_role" text;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "role" text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "auth_kind" text DEFAULT 'password_totp' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "agent_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_users_single_owner_idx" ON "admin_users" USING btree ("role") WHERE "admin_users"."role" = 'owner';--> statement-breakpoint
CREATE UNIQUE INDEX "admin_users_single_agent_idx" ON "admin_users" USING btree ("role") WHERE "admin_users"."role" = 'agent';--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_role_auth_kind_chk" CHECK ((role = 'owner' AND auth_kind = 'password_totp' AND password_hash IS NOT NULL AND totp_secret_encrypted IS NOT NULL AND agent_token_hash IS NULL)
       OR (role = 'agent' AND auth_kind = 'token' AND agent_token_hash IS NOT NULL AND password_hash IS NULL AND totp_secret_encrypted IS NULL));