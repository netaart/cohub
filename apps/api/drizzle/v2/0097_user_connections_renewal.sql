ALTER TABLE "v2"."user_connections" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "v2"."user_connections" ADD COLUMN "refresh_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "v2"."user_connections" ADD COLUMN "renew_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "v2_idx_user_connections_renew_at" ON "v2"."user_connections" USING btree ("renew_at") WHERE "v2"."user_connections"."status" = 'active' and "v2"."user_connections"."renew_at" is not null;--> statement-breakpoint
UPDATE "v2"."user_connections" SET "renew_at" = "expires_at" WHERE "status" = 'active' AND "expires_at" IS NOT NULL;
