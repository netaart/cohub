-- session_turns is large and write-hot: pre-create this index before deploy so the migration is a no-op and writes stay open:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS "v2_idx_session_turns_space_active" ON "v2"."session_turns" USING btree ("space_id") WHERE "status" in ('queued', 'running', 'abort_requested');
CREATE INDEX IF NOT EXISTS "v2_idx_session_turns_space_active" ON "v2"."session_turns" USING btree ("space_id") WHERE "v2"."session_turns"."status" in ('queued', 'running', 'abort_requested');
