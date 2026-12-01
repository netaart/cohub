CREATE TABLE "v2"."byok_provider_grants" (
	"provider_id" uuid NOT NULL,
	"grantee_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_pk_byok_provider_grants" PRIMARY KEY("provider_id","grantee_id")
);
--> statement-breakpoint
CREATE TABLE "v2"."byok_provider_usage_daily" (
	"provider_id" uuid NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"day" date NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"total_tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "v2_pk_byok_provider_usage_daily" PRIMARY KEY("provider_id","day","user_id")
);
--> statement-breakpoint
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
	"cooldown_until" timestamp with time zone,
	"refresh_claim" varchar(64),
	"refresh_claimed_at" timestamp with time zone,
	"models" jsonb,
	"models_synced_at" timestamp with time zone,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_chk_byok_providers_status" CHECK ("v2"."byok_providers"."status" in ('active', 'needs_reauth'))
);
--> statement-breakpoint
CREATE INDEX "v2_idx_byok_provider_grants_grantee" ON "v2"."byok_provider_grants" USING btree ("grantee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_byok_providers_user_name" ON "v2"."byok_providers" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "v2_idx_byok_providers_active_expires" ON "v2"."byok_providers" USING btree ("expires_at") WHERE "v2"."byok_providers"."status" = 'active';