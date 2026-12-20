import { taskRuns } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import type { GenerationContentBlock } from "@cohub/protocol/generation";
import { and, desc, eq, gt, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";

const OUTPUT_REFERENCE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_REFERENCED_TASKS = 10;
const logger = createLogger({ serviceName: "cohub-api" });

type Meta = Record<string, unknown>;

const unresolvedModelUrl = (block: GenerationContentBlock) =>
  block.type === "3d" && block.source.type === "url" && block.meta?.task_id === undefined ? block.source.url : null;

function outputMetaByUrl(outputs: unknown[], urls: ReadonlySet<string>): Map<string, Meta> {
  const metaByUrl = new Map<string, Meta>();
  for (const output of outputs) {
    if (!Array.isArray(output)) continue;
    for (const block of output as GenerationContentBlock[]) {
      if (block?.type !== "3d" || block.source?.type !== "url" || !urls.has(block.source.url)) continue;
      if (block.meta?.task_id === undefined || metaByUrl.has(block.source.url)) continue;
      metaByUrl.set(block.source.url, block.meta);
    }
  }
  return metaByUrl;
}

async function recentOutputs(userId: string, type: "3d" | "video", urls: ReadonlySet<string>) {
  return db
    .select({ output: sql<unknown>`${taskRuns.result}->'output'` })
    .from(taskRuns)
    .where(and(
      sql`${taskRuns.taskType} = 'generation'`,
      eq(taskRuns.userUuid, userId),
      gt(taskRuns.createdAt, new Date(Date.now() - OUTPUT_REFERENCE_WINDOW_MS)),
      eq(taskRuns.status, "completed"),
      or(...[...urls].map((url) =>
        sql`${taskRuns.result} @> ${JSON.stringify({ output: [{ type, source: { url } }] })}::jsonb`)),
    ))
    .orderBy(desc(taskRuns.createdAt))
    .limit(MAX_REFERENCED_TASKS)
    .catch((error: unknown) => {
      logger.warn("[generations] failed to resolve output references", { userId, type, error });
      return [];
    });
}

// Only a matching provider output can supply a duration for billing. Input metadata is caller-controlled.
export async function referenceVideoSeconds(userId: string, content: GenerationContentBlock[]) {
  const videos = content.filter((block) => block.type === "video");
  const source = videos[0]?.source;
  if (videos.length !== 1 || source?.type !== "url") return;
  const [row] = await recentOutputs(userId, "video", new Set([source.url]));
  if (!Array.isArray(row?.output)) return;
  const video = (row.output as GenerationContentBlock[]).find((block) =>
    block.type === "video" && block.source.type === "url" && block.source.url === source.url);
  const seconds = video?.meta?.duration;
  return typeof seconds === "number" ? seconds : undefined;
}

export async function resolveOutputReferences(
  userId: string,
  content: GenerationContentBlock[],
): Promise<GenerationContentBlock[]> {
  const urls = new Set(content.flatMap((block) => unresolvedModelUrl(block) ?? []));
  if (urls.size === 0) return content;

  const rows = await recentOutputs(userId, "3d", urls);
  const metaByUrl = outputMetaByUrl(rows.map((row) => row.output), urls);
  if (metaByUrl.size === 0) return content;

  return content.map((block) => {
    const url = unresolvedModelUrl(block);
    const meta = url ? metaByUrl.get(url) : undefined;
    return meta ? { ...block, meta: { ...meta, ...block.meta } } : block;
  });
}
