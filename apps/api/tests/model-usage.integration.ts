import assert from "node:assert/strict";
import { after, test } from "node:test";
import { recordModelUsage, type ModelUsageRecord } from "@cohub/core/model-usage";
import { hookAttributionId } from "@cohub/protocol/model-usage";
import { llmMessageUsageRecords } from "@cohub/core/sessions";
import * as schema from "@cohub/db";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { backfillHour } from "../scripts/backfill-model-usage.js";
import { repriceLocalTurn, repriceLocalUsage, type WriteIntermediate } from "../scripts/reprice-local-usage.js";
import { publicUsageLabel } from "../src/usage-aggregation.js";
import { loadAppModelUsage, loadAttributionRankings } from "../src/usage-attributions.js";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema });
const usage = schema.modelUsageStatsHourly;

const space = "00000000-0000-4000-8000-000000000001";
const app = "00000000-0000-4000-8000-0000000000aa";
const at = new Date("2026-11-28T10:20:00Z");
const call = (overrides: Partial<ModelUsageRecord>): ModelUsageRecord => ({
  at, userId: "u", spaceId: space, operation: "agent_turn", modelCategory: "llm", credential: "platform",
  provider: "anthropic", model: "chat", succeeded: 1, failed: 0, ...overrides,
});

test("calls with the same dimensions merge into one row, and credentials stay apart and masked", async () => {
  const session = "00000000-0000-4000-8000-00000000000a";
  const message = (meta: Record<string, unknown>, totalTokens: number) => llmMessageUsageRecords(
    { id: crypto.randomUUID(), sessionId: session, role: "assistant", provider: "anthropic", model: "chat", usage: { totalTokens }, meta, errorMessage: null, stopReason: "stop", createdAt: at },
    { spaceId: space, userId: "u", attribution: null },
  );
  await recordModelUsage(db, [...message({}, 10), ...message({}, 5)]);
  await recordModelUsage(db, message({ credential: "user", host: "gateway.example.com" }, 7));

  const provider = publicUsageLabel(usage.provider);
  const host = publicUsageLabel(usage.host);
  const rows = await db.select({ credential: usage.credential, provider, host, requests: usage.requestCount, tokens: usage.totalTokens })
    .from(usage).where(eq(usage.sessionId, session)).orderBy(asc(usage.credential));
  assert.deepEqual(rows, [
    { credential: "platform", provider: "anthropic", host: null, requests: 2, tokens: 15 },
    { credential: "user", provider: "an***ic", host: "ga***om", requests: 1, tokens: 7 },
  ]);
});

test("App usage ranks by attribution with the viewer's charges, and the publisher sees only aggregates", async () => {
  const user = "u-rank";
  const attribution = { kind: "app" as const, id: app, versionId: "v1" };
  await recordModelUsage(db, [
    call({ userId: user, attribution, usage: { totalTokens: 100, cost: { total: 0.5 } }, charged: { personalUsd: 0.6, walletUsd: 0 } }),
    call({ userId: user, attribution: { ...attribution, versionId: "v2" }, operation: "generation", modelCategory: "image", costUsd: 0.2, mediaCount: 2, charged: { personalUsd: 0, walletUsd: 0.2 } }),
    call({ userId: user, usage: { totalTokens: 1, cost: { total: 0.01 } }, charged: { personalUsd: 0.01, walletUsd: 0 } }),
  ]);
  await recordModelUsage(db, call({ userId: user, attribution, at: new Date("2026-11-27T10:00:00Z"), usage: { totalTokens: 9 } }), { chargesKnown: false });

  const rankings = await loadAttributionRankings(db, eq(usage.userId, user), "personal");
  assert.deepEqual(rankings.map((row) => [row.attribution?.kind ?? null, row.requestCount, row.chargedUsd, row.chargedComplete]), [
    ["app", 3, 0.6, false],
    [null, 1, 0.01, true],
  ]);

  const [own, foreign] = ["00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000e2"];
  await db.insert(schema.cronJobs).values([
    { id: own, spaceId: space, title: "Daily digest", userUuid: user, taskType: "prompt", payload: {}, cronExpression: "0 9 * * *", bullJobKey: "own" },
    { id: foreign, spaceId: "00000000-0000-4000-8000-000000000002", title: "Elsewhere", userUuid: user, taskType: "prompt", payload: {}, cronExpression: "0 9 * * *", bullJobKey: "foreign" },
  ]);
  await recordModelUsage(db, [own, foreign].map((id) =>
    call({ userId: user, attribution: { kind: "schedule", id }, usage: { totalTokens: 1, cost: { total: id === own ? 0.002 : 0.001 } } })));
  const schedules = and(eq(usage.userId, user), eq(usage.attributionKind, "schedule")) as SQL;
  const named = await loadAttributionRankings(db, schedules, null, { spaceId: space, hidden: new Set() });
  assert.deepEqual(named.map((row) => [row.attribution?.name ?? null, row.attribution?.id, row.requestCount]), [["Daily digest", own, 1], [null, "", 1]]);
  const hidden = await loadAttributionRankings(db, schedules, null, { spaceId: space, hidden: new Set(["schedule"]) });
  assert.deepEqual(hidden.map((row) => [row.attribution, row.requestCount]), [[{ kind: "schedule", id: "", name: null, spaceId: null }, 2]]);

  const elsewhere = "00000000-0000-4000-8000-000000000002";
  await recordModelUsage(db, [space, elsewhere].map((spaceId) =>
    call({ userId: user, attribution: { kind: "hook", id: hookAttributionId(spaceId, ".cohub/hooks/a.yml") }, usage: { totalTokens: 1, cost: { total: spaceId === space ? 0.002 : 0.001 } } })));
  const hooks = await loadAttributionRankings(db, and(eq(usage.userId, user), eq(usage.attributionKind, "hook")) as SQL, null, { spaceId: space, hidden: new Set() });
  assert.deepEqual(hooks.map((row) => [row.attribution?.name ?? null, row.attribution?.spaceId ?? null]), [[".cohub/hooks/a.yml", space], [null, null]]);

  const stats = await loadAppModelUsage(db, app, 30, new Date("2026-11-29T00:00:00Z"));
  assert.equal(stats.summary.requestCount, 3);
  assert.equal(stats.summary.users, 1);
  assert.equal(stats.summary.mediaCount, 2);
  assert.deepEqual(stats.byVersion.map((row) => row.versionId).sort(), ["v1", "v2"]);
  assert.deepEqual(stats.byCategory.map((row) => row.category).sort(), ["image", "llm"]);
  assert.equal("chargedUsd" in stats.summary, false);
});

test("backfill rebuilds each legacy group whose totals it reproduces, copies the rest, and never runs twice", async () => {
  const hour = new Date("2026-10-01T08:00:00Z");
  const createdAt = new Date("2026-10-01T08:10:00Z");
  const session = "00000000-0000-4000-8000-0000000000b1";
  const turn = "00000000-0000-4000-8000-0000000000c1";
  await db.insert(schema.spaceSessions).values({ id: session, spaceId: space });
  await db.insert(schema.sessionTurns).values({ id: turn, sessionId: session, sequence: 1, userContent: [], meta: { context: { kind: "scheduled_task", taskRunId: "run-1", cronJobId: "00000000-0000-4000-8000-0000000000d1" } } });
  await db.insert(schema.sessionMessages).values([
    { sessionId: session, turnId: turn, role: "assistant", content: [], sequence: 1, provider: "anthropic", model: "chat", usage: { totalTokens: 40, cost: { total: 0.4 } }, meta: { actorUserId: "u-old" }, createdAt, usageAggregatedAt: createdAt },
    { sessionId: session, turnId: turn, role: "system", content: [], sequence: 2, provider: "anthropic", model: "chat", usage: { totalTokens: 60, cost: { total: 0.6 } }, meta: { actorUserId: "u-old", messageKind: "compacted" }, createdAt, usageAggregatedAt: createdAt },
  ]);
  await db.insert(schema.tokenUsageStatsHourly).values([
    { bucketStartAt: hour, userId: "u-old", spaceId: space, sessionId: session, provider: "anthropic", model: "chat", requestCount: 2, successCount: 2, totalTokens: 100, costTotal: "1" },
    { bucketStartAt: hour, userId: "u-old", spaceId: space, sessionId: session, provider: "anthropic", model: "other", requestCount: 1, successCount: 1, totalTokens: 5, costTotal: "0.05" },
  ]);
  await db.insert(schema.generationUsageStatsHourly).values({
    bucketStartAt: hour, userId: "unknown", spaceId: space, sessionId: "00000000-0000-4000-8000-000000000000",
    usageType: "generation.music", provider: "unknown", model: "suno", requestCount: 1, successCount: 1, costTotal: "0.3",
  });

  const inHour = eq(usage.bucketStartAt, hour);
  assert.deepEqual(await backfillHour(db, "token", hour, false).then((plan) => [plan?.rebuilt, plan?.copied]), [1, 1]);
  assert.equal((await db.select().from(usage).where(inHour)).length, 0, "a dry run writes nothing");

  assert.ok(await backfillHour(db, "token", hour, true));
  assert.ok(await backfillHour(db, "generation", hour, true));
  assert.equal(await backfillHour(db, "token", hour, true), null, "a finished hour is skipped");

  const rows = await db.select({ model: usage.model, operation: usage.operation, category: usage.modelCategory, kind: usage.attributionKind, user: usage.userId, provider: usage.provider, requests: usage.requestCount, tokens: usage.totalTokens, cost: sql<number>`${usage.costTotalUsd}::float8`, charged: usage.chargedPersonalUsd })
    .from(usage).where(inHour).orderBy(asc(usage.operation), asc(usage.modelCategory));
  assert.deepEqual(rows, [
    { model: "chat", operation: "agent_turn", category: "llm", kind: "schedule", user: "u-old", provider: "anthropic", requests: 1, tokens: 40, cost: 0.4, charged: null },
    { model: "chat", operation: "compaction", category: "llm", kind: "schedule", user: "u-old", provider: "anthropic", requests: 1, tokens: 60, cost: 0.6, charged: null },
    { model: "suno", operation: "unknown", category: "audio", kind: "none", user: "", provider: "", requests: 1, tokens: 0, cost: 0.3, charged: null },
    { model: "other", operation: "unknown", category: "llm", kind: "none", user: "u-old", provider: "anthropic", requests: 1, tokens: 5, cost: 0.05, charged: null },
  ]);
  const [legacy] = await db.select({ rows: sql<number>`count(*)::int` }).from(schema.tokenUsageStatsHourly).where(and(eq(schema.tokenUsageStatsHourly.bucketStartAt, hour)));
  assert.equal(legacy?.rows, 2, "legacy rows are left untouched");
});

test("repricing moves local usage to platform rates everywhere it is counted, and a rerun changes nothing", async () => {
  const createdAt = new Date("2026-12-06T08:10:00Z");
  const session = "00000000-0000-4000-8000-0000000000e1";
  const [local, cloud] = ["00000000-0000-4000-8000-0000000000e2", "00000000-0000-4000-8000-0000000000e3"];
  const reported = (total: number) => ({ output: 1_000_000, totalTokens: 1_000_000, cost: { total } });
  await db.insert(schema.spaceSessions).values({ id: session, spaceId: space });
  await db.insert(schema.sessionTurns).values([
    { id: local, sessionId: session, sequence: 1, status: "completed", userContent: [], createdAt,
      finalUsage: reported(378.52), totalUsage: { output: 2_000_000, totalTokens: 2_000_000, cost: { total: 670.07 } },
      intermediateSummary: { messageCount: 1, toolCallCount: 0, usage: reported(291.45) },
      meta: { runtime: "local", harness: "claude", metrics: { version: 1, requests: { call: { id: "call", provider: "anthropic", model: "claude-opus-5-5", startedAt: 1, status: "completed", usage: reported(378.52) } } } } },
    { id: cloud, sessionId: session, sequence: 2, status: "completed", userContent: [], createdAt, finalUsage: reported(0.4), totalUsage: reported(0.4) },
  ]);
  const messages = await db.insert(schema.sessionMessages).values([
    { sessionId: session, turnId: local, role: "assistant", content: [], sequence: 1, provider: "anthropic", model: "claude-opus-5-5", usage: reported(291.45), meta: { runtime: "local", harness: "claude", actorUserId: "u-local", messageKind: "assistant_intermediate" }, createdAt, usageAggregatedAt: createdAt },
    { sessionId: session, turnId: local, role: "assistant", content: [], sequence: 2, provider: "anthropic", model: "claude-opus-5-5", usage: reported(378.52), meta: { runtime: "local", harness: "claude", actorUserId: "u-local", messageKind: "assistant_final" }, createdAt, usageAggregatedAt: createdAt },
    { sessionId: session, turnId: cloud, role: "assistant", content: [], sequence: 3, provider: "cohub", model: "claude-opus-5-5", usage: reported(0.4), meta: { actorUserId: "u-local" }, createdAt, usageAggregatedAt: createdAt },
  ]).returning();
  await recordModelUsage(db, messages.flatMap((message) => llmMessageUsageRecords(message, { spaceId: space, userId: "u-local", attribution: null })));

  const platform = { providers: { cohub: { models: [{ id: "claude-opus-5-5", cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } }] } } };
  const hourly = () => db.select({ credential: usage.credential, requests: usage.requestCount, cost: sql<number>`${usage.costTotalUsd}::float8`, output: sql<number>`${usage.costOutputUsd}::float8` })
    .from(usage).where(eq(usage.sessionId, session)).orderBy(asc(usage.credential));
  const sum = (write: boolean) => repriceLocalUsage(db, platform, { write });

  const planned = await sum(false);
  assert.deepEqual([planned.repriced, planned.messages, planned.beforeUsd, planned.afterUsd, planned.unmatchedUsd], [1, 2, 669.97, 40, 0]);
  assert.deepEqual([...planned.models], [["claude-opus-5-5", { messages: 2, priced: 2, beforeUsd: 669.97, afterUsd: 40 }]]);
  assert.deepEqual((await hourly()).map((row) => row.cost), [0.4, 669.97], "a dry run writes nothing");

  await sum(true);
  assert.deepEqual(await hourly(), [
    { credential: "platform", requests: 1, cost: 0.4, output: 0 },
    { credential: "user", requests: 2, cost: 40, output: 40 },
  ]);
  const rows = await db.select().from(schema.sessionMessages).where(eq(schema.sessionMessages.sessionId, session)).orderBy(asc(schema.sessionMessages.sequence));
  assert.deepEqual(rows.map((row) => row.usage?.cost?.total), [20, 20, 0.4]);
  const [turn] = await db.select().from(schema.sessionTurns).where(eq(schema.sessionTurns.id, local));
  assert.deepEqual([turn?.finalUsage?.cost?.total, turn?.totalUsage?.cost?.total, turn?.intermediateSummary?.usage?.cost?.total].map((value) => Number(value?.toFixed(6))), [20, 40.1, 20],
    "the Turn total keeps cost that is not its messages'");
  const [request] = await db.select({ cost: sql<number>`(${schema.sessionTurns.meta}->'metrics'->'requests'->'call'->'usage'->'cost'->>'total')::float8` }).from(schema.sessionTurns).where(eq(schema.sessionTurns.id, local));
  assert.equal(request?.cost, 20);
  const [stats] = await db.select({ cost: sql<number>`(${schema.spaceSessions.meta}->'stats'->'own'->>'modelCostUsd')::float8` }).from(schema.spaceSessions).where(eq(schema.spaceSessions.id, session));
  assert.ok(Math.abs((stats?.cost ?? 0) - 40.5) < 1e-9, `Chat stats follow the repriced Turns, got ${stats?.cost}`);

  const rerun = await sum(true);
  assert.equal(rerun.repriced, 0);
  assert.deepEqual((await hourly()).map((row) => row.cost), [0.4, 40]);
});

test("repricing covers interrupted, receipt-only and scheduled local Turns, and heals after a stopped run", async () => {
  const createdAt = new Date("2026-12-07T08:10:00Z");
  const session = "00000000-0000-4000-8000-0000000000f1";
  const [interrupted, failed, scheduled] = ["00000000-0000-4000-8000-0000000000f2", "00000000-0000-4000-8000-0000000000f3", "00000000-0000-4000-8000-0000000000f4"];
  const reported = (total: number) => ({ output: 1_000_000, totalTokens: 1_000_000, cost: { total } });
  const receipt = { id: "call", provider: "anthropic", model: "claude-opus-5-5", startedAt: 1, status: "failed", usage: reported(100), imageToText: { calls: 1, durationMs: 1, unknownUsageCalls: 0, usage: { input: 10, cost: { total: 999 } } } };
  await db.insert(schema.spaceSessions).values({ id: session, spaceId: space });
  await db.insert(schema.sessionTurns).values([
    { id: interrupted, sessionId: session, sequence: 1, status: "interrupted", userContent: [], createdAt, finalUsage: reported(100), totalUsage: reported(100),
      intermediateSummary: { messageCount: 1, toolCallCount: 0, usage: reported(100) }, intermediateIndex: { version: 1, messagesObjectKey: "old", messagesSizeBytes: 1, toolCallsBaseObjectKey: "old/" },
      meta: { harness: "claude" } },
    { id: failed, sessionId: session, sequence: 2, status: "failed", userContent: [], createdAt, meta: { harness: "claude", metrics: { version: 1, requests: { call: receipt } } } },
    { id: scheduled, sessionId: session, sequence: 3, status: "completed", userContent: [], createdAt, finalUsage: reported(100), totalUsage: reported(100),
      meta: { harness: "codex", context: { kind: "scheduled_task", cronJobId: "cron-1", taskRunId: "run-1" } } },
  ]);
  const message = (turnId: string, sequence: number, kind: string, model: string, usage: object) => ({ sessionId: session, turnId, role: "assistant" as const, content: [], sequence, provider: "anthropic", model, usage,
    meta: { runtime: "local", actorUserId: "u-local", messageKind: kind }, createdAt, usageAggregatedAt: createdAt });
  const rows = await db.insert(schema.sessionMessages).values([
    message(interrupted, 1, "assistant_intermediate", "claude-opus-5-5", reported(100)),
    message(scheduled, 2, "assistant_final", "claude-opus-5-5", reported(100)),
    message(scheduled, 3, "assistant_intermediate", "local-only", { output: 5, totalTokens: 5 }),
  ]).returning();
  for (const row of rows) {
    const [turn] = await db.select().from(schema.sessionTurns).where(eq(schema.sessionTurns.id, row.turnId ?? ""));
    const meta = turn?.meta as { context?: { kind: "scheduled_task"; cronJobId: string; taskRunId: string } } | undefined;
    await recordModelUsage(db, llmMessageUsageRecords(row, { spaceId: space, userId: "u-local", attribution: meta?.context ? { kind: "schedule", id: meta.context.cronJobId } : null }));
  }

  const platform = { providers: { cohub: { models: [{ id: "claude-opus-5-5", cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } }] } } };
  const written: string[][] = [];
  const writeIntermediate: WriteIntermediate = async (turn, _spaceId, messages) => {
    written.push(messages.map((row) => `${turn.id}:${row.usage?.cost?.total ?? "-"}`));
    return { index: { version: 1, messagesObjectKey: "new", messagesSizeBytes: 1, toolCallsBaseObjectKey: "new/" } };
  };
  const planned = await repriceLocalUsage(db, platform, { write: false, from: createdAt, writeIntermediate });
  assert.deepEqual([planned.turns, planned.repriced, planned.messages, planned.unmatchedUsd], [3, 3, 2, 0]);
  assert.deepEqual(planned.models.get("local-only"), { messages: 1, priced: 0, beforeUsd: 0, afterUsd: 0 }, "an unchanged unpriced model is still reported");
  assert.equal(written.length, 0, "a dry run writes no objects");

  assert.equal((await repriceLocalTurn(db, platform, interrupted, { write: true, writeIntermediate })).status, "repriced", "a run that stops before refreshing stats");
  await repriceLocalUsage(db, platform, { write: true, from: createdAt, writeIntermediate });
  assert.deepEqual(written, [[`${interrupted}:20`]]);

  const turns = await db.select().from(schema.sessionTurns).where(eq(schema.sessionTurns.sessionId, session)).orderBy(asc(schema.sessionTurns.sequence));
  assert.deepEqual(turns.map((turn) => [turn.finalUsage?.cost?.total, turn.totalUsage?.cost?.total, turn.intermediateSummary?.usage?.cost?.total ?? null, turn.intermediateIndex?.messagesObjectKey ?? null]),
    [[20, 20, 20, "new"], [undefined, undefined, null, null], [20, 20, null, null]]);
  const requests = (turns[1]?.meta as { metrics?: { requests: { call: typeof receipt } } } | undefined)?.metrics?.requests.call;
  assert.deepEqual([requests?.usage.cost?.total, requests?.imageToText.usage], [20, { input: 10 }]);
  assert.ok(turns.every((turn) => turn.stats), "every repriced Turn has its stats re-derived");
  const [stats] = await db.select({ cost: sql<number>`(${schema.spaceSessions.meta}->'stats'->'own'->>'modelCostUsd')::float8` }).from(schema.spaceSessions).where(eq(schema.spaceSessions.id, session));
  assert.ok(Math.abs((stats?.cost ?? 0) - 60) < 1e-9, `Chat stats follow every repriced Turn, got ${stats?.cost}`);
  const hourly = await db.select({ kind: usage.attributionKind, cost: sql<number>`${usage.costTotalUsd}::float8` }).from(usage)
    .where(and(eq(usage.sessionId, session), eq(usage.model, "claude-opus-5-5"))).orderBy(asc(usage.attributionKind));
  assert.deepEqual(hourly, [{ kind: "none", cost: 20 }, { kind: "schedule", cost: 20 }], "a scheduled Turn's hourly row is found from its context");
});
