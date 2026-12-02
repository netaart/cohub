-- Usage jobs on a worker mismatched with this migration fail unclaimed; re-drive them with scripts/requeue-unaggregated-usage.ts.
LOCK TABLE "v2"."token_usage_stats_hourly" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "v2"."token_usage_stats_hourly" DROP CONSTRAINT "v2_uq_token_usage_stats_hourly_dims";--> statement-breakpoint
ALTER TABLE "v2"."token_usage_stats_hourly" ADD COLUMN "byok_provider_id" uuid;--> statement-breakpoint
CREATE INDEX "v2_idx_token_usage_stats_hourly_byok_bucket" ON "v2"."token_usage_stats_hourly" USING btree ("byok_provider_id","bucket_start_at") WHERE "v2"."token_usage_stats_hourly"."byok_provider_id" is not null;--> statement-breakpoint
ALTER TABLE "v2"."token_usage_stats_hourly" ADD CONSTRAINT "v2_uq_token_usage_stats_hourly_dims" UNIQUE NULLS NOT DISTINCT("bucket_start_at","user_id","space_id","session_id","harness","credential","provider","host","model","byok_provider_id");