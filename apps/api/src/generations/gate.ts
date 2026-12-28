import { resolveGenerationUsageType } from "@cohub/billing";
import { createHash } from "node:crypto";
import { AskError, canonicalJson, consumeGenerationPermits, findGenerationPermits, releaseGenerationPermits, spendRefusedPermits } from "@cohub/core/asks";
import type { PromptEnv } from "@cohub/core/sessions";
import type { Ask } from "@cohub/protocol";
import { assertGenerationRequestAllowedByPolicy, type GenerationPolicy, type GenerationContentBlock } from "@cohub/protocol/generation";
import type { RequestSource } from "@cohub/protocol/provenance";
import { createLogger } from "@cohub/infra/logging";
import { askService } from "../asks.js";
import { db } from "../db/index.js";
import { generationReserveUsd, quoteGeneration } from "../generation-billing.js";
import { generationHooks } from "../prompt-hooks.js";
import { createGenerationEstimate, type GenerationEstimate } from "./estimate.js";
import { loadGenerationDeclaration } from "./declarations.js";
import { resolveGenerationRequestParameters } from "./schema.js";
import { resolveOutputReferences } from "./output-references.js";
import { applyGenerationChanges, hookContent } from "./changes.js";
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
  meta?: Record<string, unknown>;
  provider: string | null;
  usageType: string;
  parameters: Record<string, unknown>;
  content: GenerationContentBlock[];
  count: number;
  estimate: GenerationEstimate;
  requestSource: RequestSource | null;
  caller: { turnId: string; toolCallId: string | null; reachable: boolean; env: PromptEnv; policy?: GenerationPolicy | null } | null;
  openSession?: () => Promise<void>;
};

const logger = createLogger({ serviceName: "cohub-api" });

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function revise(input: GenerationGateInput, patch: unknown) {
  const next = applyGenerationChanges(input, patch);
  const declaration = await loadGenerationDeclaration(input.userId, next.model);
  if (!declaration) throw new Error("Model unavailable");
  if (next.content !== input.content) next.content = await resolveOutputReferences(input.userId, next.content);
  const parameters = resolveGenerationRequestParameters(declaration, next) ?? {};
  assertGenerationRequestAllowedByPolicy({ policy: input.caller?.policy ?? null, model: next.model, parameters });
  const estimate = createGenerationEstimate({ declaration, content: next.content, parameters, meta: next.meta });
  return { ...next, parameters, estimate, declaration, provider: declaration.adapter?.type ?? null, usageType: resolveGenerationUsageType(declaration.category) };
}

export type GenerationPermit = { askIds: string[]; by: string } | null;

export type GenerationPass = {
  effective?: Awaited<ReturnType<typeof revise>>;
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
  let original = "";
  const pass: GenerationPass = { permit: null, quoteUsd: null };
  const prices = new Map<string, number | null>();
  let finalPermits: Awaited<ReturnType<typeof findGenerationPermits>> | undefined;
  let spend: ReturnType<typeof readTurnSpend> | undefined;
  let media: ReturnType<typeof hookContent> | undefined;
  let quoteUsd: number | null = null;
  const outcome = await generationHooks.run({
    context: { spaceId: input.spaceId, sessionId, turnId: input.caller?.turnId ?? null, userId: input.userId, source: input.requestSource?.via ?? "api", canAsk: input.caller?.reachable ?? true, env: input.caller?.env ?? {} },
    prepare: async (changes) => {
      if (changes !== undefined) {
        pass.effective = await revise(input, changes);
        if (input.content !== pass.effective.content) media = undefined;
        input = { ...input, ...pass.effective };
      }
      media ??= hookContent(input.content);
      const request = { model: input.model, parameters: input.parameters, count: input.count, content: media, meta: input.meta };
      const current = sha256(canonicalJson({ userId: input.userId, ...request }));
      original ||= current;
      digest = original === current ? original : sha256(original + current);
      if (input.caller) spend ??= readTurnSpend(db, input.caller.turnId);
      const [quote, turn, permits] = await Promise.all([
        quoteGate(input),
        spend ?? null,
        findGenerationPermits(db, { sessionId, digest }),
      ]);
      finalPermits = permits;
      for (const permit of permits.values()) prices.set(permit.ask.id, permit.quoteUsd);
      quoteUsd = quote;
      const answers = new Map([...permits].flatMap(([path, permit]) =>
        permit.quoteUsd === null || (quote !== null && quote <= permit.quoteUsd) ? [[path, permit.ask] as const] : []));
      return { request, quoteUsd: quote, turn, answers };
    },
  });
  if (!outcome) return { permit: null, quoteUsd: null };
  const refuse = async (reason: string, askId?: string | null): Promise<never> => {
    const askIds = askId ? [...outcome.permitAskIds, askId] : outcome.permitAskIds;
    await spendRefusedPermits(db, { sessionId, askIds, by: outcome.taskRunId });
    throw new GenerationGateError(403, "generation_blocked", reason);
  };
  if (outcome.blocked) return refuse(outcome.blocked.reason, outcome.blocked.askId);
  if (pass.effective && !outcome.asked && outcome.permitAskIds.some(id => {
    const price = prices.get(id);
    return price != null && (quoteUsd === null || quoteUsd > price);
  })) {
    const path = "internal:changed-quote";
    const prior = finalPermits?.get(path);
    if (quoteUsd == null || input.caller?.reachable === false) return refuse("Cannot confirm the new generation price");
    if (prior?.quoteUsd != null && prior.quoteUsd >= quoteUsd) {
      const answer = prior.ask.answers.confirm;
      if (answer?.type !== "noul" || !answer.noul) {
        return refuse("Generation declined", prior.ask.id);
      }
      outcome.permitAskIds.push(prior.ask.id);
    } else {
      const instructions = `${input.model} × ${input.count} · $${quoteUsd}?`;
      outcome.asked = { path, scope: "platform", data: null, ask: { questions: { confirm: { type: "noul", instructions } } } };
    }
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
      gate: { path, scope, digest, quoteUsd, data, change: outcome.asked.change },
    }).catch((error: unknown) => {
      if (error instanceof AskError && error.status === 429) throw new GenerationGateError(429, "too_many_asks", error.message);
      throw error;
    });
    throw new GenerationGateError(409, "generation_needs_confirmation", ask.title ?? "This generation needs the person's confirmation", created);
  }
  if (!outcome.permitAskIds.length) return { ...pass, quoteUsd, commitState: outcome.commitState };
  const permit = { askIds: outcome.permitAskIds, by: outcome.taskRunId };
  if (!await consumeGenerationPermits(db, permit)) {
    throw new GenerationGateError(409, "generation_permit_used", "This confirmation was already used by another run; submit the request again");
  }
  return { ...pass, permit, quoteUsd, commitState: outcome.commitState };
}

export const releaseGenerationGate = async (permit: GenerationPermit) => {
  if (!permit) return;
  await releaseGenerationPermits(db, permit).catch((error: unknown) => logger.error("[generations] failed to give back a confirmation", { ...permit, error }));
};
