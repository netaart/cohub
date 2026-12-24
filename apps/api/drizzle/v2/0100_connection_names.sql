ALTER TABLE "v2"."user_connections" ADD COLUMN "name" text;--> statement-breakpoint
CREATE INDEX "v2_idx_space_session_bindings_channel_recent" ON "v2"."space_session_bindings" USING btree ("space_channel_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX "v2"."v2_idx_space_session_bindings_channel";
