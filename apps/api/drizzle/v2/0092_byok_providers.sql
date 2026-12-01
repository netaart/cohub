CREATE TABLE "v2"."byok_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"name" varchar(32) NOT NULL,
	"kind" varchar(32) NOT NULL,
	"account" text,
	"plan" varchar(32),
	"secret" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"error" text,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_chk_byok_providers_status" CHECK ("v2"."byok_providers"."status" in ('active', 'needs_reauth'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_byok_providers_user_name" ON "v2"."byok_providers" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "v2_idx_byok_providers_active_expires" ON "v2"."byok_providers" USING btree ("expires_at") WHERE "v2"."byok_providers"."status" = 'active';