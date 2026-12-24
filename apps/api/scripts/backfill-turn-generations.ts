/** See docs/model-usage.md. pnpm --filter @cohub/api exec tsx scripts/backfill-turn-generations.ts [--write] */
import { pathToFileURL } from "node:url";
import { recordTurnGenerationReceipts } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import { GENERATION_TASK_TYPE, TURN_SPEECH_TASK_TYPE } from "@cohub/protocol/generation";
import type { GenerationReceipt } from "@cohub/protocol/model";
import { and, asc, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";

const { sessionTurns, taskRuns } = schema;

type Db = Parameters<typeof recordTurnGenerationReceipts>[0];
type Sum = { tasks: number; linked: number; receipts: number; turns: number };

const BATCH_TASKS = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (value: string | null) => (value && UUID.test(value) ? value : null);

export async function backfillTurnGenerations(db: Db, options: { write: boolean; log?: (line: string) => void }): Promise<Sum> {
  const sum: Sum = { tasks: 0, linked: 0, receipts: 0, turns: 0 };
  let cursor: string | null = null;
  for (;;) {
    const data = sql`${taskRuns.payload}->'data'`;
    const tasks = await db.select({
      id: taskRuns.id, sessionId: taskRuns.sessionId, turnId: taskRuns.turnId, status: taskRuns.status,
      createdAt: taskRuns.createdAt, finishedAt: taskRuns.finishedAt,
      model: sql<string | null>`coalesce(${taskRuns.result}->>'model', ${data}->>'model')`,
      provider: sql<string | null>`${taskRuns.result}->>'provider'`,
      category: sql<string | null>`${data}->>'category'`,
      cost: sql<unknown>`${taskRuns.result}->'cost'`,
      toolCallId: sql<string | null>`${data}->'requestSource'->>'toolCallId'`,
      sourceTurnId: sql<string | null>`case when ${data}->'requestSource'->>'sessionId' = ${taskRuns.sessionId}::text then ${data}->'requestSource'->>'turnId' end`,
      speechTurnId: sql<string | null>`${data}->'speech'->>'turnId'`,
    }).from(taskRuns).where(and(
      cursor ? gt(taskRuns.id, cursor) : undefined,
      inArray(taskRuns.taskType, [GENERATION_TASK_TYPE, TURN_SPEECH_TASK_TYPE]),
      inArray(taskRuns.status, ["completed", "failed"]),
      isNotNull(taskRuns.sessionId),
    )).orderBy(asc(taskRuns.id)).limit(BATCH_TASKS);
    if (!tasks.length) break;
    cursor = tasks.at(-1)?.id ?? null;
    sum.tasks += tasks.length;

    const candidates = tasks.map((task) => ({ task, turnId: task.turnId ?? uuid(task.speechTurnId) ?? uuid(task.sourceTurnId) }));
    const turnIds = [...new Set(candidates.flatMap(({ turnId }) => turnId ?? []))];
    const turns = turnIds.length ? await db.select({
      id: sessionTurns.id, sessionId: sessionTurns.sessionId,
      recorded: sql<string[] | null>`case when jsonb_typeof(${sessionTurns.meta}->'metrics'->'generations') = 'object' then array(select jsonb_object_keys(${sessionTurns.meta}->'metrics'->'generations')) end`,
    }).from(sessionTurns).where(and(inArray(sessionTurns.id, turnIds), sql`${sessionTurns.executionKind} <> 'direct_generation'`)) : [];
    const byId = new Map(turns.map((turn) => [turn.id, { ...turn, recorded: new Set(turn.recorded ?? []) }]));

    const receipts = new Map<string, { sessionId: string; links: string[]; receipts: Record<string, GenerationReceipt> }>();
    for (const { task, turnId } of candidates) {
      const turn = turnId ? byId.get(turnId) : undefined;
      if (!turn || turn.sessionId !== task.sessionId || turn.recorded.has(task.id)) continue;
      const completedAt = task.finishedAt?.getTime() ?? task.createdAt?.getTime() ?? Date.now();
      const entry = receipts.get(turn.id) ?? { sessionId: turn.sessionId, links: [], receipts: {} };
      if (!task.turnId) entry.links.push(task.id);
      entry.receipts[task.id] = {
        model: task.model ?? "unknown",
        ...(task.provider ? { provider: task.provider } : {}),
        ...(task.category ? { category: task.category } : {}),
        status: task.status === "completed" ? "completed" : "failed",
        ...(task.status === "completed" && typeof task.cost === "number" && Number.isFinite(task.cost) && task.cost >= 0 ? { costUsd: task.cost } : {}),
        startedAt: Math.min(task.createdAt?.getTime() ?? completedAt, completedAt),
        completedAt,
        ...(task.toolCallId ? { toolCallId: task.toolCallId } : {}),
      };
      receipts.set(turn.id, entry);
    }
    sum.turns += receipts.size;
    for (const entry of receipts.values()) {
      sum.linked += entry.links.length;
      sum.receipts += Object.keys(entry.receipts).length;
    }

    if (options.write && receipts.size) {
      await db.transaction(async (tx) => {
        for (const [turnId, entry] of receipts) {
          if (entry.links.length) await tx.update(taskRuns).set({ turnId }).where(and(inArray(taskRuns.id, entry.links), isNull(taskRuns.turnId)));
          await recordTurnGenerationReceipts(tx as Db, { sessionId: entry.sessionId, turnId, receipts: entry.receipts });
        }
      });
    }
    if (receipts.size) options.log?.(`  through ${cursor} tasks=${sum.tasks} linked=${sum.linked} receipts=${sum.receipts} turns=${sum.turns}`);
  }
  return sum;
}

function parseArgs(argv: string[]) {
  let write = false;
  for (const arg of argv) {
    if (arg === "--write") write = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { write };
}

async function main() {
  const args = parseArgs(process.argv.slice(2).filter((arg) => arg !== "--"));
  await import("dotenv/config");
  const { db } = await import("../src/db/index.js");
  console.log(`[backfill-turn-generations] ${args.write ? "WRITE" : "DRY RUN"}`);
  const sum = await backfillTurnGenerations(db as Db, { ...args, log: console.log });
  console.log(`[backfill-turn-generations] tasks=${sum.tasks} linked=${sum.linked} receipts=${sum.receipts} turns=${sum.turns}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(() => process.exit(0), (error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
