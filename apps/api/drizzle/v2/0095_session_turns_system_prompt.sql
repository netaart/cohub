-- session_turns is large and write-hot: pre-create this index before deploy so the migration is a no-op and writes stay open:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "v2_idx_session_turns_system_prompt" ON "v2"."session_turns" USING btree ("session_id","sequence") WHERE "execution_kind" = 'system_prompt';
CREATE INDEX IF NOT EXISTS "v2_idx_session_turns_system_prompt" ON "v2"."session_turns" USING btree ("session_id","sequence") WHERE "v2"."session_turns"."execution_kind" = 'system_prompt';
