CREATE TABLE "v2"."model_usage_backfills" (
	"source" varchar(32) NOT NULL,
	"bucket_start_at" timestamp with time zone NOT NULL,
	"rebuilt_groups" integer NOT NULL,
	"copied_groups" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_usage_backfills_source_bucket_start_at_pk" PRIMARY KEY("source","bucket_start_at")
);
--> statement-breakpoint
CREATE TABLE "v2"."model_usage_stats_hourly" (
	"bucket_start_at" timestamp with time zone NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"space_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"operation" varchar(32) NOT NULL,
	"model_category" varchar(32) NOT NULL,
	"harness" varchar(32) NOT NULL,
	"credential" varchar(16) NOT NULL,
	"provider" varchar(100) NOT NULL,
	"host" varchar(255) NOT NULL,
	"model" varchar(255) NOT NULL,
	"attribution_kind" varchar(16) NOT NULL,
	"attribution_id" varchar(512) NOT NULL,
	"attribution_version_id" varchar(64) NOT NULL,
	"dims_key" uuid GENERATED ALWAYS AS (md5(
      "user_id" || chr(31) || "space_id"::text || chr(31) || "session_id"::text || chr(31) ||
      "operation" || chr(31) || "model_category" || chr(31) || "harness" || chr(31) ||
      "credential" || chr(31) || "provider" || chr(31) || "host" || chr(31) || "model" || chr(31) ||
      "attribution_kind" || chr(31) || "attribution_id" || chr(31) || "attribution_version_id"
    )::uuid) STORED NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"success_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_write_tokens" bigint DEFAULT 0 NOT NULL,
	"total_tokens" bigint DEFAULT 0 NOT NULL,
	"media_count" integer DEFAULT 0 NOT NULL,
	"cost_input_usd" numeric(18, 8) DEFAULT '0' NOT NULL,
	"cost_output_usd" numeric(18, 8) DEFAULT '0' NOT NULL,
	"cost_cache_read_usd" numeric(18, 8) DEFAULT '0' NOT NULL,
	"cost_cache_write_usd" numeric(18, 8) DEFAULT '0' NOT NULL,
	"cost_total_usd" numeric(18, 8) DEFAULT '0' NOT NULL,
	"charged_personal_usd" numeric(18, 8),
	"charged_wallet_usd" numeric(18, 8),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_model_usage_stats_hourly_dims" ON "v2"."model_usage_stats_hourly" USING btree ("bucket_start_at","dims_key");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("bucket_start_at");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_user_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("user_id","bucket_start_at");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_space_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("space_id","bucket_start_at");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_session_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("session_id","bucket_start_at");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_provider_model_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("provider","model","bucket_start_at");--> statement-breakpoint
CREATE INDEX "v2_idx_model_usage_stats_hourly_attribution_bucket" ON "v2"."model_usage_stats_hourly" USING btree ("attribution_kind","attribution_id","bucket_start_at") WHERE "v2"."model_usage_stats_hourly"."attribution_kind" <> 'none';