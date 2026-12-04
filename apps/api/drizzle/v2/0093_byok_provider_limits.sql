ALTER TABLE "v2"."byok_providers" ADD COLUMN "limits" jsonb;--> statement-breakpoint
ALTER TABLE "v2"."byok_providers" ADD COLUMN "limits_synced_at" timestamp with time zone;