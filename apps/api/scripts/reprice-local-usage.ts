/**
 * Reprices Local Harness usage recorded before the server priced it. See docs/model-usage.md.
 *   pnpm --filter @cohub/api exec tsx scripts/reprice-local-usage.ts [--write] [--from ISO] [--to ISO]
 */
import { pathToFileURL } from "node:url";
import { adjustModelUsageCost } from "@cohub/core/model-usage";
import { llmMessageUsageRecords, refreshSessionStats, resolvePromptAttribution, resolveUsageActorUserId, type SubmitSessionPromptContext } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import type { ModelsConfig } from "@cohub/infra/config-runtime/models";
import { priceLocalRequests, priceLocalUsage } from "@cohub/model-runtime/local-usage";
import { isLocalHarness, SETTLED_TURN_STATUSES } from "@cohub/protocol";
import type { Usage } from "@cohub/protocol/core";
import type { RequestMetric } from "@cohub/protocol/model";
import { normalizeUsageAttribution } from "@cohub/protocol/model-usage";
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

const { sessionMessages, sessionTurnSegments, sessionTurns, spaceSessions } = schema;

// biome-ignore lint/suspicious/noExplicitAny: any Postgres driver, including transactions.
type Db = PgDatabase<PgQueryResultHKT, any, any>;
type Cost = Usage["cost"];
type ModelTally = { messages: number; priced: number; beforeUsd: number; afterUsd: number };
type Message = typeof sessionMessages.$inferSelect;
type Turn = typeof sessionTurns.$inferSelect;
type Change = { before: Cost; after: Cost };
/** Writes the Turn's stored intermediate messages, which carry each message's usage, under a new key. */
export type WriteIntermediate = (turn: Turn, spaceId: string, rows: Message[]) => Promise<{ index: Turn["intermediateIndex"] } | null>;
type Plan = { status: "unchanged" | "pending" | "repriced"; models: Map<string, ModelTally>; messages: number; beforeUsd: number; afterUsd: number; unmatchedUsd: number };

const BATCH_TURNS = 500;
/** A message this young may still be counted by its postprocess job, which read the old cost. */
const PENDING_MS = 15 * 60_000;
const COST_TOLERANCE_USD = 1e-9;
const COST_KEYS = ["input", "output", "cacheRead", "cacheWrite", "total"] as const;
const FINAL_KINDS = new Set(["assistant_final", "assistant_error"]);

class DryRun extends Error {
  constructor(readonly plan: Plan) { super("dry run"); }
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
const sameCost = (a: Cost, b: Cost) => (a == null) === (b == null) && COST_KEYS.every((key) => Math.abs(finite(a?.[key]) - finite(b?.[key])) <= COST_TOLERANCE_USD);
const isLocalMessage = (message: Message) => message.role === "assistant" && record(message.meta).runtime === "local";
const isIntermediate = (message: Message) => message.role !== "user" && !FINAL_KINDS.has(record(message.meta).messageKind as string);

/** A Turn total moves by what its repriced messages changed, so anything else it counts (image-to-text) stays. */
function shiftCost<T extends Usage | null | undefined>(usage: T, changes: Change[]): T {
  if (!usage || !changes.length) return usage;
  const { cost, ...tokens } = usage;
  const next = Object.fromEntries(COST_KEYS.map((key) => [key, Math.max(0, changes.reduce((sum, change) => sum + finite(change.after?.[key]) - finite(change.before?.[key]), finite(cost?.[key])))]));
  const none = changes.every((change) => change.after == null) && COST_KEYS.every((key) => finite(next[key]) <= COST_TOLERANCE_USD);
  return (none ? tokens : { ...tokens, cost: next }) as T;
}

const requestsChanged = (before: RequestMetric[], after: RequestMetric[]) => after.some((request, index) =>
  !sameCost(before[index]?.usage?.cost, request.usage?.cost) || !sameCost(before[index]?.imageToText?.usage?.cost, request.imageToText?.usage?.cost));

/** One Turn in one transaction: its messages, request receipts, Turn usage and counted hourly cost move together. */
export async function repriceLocalTurn(db: Db, platform: ModelsConfig, turnId: string, options: { write: boolean; writeIntermediate?: WriteIntermediate }): Promise<Plan> {
  try {
    return await db.transaction(async (tx) => {
      const plan: Plan = { status: "unchanged", models: new Map(), messages: 0, beforeUsd: 0, afterUsd: 0, unmatchedUsd: 0 };
      const [turn] = await tx.select().from(sessionTurns)
        .where(and(eq(sessionTurns.id, turnId), inArray(sessionTurns.status, [...SETTLED_TURN_STATUSES]))).for("update");
      if (!turn) return plan;
      const rows = await tx.select().from(sessionMessages).where(eq(sessionMessages.turnId, turnId))
        .orderBy(asc(sessionMessages.sequence), asc(sessionMessages.createdAt)).for("update");
      if (!isLocalHarness(record(turn.meta).harness) && !rows.some(isLocalMessage)) return plan;

      const repriced = new Map<string, Usage | null>();
      for (const message of rows) {
        if (!isLocalMessage(message) || !message.usage) continue;
        const usage = priceLocalUsage(platform, message.model, message.usage);
        const tally = plan.models.get(message.model ?? "") ?? { messages: 0, priced: 0, beforeUsd: 0, afterUsd: 0 };
        plan.models.set(message.model ?? "", { messages: tally.messages + 1, priced: tally.priced + (usage?.cost ? 1 : 0),
          beforeUsd: tally.beforeUsd + finite(message.usage.cost?.total), afterUsd: tally.afterUsd + finite(usage?.cost?.total) });
        if (!sameCost(message.usage.cost, usage?.cost)) repriced.set(message.id, usage);
      }
      const requests = Object.values(record(record(record(turn.meta).metrics).requests)) as RequestMetric[];
      const pricedRequests = priceLocalRequests(platform, requests);
      const receiptsChanged = requestsChanged(requests, pricedRequests);
      if (!repriced.size && !receiptsChanged) return plan;
      if (rows.some((message) => repriced.has(message.id) && !message.usageAggregatedAt && Date.now() - (message.createdAt?.getTime() ?? 0) < PENDING_MS)) {
        return { ...plan, status: "pending" };
      }

      const [session] = await tx.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, turn.sessionId));
      if (!session) return plan;
      const meta = record(turn.meta) as { context?: SubmitSessionPromptContext | null; attribution?: unknown };
      const attribution = resolvePromptAttribution({ spaceId: session.spaceId, context: meta.context ?? null, attribution: normalizeUsageAttribution(meta.attribution) });
      const assistants = rows.filter((message) => message.role === "assistant");
      const finalMessage = assistants.findLast((message) => !isIntermediate(message)) ?? assistants.at(-1);
      const all: Change[] = [], final: Change[] = [], intermediate: Change[] = [];
      for (const message of rows) {
        if (!repriced.has(message.id)) continue;
        const usage = repriced.get(message.id) ?? null;
        const change = { before: message.usage?.cost, after: usage?.cost };
        all.push(change);
        if (message === finalMessage) final.push(change);
        if (isIntermediate(message)) intermediate.push(change);
        if (message.usageAggregatedAt) {
          const [counted] = llmMessageUsageRecords(message, { spaceId: session.spaceId, userId: await resolveUsageActorUserId(tx, message), attribution });
          if (counted && !await adjustModelUsageCost(tx, counted, message.usage?.cost, usage?.cost)) {
            plan.unmatchedUsd += finite(message.usage?.cost?.total) - finite(usage?.cost?.total);
          }
        }
        await tx.update(sessionMessages).set({ usage }).where(eq(sessionMessages.id, message.id));
        plan.messages += 1;
        plan.beforeUsd += finite(message.usage?.cost?.total);
        plan.afterUsd += finite(usage?.cost?.total);
      }

      const written = options.write && turn.intermediateIndex && intermediate.length && options.writeIntermediate
        ? await options.writeIntermediate(turn, session.spaceId, rows.map((message) => repriced.has(message.id) ? { ...message, usage: repriced.get(message.id) ?? null } : message))
        : null;
      const summary = turn.intermediateSummary;
      // A newer `updatedAt` makes clients replace the Turn they cached; cleared stats are re-derived from the new usage.
      await tx.update(sessionTurns).set({
        finalUsage: shiftCost(turn.finalUsage, final),
        totalUsage: shiftCost(turn.totalUsage, all),
        ...(summary?.usage ? { intermediateSummary: { ...summary, usage: shiftCost(summary.usage, intermediate) } } : {}),
        ...(written?.index ? { intermediateIndex: written.index } : {}),
        ...(receiptsChanged ? { meta: sql`jsonb_set(${sessionTurns.meta}, '{metrics,requests}', ${JSON.stringify(Object.fromEntries(pricedRequests.map((request) => [request.id, request])))}::jsonb)` } : {}),
        stats: null,
        updatedAt: new Date(),
      }).where(eq(sessionTurns.id, turnId));

      const done = { ...plan, status: "repriced" } as const;
      if (!options.write) throw new DryRun(done);
      return done;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.plan;
    throw error;
  }
}

/** Session stats are re-derived where a Turn's stats were cleared, then every fork that shows them. */
async function refreshStats(db: Db, sessionIds: Iterable<string>) {
  const refresh = (sessionId: string) => refreshSessionStats(db as Parameters<typeof refreshSessionStats>[0], sessionId);
  for (const sessionId of sessionIds) {
    await refresh(sessionId);
    const forks = await db.selectDistinct({ sessionId: sessionTurnSegments.sessionId }).from(sessionTurnSegments)
      .where(and(eq(sessionTurnSegments.sourceSessionId, sessionId), ne(sessionTurnSegments.sessionId, sessionId)));
    for (const fork of forks) await refresh(fork.sessionId);
  }
}

const addTally = (a: ModelTally | undefined, b: ModelTally): ModelTally => ({
  messages: (a?.messages ?? 0) + b.messages, priced: (a?.priced ?? 0) + b.priced, beforeUsd: (a?.beforeUsd ?? 0) + b.beforeUsd, afterUsd: (a?.afterUsd ?? 0) + b.afterUsd,
});

export async function repriceLocalUsage(db: Db, platform: ModelsConfig, options: { write: boolean; from?: Date | null; to?: Date | null; writeIntermediate?: WriteIntermediate; log?: (line: string) => void }) {
  const sum = { turns: 0, repriced: 0, pending: 0, messages: 0, beforeUsd: 0, afterUsd: 0, unmatchedUsd: 0, models: new Map<string, ModelTally>() };
  let cursor: string | null = null;
  for (;;) {
    const batch: Array<{ id: string; harness: string | null }> = await db.select({ id: sessionTurns.id, harness: sql<string | null>`${sessionTurns.meta}->>'harness'` }).from(sessionTurns).where(and(
      cursor ? gt(sessionTurns.id, cursor) : undefined,
      options.from ? gte(sessionTurns.createdAt, options.from) : undefined,
      options.to ? lt(sessionTurns.createdAt, options.to) : undefined,
    )).orderBy(asc(sessionTurns.id)).limit(BATCH_TURNS);
    if (!batch.length) break;
    cursor = batch.at(-1)?.id ?? null;
    const withLocalMessages = await db.selectDistinct({ turnId: sessionMessages.turnId }).from(sessionMessages).where(and(
      inArray(sessionMessages.turnId, batch.map((turn) => turn.id)), eq(sessionMessages.role, "assistant"), sql`${sessionMessages.meta}->>'runtime' = 'local'`,
    ));
    const local = [...new Set([...batch.filter((turn) => isLocalHarness(turn.harness)).map((turn) => turn.id), ...withLocalMessages.flatMap((row) => row.turnId ?? [])])];
    for (const turnId of local) {
      sum.turns += 1;
      const plan = await repriceLocalTurn(db, platform, turnId, options);
      for (const [model, tally] of plan.models) sum.models.set(model, addTally(sum.models.get(model), tally));
      if (plan.status === "pending") sum.pending += 1;
      if (plan.status !== "repriced") continue;
      sum.repriced += 1;
      sum.messages += plan.messages;
      sum.beforeUsd += plan.beforeUsd;
      sum.afterUsd += plan.afterUsd;
      sum.unmatchedUsd += plan.unmatchedUsd;
    }
    if (options.write && local.length) {
      // Includes Turns repriced by an earlier run that stopped before its refresh.
      const stale = await db.selectDistinct({ sessionId: sessionTurns.sessionId }).from(sessionTurns)
        .where(and(inArray(sessionTurns.id, local), inArray(sessionTurns.status, [...SETTLED_TURN_STATUSES]), isNull(sessionTurns.stats)));
      await refreshStats(db, stale.map((row) => row.sessionId));
    }
    if (local.length) options.log?.(`  through ${cursor} local Turns=${sum.turns} repriced=${sum.repriced}`);
  }
  return sum;
}

function parseArgs(argv: string[]) {
  const values = new Map<string, string>();
  let write = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") write = true;
    else if (arg === "--from" || arg === "--to") {
      const value = argv[++index]?.trim();
      if (!value || Number.isNaN(Date.parse(value))) throw new Error(`${arg} needs an ISO date`);
      values.set(arg, value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  const date = (key: string) => (values.has(key) ? new Date(values.get(key) as string) : null);
  return { write, from: date("--from"), to: date("--to") };
}

async function main() {
  const args = parseArgs(process.argv.slice(2).filter((arg) => arg !== "--"));
  await import("dotenv/config");
  const { db } = await import("../src/db/index.js");
  const { loadPlatformModelsConfig } = await import("../src/llm/models.js");
  const { buildIntermediateObjectsForTurn } = await import("../src/session-turns.js");
  const platform = await loadPlatformModelsConfig();
  if (!platform) throw new Error("The platform models catalog is empty; nothing to price with");
  console.log(`[reprice-local-usage] ${args.write ? "WRITE" : "DRY RUN"}`);
  const writeIntermediate: WriteIntermediate = (turn, spaceId, rows) => buildIntermediateObjectsForTurn({ spaceId, sessionId: turn.sessionId, turnId: turn.id }, rows, { rewrite: true });
  const sum = await repriceLocalUsage(db, platform, { ...args, writeIntermediate, log: console.log });
  const usd = (value: number) => `$${value.toFixed(2)}`;
  console.log(`[reprice-local-usage] local Turns=${sum.turns} repriced=${sum.repriced} messages=${sum.messages} pending=${sum.pending}`);
  console.log(`[reprice-local-usage] cost ${usd(sum.beforeUsd)} -> ${usd(sum.afterUsd)}; hourly rows not found for ${usd(sum.unmatchedUsd)}`);
  // Every local message with usage, changed or not; unpriced ones name models the platform catalog lacks.
  for (const [model, tally] of [...sum.models].sort(([, a], [, b]) => b.beforeUsd - a.beforeUsd)) {
    console.log(`  ${model || "(no model)"}: messages=${tally.messages} unpriced=${tally.messages - tally.priced} ${usd(tally.beforeUsd)} -> ${usd(tally.afterUsd)}`);
  }
  if (sum.pending) console.log("[reprice-local-usage] rerun later for Turns whose usage is still being counted");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(() => process.exit(0), (error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
