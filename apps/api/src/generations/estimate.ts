import { createLogger } from "@cohub/infra/logging";
import type { GenerationEstimateContentBlock } from "@cohub/protocol/generation";
import {
  createGenerationClient,
  resolveGenerationOperation,
  type GenerationContentBlock,
  type GenerationModelDeclaration,
} from "@neta-art/generation";
import { config } from "../config.js";

const ESTIMATE_TIMEOUT_MS = 3_000;
const PLACEHOLDER_PROMPT = "estimate";
const PLACEHOLDER_BASE64 = "AA==";

const logger = createLogger({ serviceName: "cohub-api" });

export type GenerationEstimateInput = {
  declaration: GenerationModelDeclaration;
  content: readonly GenerationEstimateContentBlock[];
  parameters?: Record<string, unknown>;
  meta?: Record<string, unknown>;
};

export type GenerationEstimate = () => Promise<number | null>;

export function createGenerationEstimate(input: GenerationEstimateInput): GenerationEstimate {
  let pending: Promise<number | null> | undefined;
  return () => (pending ??= estimateGenerationUsd(input));
}

export async function estimateGenerationUsd(input: GenerationEstimateInput): Promise<number | null> {
  const model = input.declaration.model;
  if (!config.generationApiKey) return null;
  const client = createGenerationClient({
    models: [input.declaration],
    includeBuiltinModels: false,
    apiKey: config.generationApiKey,
    ...(config.generationBaseUrl ? { baseUrl: config.generationBaseUrl } : {}),
    fetch: (url, init) => fetch(url, { ...init, signal: timeoutSignal(init?.signal) }),
  });
  try {
    const { amount } = await client.estimateCost({
      model,
      content: estimateContent(input.declaration, input.content, input.parameters),
      parameters: input.parameters,
      meta: input.meta,
    });
    return Number.isFinite(amount) && amount > 0 ? amount : null;
  } catch (error) {
    logger.warn("[generations] cost estimate unavailable", { model, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

const timeoutSignal = (signal: AbortSignal | null | undefined) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(ESTIMATE_TIMEOUT_MS)]) : AbortSignal.timeout(ESTIMATE_TIMEOUT_MS);

// Pricing reads the request's shape, not its media or prompt, so both are replaced with placeholders.
export function estimateContent(
  declaration: GenerationModelDeclaration,
  content: readonly GenerationEstimateContentBlock[],
  parameters: Record<string, unknown> | undefined,
): GenerationContentBlock[] {
  const blocks = content.flatMap((block): GenerationContentBlock[] => {
    if (block.type === "text") return block.text.trim() ? [block] : [];
    const source = "source" in block ? block.source : undefined;
    if (!source) return [{ ...block, source: { type: "url", url: `https://estimate.invalid/${block.type}` } } as GenerationContentBlock];
    if (source.type === "base64") return [{ ...block, source: { ...source, data: PLACEHOLDER_BASE64 } } as GenerationContentBlock];
    return [block as GenerationContentBlock];
  });
  return blocks.some((block) => block.type === "text") || !acceptsText(declaration, parameters)
    ? blocks
    : [...blocks, { type: "text", text: PLACEHOLDER_PROMPT }];
}

function acceptsText(declaration: GenerationModelDeclaration, parameters: Record<string, unknown> | undefined) {
  try {
    return resolveGenerationOperation(declaration, parameters).content.input.some((spec) => spec.type === "text");
  } catch {
    return false;
  }
}
