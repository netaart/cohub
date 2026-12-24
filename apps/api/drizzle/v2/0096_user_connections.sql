CREATE TABLE "v2"."user_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"connector" varchar(32) NOT NULL,
	"account_id" varchar(255) NOT NULL,
	"label" text NOT NULL,
	"avatar_url" text,
	"scopes" jsonb NOT NULL,
	"secret" text NOT NULL,
	"expires_at" timestamp with time zone,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"error" text,
	"refresh_claim" varchar(64),
	"refresh_claimed_at" timestamp with time zone,
	"exclusive_key" varchar(300),
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_chk_user_connections_status" CHECK ("v2"."user_connections"."status" in ('active', 'needs_reauth'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_user_connections_user_account" ON "v2"."user_connections" USING btree ("user_id","connector","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_user_connections_exclusive_key" ON "v2"."user_connections" USING btree ("exclusive_key");