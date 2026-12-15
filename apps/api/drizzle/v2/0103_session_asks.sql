CREATE TABLE "v2"."session_asks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_id" uuid,
	"tool_call_id" varchar(255),
	"submission_id" varchar(255),
	"request_source" jsonb,
	"initiator" varchar(20) NOT NULL,
	"trigger" jsonb,
	"requested_by" varchar(255) NOT NULL,
	"answerer_id" varchar(255) NOT NULL,
	"title" text,
	"state" jsonb,
	"questions" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"answers" jsonb,
	"answered_by" varchar(255),
	"answered_at" timestamp with time zone,
	"cancelled_by" varchar(255),
	"continuation" varchar(20) NOT NULL,
	"continuation_status" varchar(20),
	"continuation_turn_id" uuid,
	"continuation_error" text,
	"continuation_attempts" integer DEFAULT 0 NOT NULL,
	"taken_at" timestamp with time zone,
	"held_kind" varchar(20),
	"held_payload" jsonb,
	"held_resume" jsonb,
	"held_purged_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_session_pending" ON "v2"."session_asks" USING btree ("session_id","created_at") WHERE "v2"."session_asks"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_session_created" ON "v2"."session_asks" USING btree ("session_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_pending_expiry" ON "v2"."session_asks" USING btree ("expires_at") WHERE "v2"."session_asks"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_continuation_pending" ON "v2"."session_asks" USING btree ("updated_at") WHERE "v2"."session_asks"."continuation_status" = 'pending';--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_stalled" ON "v2"."session_asks" USING btree ("session_id") WHERE "v2"."session_asks"."continuation_status" in ('blocked', 'failed');--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uidx_session_asks_pending_submission" ON "v2"."session_asks" USING btree ("session_id","submission_id") WHERE "v2"."session_asks"."status" = 'pending' and "v2"."session_asks"."submission_id" is not null;--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_held_purge" ON "v2"."session_asks" USING btree ("updated_at") WHERE "v2"."session_asks"."held_payload" is not null and "v2"."session_asks"."status" <> 'pending';