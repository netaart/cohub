import { createHash } from "node:crypto";
import { AskError, canonicalJson, consumeGenerationPermits, findGenerationPermits, releaseGenerationPermits, spendRefusedPermits } from "@cohub/core/asks";
import type { PromptEnv } from "@cohub/core/sessions";
import type { Ask } from "@cohub/protocol";
import type { GenerationContentBlock } from "@cohub/protocol/generation";
import type { RequestSource } from "@cohub/protocol/provenance";
import { createLogger } from "@cohub/infra/logging";
import { askService } from "../asks.js";
import { db } from "../db/index.js";
import { generationReserveUsd, quoteGeneration } from "../generation-billing.js";
import { generationHooks } from "../prompt-hooks.js";
import type { GenerationEstimate } from "./estimate.js";
import { readTurnSpend } from "./turn-spend.js";

export class GenerationGateError extends Error {
  constructor(readonly status: 403 | 409 | 429, readonly code: "generation_blocked" | "generation_needs_confirmation" | "generation_permit_used" | "too_many_asks", message: string, readonly ask?: Ask) {
    super(message);
    this.name = "GenerationGateError";
  }
}

export type GenerationGateInput = {
  userId: string;
  spaceId: string;
  sessionId: string | null;
  model: string;
  provider: string | null;
  usageType: string;
  parameters: Record<string, unknown>;
  content: GenerationContentBlock[];
  count: number;
  estimate: GenerationEstimate;
  requestSource: RequestSource | null;
  caller: { turnId: string; toolCallId: string | null; reachable: boolean; env: PromptEnv } | null;
  openSession?: () => Promise<void>;
};

const logger = createLogger({ serviceName: "cohub-api" });

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const hookContent = (content: GenerationContentBlock[]) => content.map((block) => block.type !== "text" && block.source.type === "base64"
  ? { ...block, source: { type: "base64", mediaType: block.source.mediaType, sha256: sha256(block.source.data) } }
  : block);

export type GenerationPermit = { askIds: string[]; by: string } | null;

export type GenerationPass = {
  permit: GenerationPermit;
  commitState?: () => Promise<void>;
  /** The quote for all runs; null when no hook looked at the request or it has no price. */
  quoteUsd: number | null;
};

async function quoteGate(input: GenerationGateInput): Promise<number | null> {
  const officialUsd = (await input.estimate()) ?? (await generationReserveUsd(input.model));
  if (officialUsd === null) return null;
  const quote = await quoteGeneration({ ...input, officialUsd, withQuota: false });
  return quote.amountUsd;
}

export async function gateGeneration(input: GenerationGateInput): Promise<GenerationPass> {
  if (!input.sessionId) return { permit: null, quoteUsd: null };
  const sessionId = input.sessionId;
  let digest = "";
  let quoteUsd: number | null = null;
  const outcome = await generationHooks.run({
    context: { spaceId: input.spaceId, sessionId, turnId: input.caller?.turnId ?? null, userId: input.userId, source: input.requestSource?.via ?? "api", canAsk: input.caller?.reachable ?? true, env: input.caller?.env ?? {} },
    prepare: async () => {
      const request = { model: input.model, parameters: input.parameters, count: input.count, content: hookContent(input.content) };
      digest = sha256(canonicalJson({ userId: input.userId, ...request }));
      const [quote, turn, permits] = await Promise.all([
        quoteGate(input),
        input.caller ? readTurnSpend(db, input.caller.turnId) : null,
        findGenerationPermits(db, { sessionId, digest }),
      ]);
      quoteUsd = quote;
      const answers = new Map([...permits].flatMap(([path, permit]) =>
        permit.quoteUsd === null || (quote !== null && quote <= permit.quoteUsd) ? [[path, permit.ask] as const] : []));
      return { request, quoteUsd: quote, turn, answers };
    },
  });
  if (!outcome) return { permit: null, quoteUsd: null };
  if (outcome.blocked) {
    const { askId, path, reason } = outcome.blocked;
    if (askId) await spendRefusedPermits(db, { sessionId, digest, path, askId, by: outcome.taskRunId });
    throw new GenerationGateError(403, "generation_blocked", reason);
  }
  if (outcome.asked) {
    const { path, scope, ask, data } = outcome.asked;
    await input.openSession?.();
    const created = await askService.create({
      ...ask,
      spaceId: input.spaceId,
      sessionId,
      userId: input.userId,
      turnId: input.caller?.turnId ?? null,
      toolCallId: input.caller?.toolCallId ?? null,
      requestSource: input.requestSource,
      initiator: "automation",
      gate: { path, scope, digest, quoteUsd, data },
    }).catch((error: unknown) => {
      if (error instanceof AskError && error.status === 429) throw new GenerationGateError(429, "too_many_asks", error.message);
      throw error;
    });
    throw new GenerationGateError(409, "generation_needs_confirmation", ask.title ?? "This generation needs the person's confirmation", created);
  }
  if (!outcome.permitAskIds.length) return { permit: null, quoteUsd, commitState: outcome.commitState };
  const permit = { askIds: outcome.permitAskIds, by: outcome.taskRunId };
  if (!await consumeGenerationPermits(db, permit)) {
    throw new GenerationGateError(409, "generation_permit_used", "This confirmation was already used by another run; submit the request again");
  }
  return { permit, quoteUsd, commitState: outcome.commitState };
}

export const releaseGenerationGate = async (permit: GenerationPermit) => {
  if (!permit) return;
  await releaseGenerationPermits(db, permit).catch((error: unknown) => logger.error("[generations] failed to give back a confirmation", { ...permit, error }));
};
