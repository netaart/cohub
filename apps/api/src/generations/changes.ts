import { createHash } from "node:crypto";
import type { GenerationHookInput } from "@cohub/protocol";
import type { GenerationContentBlock } from "@cohub/protocol/generation";
import { createGenerationTaskRequestSchema } from "./schema.js";

const changesSchema = createGenerationTaskRequestSchema.pick({ model: true, parameters: true, meta: true, count: true, content: true }).partial().strict();
const hash = (data: string) => createHash("sha256").update(data).digest("hex");

export const hookContent = (content: GenerationContentBlock[]): GenerationHookInput["request"]["content"] => content.map(block => {
  if (block.type === "text") return block;
  const source = block.source;
  return { ...block, source: source.type === "url" ? source : { type: "base64", mediaType: source.mediaType, sha256: hash(source.data) } };
});

function merge(current?: Record<string, unknown>, patch?: Record<string, unknown>) {
  if (!patch) return current;
  const next = { ...current, ...patch };
  for (const key of Object.keys(patch)) if (patch[key] === null) delete next[key];
  return next;
}

export function applyGenerationChanges(current: {
  model: string; parameters: Record<string, unknown>; meta?: Record<string, unknown>; content: GenerationContentBlock[]; count: number;
}, value: unknown) {
  let patch = value;
  if (value && typeof value === "object" && "content" in value && Array.isArray(value.content)) {
    // Each input occurrence can be reused once; tiny references must not multiply large payloads.
    const sources = new Map<string, string[]>();
    for (const block of current.content) {
      if (block.type === "text" || block.source.type !== "base64") continue;
      const { data, mediaType } = block.source;
      const key = `${hash(data)}:${mediaType}`;
      const copies = sources.get(key) ?? [];
      copies.push(data);
      sources.set(key, copies);
    }
    patch = { ...value, content: value.content.map(block => {
      const source = block?.source;
      if (source?.type !== "base64" || !source.sha256) return block;
      const data = sources.get(`${source.sha256}:${source.mediaType}`)?.pop();
      if (!data) throw new Error("Unknown or repeated inline media reference");
      return { ...block, source: { type: "base64", mediaType: source.mediaType, data } };
    }) };
  }
  const changes = changesSchema.parse(patch);
  const model = changes.model ?? current.model;
  const same = model === current.model;
  return {
    model,
    count: changes.count ?? current.count,
    content: changes.content ?? current.content,
    parameters: merge(same ? current.parameters : undefined, changes.parameters),
    meta: merge(same ? current.meta : undefined, changes.meta),
  };
}
