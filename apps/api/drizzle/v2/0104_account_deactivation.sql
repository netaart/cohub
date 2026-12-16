ALTER TABLE "v2"."user_profiles" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "v2"."user_profiles" ADD COLUMN "deactivation" jsonb;