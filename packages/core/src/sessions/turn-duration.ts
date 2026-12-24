import { sql } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";

export const turnActiveDurationMs = (completedAtIso: string) =>
  sql<number>`greatest(0, floor(extract(epoch from (${completedAtIso}::timestamptz - ${sessionTurns.startedAt})) * 1000 - coalesce((${sessionTurns.meta}->>'pausedMs')::bigint, 0))::int)`;
