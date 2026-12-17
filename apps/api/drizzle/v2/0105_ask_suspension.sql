DROP INDEX "v2"."v2_idx_session_asks_pending_expiry";--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ADD COLUMN "cancel_reason" varchar(20);--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ADD COLUMN "subject" jsonb;--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ADD COLUMN "subject_digest" varchar(64);--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ADD COLUMN "consumed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "v2"."session_asks" ADD COLUMN "consumed_by" varchar(255);--> statement-breakpoint
ALTER TABLE "v2"."session_asks" DROP COLUMN "taken_at";--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uidx_session_asks_turn_call" ON "v2"."session_asks" USING btree ("turn_id","tool_call_id") WHERE "v2"."session_asks"."continuation" = 'suspend';--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_open_permit" ON "v2"."session_asks" USING btree ("session_id","subject_digest") WHERE "v2"."session_asks"."subject_digest" is not null and "v2"."session_asks"."consumed_at" is null;--> statement-breakpoint
CREATE INDEX "v2_idx_session_asks_pending_expiry" ON "v2"."session_asks" USING btree ("expires_at") WHERE "v2"."session_asks"."status" = 'pending' and "v2"."session_asks"."expires_at" is not null;--> statement-breakpoint
UPDATE "v2"."session_asks" SET "continuation" = 'none', "continuation_status" = NULL WHERE "continuation" = 'followup';--> statement-breakpoint
CREATE INDEX "v2_idx_session_turns_suspended" ON "v2"."session_turns" USING btree ("session_id") WHERE "v2"."session_turns"."status" = 'suspended';
