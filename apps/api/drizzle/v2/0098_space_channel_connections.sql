DROP INDEX "v2"."v2_uq_space_channels_channel";--> statement-breakpoint
ALTER TABLE "v2"."space_channels" ADD COLUMN "scope" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_space_channels_space_connection" ON "v2"."space_channels" USING btree ("space_id","channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_space_channels_unscoped" ON "v2"."space_channels" USING btree ("channel_id") WHERE "v2"."space_channels"."scope" is null;--> statement-breakpoint
CREATE INDEX "v2_idx_space_channels_connection" ON "v2"."space_channels" USING btree ("channel_id");