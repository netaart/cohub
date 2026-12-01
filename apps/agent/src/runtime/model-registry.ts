import type { UsageCredential } from "@cohub/protocol/runtime";
import type { Api, Model } from "@earendil-works/pi-ai";
import { createByokAuthSource, getByokProviderRef, type ByokVault } from "@cohub/model-runtime/byok";
import type { ByokAuthSource } from "@cohub/model-runtime/pi-models-adapter";
import {
  DEFAULT_CONTEXT_WINDOW,
  mergeHeaders,
  mergeModelsConfigs,
  type ModelDef,
  type ModelRequestProfile,
  type ModelsConfig,
  type ModelThinkingLevel,
} from "@cohub/infra/config-runtime/models";

export type CohubModel<TApi extends Api = Api> = Model<TApi> & {
  defaultThinkingLevel?: ModelThinkingLevel;
  requestProfile?: ModelRequestProfile;
  imageUrlInput?: boolean;
  contextWindowLimit?: number;
  contextWindowSource?: ModelDef["contextWindowSource"];
  credential?: UsageCredential;
  byokProviderId?: string;
};

function finiteNumberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeModelCost(cost: ModelDef["cost"] | undefined): Model<Api>["cost"] {
  return {
    input: finiteNumberOrZero(cost?.input),
    output: finiteNumberOrZero(cost?.output),
    cacheRead: finiteNumberOrZero(cost?.cacheRead),
    cacheWrite: finiteNumberOrZero(cost?.cacheWrite),
  };
}

export class CohubModelRegistry {
  private models: CohubModel[] = [];
  private providerApiKeys = new Map<string, string>();
  private loadError: string | undefined;
  private readonly configs: ModelsConfig[];
  private readonly byokVault: ByokVault | undefined;
  byok: ByokAuthSource | undefined;

  constructor(input?: { configs?: Array<ModelsConfig | null | undefined>; byokVault?: ByokVault }) {
    this.configs = input?.configs?.filter((item): item is ModelsConfig => Boolean(item)) ?? [];
    this.byokVault = input?.byokVault;
    this.refresh();
  }

  refresh(): void {
    this.models = [];
    this.providerApiKeys.clear();
    this.loadError = undefined;

    const mergedConfig = mergeModelsConfigs(...this.configs);
    this.byok = createByokAuthSource(mergedConfig, this.byokVault);
    const mergedModels = new Map<string, CohubModel>();

    for (const [provider, providerConfig] of Object.entries(mergedConfig.providers)) {
      const apiKey = providerConfig.apiKey;
      if (apiKey) this.providerApiKeys.set(provider, apiKey);
      const byokProviderId = getByokProviderRef(providerConfig)?.id;

      for (const modelDef of providerConfig.models ?? []) {
        const api = modelDef.api ?? providerConfig.api;
        const baseUrl = modelDef.baseUrl ?? providerConfig.baseUrl;
        if (!api || !baseUrl || !modelDef.id) continue;
        mergedModels.set(`${provider}:${modelDef.id}`, {
          id: modelDef.id,
          name: modelDef.name ?? modelDef.id,
          api: api as Api,
          provider,
          baseUrl,
          reasoning: modelDef.reasoning ?? false,
          defaultThinkingLevel: modelDef.defaultThinkingLevel,
          thinkingLevelMap: modelDef.thinkingLevelMap,
          input: modelDef.input ?? ["text"],
          cost: normalizeModelCost(modelDef.cost),
          contextWindow: modelDef.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
          contextWindowLimit: modelDef.contextWindowLimit,
          contextWindowSource: modelDef.contextWindowSource,
          maxTokens: modelDef.maxTokens ?? 16384,
          requestProfile: modelDef.requestProfile ?? providerConfig.requestProfile,
          imageUrlInput: modelDef.imageUrlInput ?? providerConfig.imageUrlInput,
          headers: mergeHeaders(providerConfig.headers, modelDef.headers),
          compat: (modelDef.compat ?? providerConfig.compat) as Model<Api>["compat"],
          credential: modelDef.credential,
          byokProviderId,
        } as CohubModel);
      }
    }

    this.models = [...mergedModels.values()];
  }

  getAvailable(): CohubModel[] {
    return [...this.models];
  }

  find(provider: string, id: string): CohubModel | undefined {
    return this.models.find((model) => model.provider === provider && model.id === id);
  }

  getDefault(): CohubModel | undefined {
    return this.models[0];
  }

  getError(): string | undefined {
    return this.loadError;
  }

  getApiKey(provider: string): string | undefined {
    return this.providerApiKeys.get(provider);
  }

  /** Whether requests to `provider` carry credentials: an API key or a BYOK sign-in. */
  hasAuth(provider: string): boolean {
    return this.providerApiKeys.has(provider) || this.byok?.oauth(provider) !== undefined;
  }

  getHeaders(provider: string, modelId?: string): Record<string, string> | undefined {
    return modelId ? this.find(provider, modelId)?.headers : undefined;
  }
}
