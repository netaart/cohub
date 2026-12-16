import { type Api, calculateCost, type Model, type Usage as PiUsage } from "@earendil-works/pi-ai";
import type { ModelCost, ModelsConfig } from "@cohub/infra/config-runtime/models";
import type { Usage } from "@cohub/protocol/core";

const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

function platformCost(platform: ModelsConfig | null | undefined, model: string): ModelCost | null {
  for (const provider of Object.values(platform?.providers ?? {})) {
    const cost = provider.models?.find((entry) => entry.id === model)?.cost;
    if (cost) return cost;
  }
  return null;
}

/**
 * A Local Harness's usage priced at the platform catalog's rate for the same model ID; it is never charged.
 * What the harness reported is never kept: a model without a platform price records tokens only.
 */
const withoutCost = ({ cost: _reported, ...tokens }: Usage): Usage => tokens;

export function priceLocalUsage(platform: ModelsConfig | null | undefined, model: string | null | undefined, usage: Usage | null | undefined): Usage | null {
  if (!usage) return null;
  const tokens = withoutCost(usage);
  const rates = model ? platformCost(platform, model) : null;
  if (!rates) return tokens;
  const priced: PiUsage = {
    input: count(tokens.input), output: count(tokens.output), cacheRead: count(tokens.cacheRead), cacheWrite: count(tokens.cacheWrite),
    totalTokens: count(tokens.totalTokens), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  const { input, output, cacheRead, cacheWrite, total } = calculateCost({ cost: { cacheRead: 0, cacheWrite: 0, ...rates } } as Model<Api>, priced);
  return { ...tokens, cost: { input, output, cacheRead, cacheWrite, total } };
}

type LocalRequest = { model: string; usage?: Usage | null; imageToText?: { usage: Usage | null } };

/** Request receipts carry the same usage as their messages, so they are priced the same way; image-to-text has no platform model to price it at. */
export function priceLocalRequests<T extends LocalRequest>(platform: ModelsConfig | null | undefined, requests: readonly T[]): T[] {
  return requests.map((request) => ({
    ...request,
    ...(request.usage ? { usage: priceLocalUsage(platform, request.model, request.usage) } : {}),
    ...(request.imageToText?.usage ? { imageToText: { ...request.imageToText, usage: withoutCost(request.imageToText.usage) } } : {}),
  }));
}
