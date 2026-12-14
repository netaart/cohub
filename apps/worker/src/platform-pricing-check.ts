import { findUnpricedModels, type ModelsConfig } from "@cohub/infra/config-runtime/models";
import { resolveModelTasksConfig, type ModelTasksConfigOverride } from "@cohub/infra/config-runtime/model-tasks";

/** Problems a platform config publish must surface: runtimes refuse platform models that have no price. */
export function platformPricingWarnings(input: {
  models: ModelsConfig | null | undefined;
  tasks: ModelTasksConfigOverride | null | undefined;
}): string[] {
  const warnings: string[] = [];
  const unpriced = findUnpricedModels(input.models);
  if (unpriced.length > 0) {
    const ids = unpriced.map(({ provider, id }) => `${provider}/${id}`).join(", ");
    warnings.push(`Models without cost.input and cost.output are unavailable: ${ids}`);
  }
  if (input.tasks) {
    try {
      resolveModelTasksConfig({ platformTasks: input.tasks, platformModels: input.models });
    } catch (error) {
      warnings.push(`Model tasks fall back or stay disabled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return warnings;
}
