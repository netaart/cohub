import type {
  Api,
  Credential,
  CredentialInfo,
  CredentialStore,
  Model,
  OAuthAuth,
  OAuthCredential,
} from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import type { ModelDef, ModelsConfig, ProviderConfig, ThinkingLevelMap } from "@cohub/infra/config-runtime/models";
import {
  BYOK_PROVIDER_KINDS,
  type ByokDiscoveredModel,
  type ByokModel,
  type ByokProviderKind,
  type ByokProviderKindInfo,
} from "@cohub/protocol";
import type { ByokAuthSource } from "../pi-models-adapter.js";
import {
  CODEX_BASE_URL,
  CODEX_HEADERS,
  codexOAuth,
  completeCodexAuthorization,
  createCodexAuthorization,
  describeCodexCredential,
  discoverCodexModels,
  runCodexDeviceLogin,
} from "./codex.js";

export type { OAuthCredential } from "@earendil-works/pi-ai";
export { ByokCallbackError, ByokRefreshError, findCause, type ByokRefreshOutcome } from "./errors.js";

/** What a sign-in link needs kept until the user submits the address it redirected to. */
export type ByokAuthorization = { url: string; state: string; verifier: string };

type ByokKindDefinition = {
  info: ByokProviderKindInfo;
  /** pi's catalog: request settings for the models pi knows how to call. */
  catalog: () => readonly Model<Api>[];
  baseUrl: string;
  /** Sent with every model request. */
  headers: Record<string, string>;
  oauth: OAuthAuth;
  describe(credential: OAuthCredential): { account: string | null; plan: string | null };
  discoverModels(credential: OAuthCredential, signal?: AbortSignal): Promise<ByokDiscoveredModel[]>;
  deviceLogin(input: {
    signal: AbortSignal;
    onDeviceCode(code: { userCode: string; verificationUri: string; expiresAt: Date }): void;
  }): Promise<OAuthCredential>;
  createAuthorization(): ByokAuthorization;
  completeAuthorization(callbackUrl: string, authorization: ByokAuthorization, signal?: AbortSignal): Promise<OAuthCredential>;
};

function once<T>(create: () => T): () => T {
  let value: T | undefined;
  return () => {
    value ??= create();
    return value;
  };
}

const KINDS: Record<ByokProviderKind, ByokKindDefinition> = {
  "openai-codex": {
    info: { kind: "openai-codex", label: "ChatGPT (Codex)", defaultName: "codex" },
    catalog: once(() => openaiCodexProvider().getModels()),
    baseUrl: CODEX_BASE_URL,
    headers: CODEX_HEADERS,
    oauth: codexOAuth,
    describe: describeCodexCredential,
    discoverModels: discoverCodexModels,
    deviceLogin: runCodexDeviceLogin,
    createAuthorization: createCodexAuthorization,
    completeAuthorization: completeCodexAuthorization,
  },
};

export function listByokKinds(): ByokProviderKindInfo[] {
  return BYOK_PROVIDER_KINDS.map((kind) => KINDS[kind].info);
}

export function byokOAuth(kind: ByokProviderKind): OAuthAuth {
  return KINDS[kind].oauth;
}

export function describeByokCredential(kind: ByokProviderKind, credential: OAuthCredential) {
  return KINDS[kind].describe(credential);
}

/** The models the account offers, discovered from the provider. */
export function discoverByokModels(kind: ByokProviderKind, credential: OAuthCredential, signal?: AbortSignal) {
  return KINDS[kind].discoverModels(credential, signal);
}

/** Sign in with a device code. */
export function runByokDeviceLogin(kind: ByokProviderKind, input: Parameters<ByokKindDefinition["deviceLogin"]>[0]) {
  return KINDS[kind].deviceLogin(input);
}

/** Start a sign-in link. */
export function createByokAuthorization(kind: ByokProviderKind): ByokAuthorization {
  return KINDS[kind].createAuthorization();
}

/** Finish a sign-in link; throws `ByokCallbackError` for an address the user can correct. */
export function completeByokAuthorization(kind: ByokProviderKind, callbackUrl: string, authorization: ByokAuthorization, signal?: AbortSignal) {
  return KINDS[kind].completeAuthorization(callbackUrl, authorization, signal);
}

const PI_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];
const isPiThinkingLevel = (value: string | null): value is PiThinkingLevel =>
  (PI_THINKING_LEVELS as readonly (string | null)[]).includes(value);

/** pi's thinking levels mapped onto the efforts a model accepts; unsupported levels are `null`. */
function thinkingLevelMap(efforts: readonly string[]): ThinkingLevelMap {
  const map: ThinkingLevelMap = {};
  for (const level of PI_THINKING_LEVELS) {
    if (efforts.includes(level)) map[level] = level;
    else map[level] = level === "minimal" && efforts[0] ? efforts[0] : null;
  }
  return map;
}

function catalogModelDef(model: Model<Api>): ModelDef {
  return {
    id: model.id,
    name: model.name,
    api: model.api,
    baseUrl: model.baseUrl,
    reasoning: model.reasoning,
    input: [...model.input],
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    ...(model.thinkingLevelMap ? { thinkingLevelMap: { ...model.thinkingLevelMap } } : {}),
    ...(model.compat ? { compat: model.compat } : {}),
  };
}

/**
 * The provider's models: the account's discovered models, with pi's request
 * settings where pi knows the model and settings derived from discovery where
 * it does not yet. Before the first discovery, pi's catalog.
 */
function byokModelDefs(kind: ByokProviderKind, discovered: readonly ByokDiscoveredModel[] | null | undefined): ModelDef[] {
  const catalog = KINDS[kind].catalog();
  if (!discovered) return catalog.map(catalogModelDef);
  const template = catalog[0];
  return discovered.flatMap((model): ModelDef[] => {
    const known = catalog.find((item) => item.id === model.id);
    const defaultThinkingLevel = isPiThinkingLevel(model.defaultReasoningEffort) ? { defaultThinkingLevel: model.defaultReasoningEffort } : {};
    if (known) return [{ ...catalogModelDef(known), name: model.name, ...defaultThinkingLevel }];
    if (!template) return [];
    return [{
      ...catalogModelDef(template),
      id: model.id,
      name: model.name,
      input: [...model.input],
      contextWindow: model.contextWindow,
      reasoning: model.reasoningEfforts.length > 0,
      thinkingLevelMap: thinkingLevelMap(model.reasoningEfforts),
      ...defaultThinkingLevel,
    }];
  });
}

export function byokModels(kind: ByokProviderKind, discovered: readonly ByokDiscoveredModel[] | null | undefined): ByokModel[] {
  return byokModelDefs(kind, discovered).map((model) => ({ id: model.id, name: model.name ?? model.id }));
}

/**
 * A BYOK provider as one user sees it: their own (`name`), or one shared with
 * them (`<owner username>/<name>`, with `granteeId` set to the user).
 * Also the runtime-only marker on its provider config.
 */
export type ByokRuntimeProvider = {
  id: string;
  kind: ByokProviderKind;
  name: string;
  granteeId?: string;
  models?: ByokDiscoveredModel[] | null;
};

export function getByokProviderRef(config: ProviderConfig | undefined): ByokRuntimeProvider | undefined {
  const ref = config?.byok as ByokRuntimeProvider | undefined;
  return ref && typeof ref.id === "string" ? ref : undefined;
}

function byokProviderConfig(ref: ByokRuntimeProvider): ProviderConfig {
  const kind = KINDS[ref.kind];
  const models = byokModelDefs(ref.kind, ref.models).map((model): ModelDef => ({
    ...model,
    // Subscription usage has no per-token price.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    credential: "user",
  }));
  const { models: _models, ...marker } = ref;
  return { baseUrl: kind.baseUrl, headers: { ...kind.headers }, models, byok: marker };
}

/**
 * Add BYOK providers to a resolved catalog. A BYOK provider replaces a user
 * models.json provider of the same name but never a platform provider.
 */
export function withByokProviders(
  config: ModelsConfig,
  input: { platform: ModelsConfig | null | undefined; providers: readonly ByokRuntimeProvider[] },
): ModelsConfig {
  if (input.providers.length === 0) return config;
  const platformNames = new Set(Object.keys(input.platform?.providers ?? {}));
  const providers = { ...config.providers };
  for (const provider of input.providers) {
    if (platformNames.has(provider.name)) continue;
    providers[provider.name] = byokProviderConfig(provider);
  }
  return { providers };
}

/** A BYOK provider that cannot serve requests right now; retrying does not help. */
export class ByokUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ByokUnavailableError";
  }

  static signInRequired(provider: Pick<ByokRuntimeProvider, "name" | "granteeId">) {
    return new ByokUnavailableError(provider.granteeId
      ? `BYOK provider "${provider.name}" needs its owner to sign in again`
      : `BYOK provider "${provider.name}" needs to sign in again in Settings → BYOK`);
  }

  static revoked(provider: Pick<ByokRuntimeProvider, "name">) {
    return new ByokUnavailableError(`BYOK provider "${provider.name}" is no longer shared with you`);
  }

  static coolingDown(provider: Pick<ByokRuntimeProvider, "name">, until: Date) {
    const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
    return new ByokUnavailableError(`BYOK provider "${provider.name}" reached its usage limit; try again in ~${minutes} min`);
  }
}

/** Sealed credential storage. Every call checks that the reader still owns or is granted the provider. */
export type ByokVault = {
  /** Throws `ByokUnavailableError` when the provider is revoked, cooling down or needs a new sign-in. */
  read(provider: ByokRuntimeProvider): Promise<OAuthCredential | undefined>;
  /**
   * Serialized across processes by a refresh claim stored before `fn` runs, so a
   * refresh token is sent at most once. When `fn` fails with a `ByokRefreshError`
   * whose outcome is `rejected` or `unknown`, or a claim is left behind, the
   * provider needs a new sign-in.
   */
  modify(provider: ByokRuntimeProvider, fn: (current: OAuthCredential) => Promise<OAuthCredential | undefined>): Promise<OAuthCredential | undefined>;
  setCooldown(provider: ByokRuntimeProvider, until: Date): Promise<void>;
};

/** Expose a user's BYOK providers to pi as a credential store keyed by provider name. */
export function createByokCredentialStore(vault: ByokVault, providers: ReadonlyMap<string, ByokRuntimeProvider>): CredentialStore {
  return {
    async read(name) {
      const provider = providers.get(name);
      return provider ? vault.read(provider) : undefined;
    },
    async list() {
      return [...providers.keys()].map((providerId): CredentialInfo => ({ providerId, type: "oauth" }));
    },
    async modify(name, fn) {
      const provider = providers.get(name);
      if (!provider) return undefined;
      return vault.modify(provider, async (current) => {
        const next: Credential | undefined = await fn(current);
        return next?.type === "oauth" ? next : undefined;
      });
    },
    async delete() {
      throw new Error("BYOK providers are removed from Settings → BYOK");
    },
  };
}

const USAGE_LIMIT = /usage limit/i;
const USAGE_LIMIT_RESET_MINUTES = /~\s*(\d+)\s*min/i;
const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000;

/** When a provider error reports a reached subscription usage limit, the time it resets. */
export function usageLimitResetAt(errorMessage: string | undefined, now = Date.now()): Date | null {
  if (!errorMessage || !USAGE_LIMIT.test(errorMessage)) return null;
  const minutes = Number(errorMessage.match(USAGE_LIMIT_RESET_MINUTES)?.[1]);
  return new Date(now + (Number.isFinite(minutes) && minutes > 0 ? (minutes + 1) * 60_000 : DEFAULT_COOLDOWN_MS));
}

/** Auth for the BYOK providers in a merged catalog, or undefined when it has none. */
export function createByokAuthSource(config: ModelsConfig, vault: ByokVault | undefined): ByokAuthSource | undefined {
  const refs = new Map<string, ByokRuntimeProvider>();
  for (const [name, provider] of Object.entries(config.providers)) {
    const ref = getByokProviderRef(provider);
    if (ref) refs.set(name, ref);
  }
  if (refs.size === 0 || !vault) return undefined;
  return {
    credentials: createByokCredentialStore(vault, refs),
    oauth: (name) => {
      const ref = refs.get(name);
      return ref ? byokOAuth(ref.kind) : undefined;
    },
    reportUsageLimit: (name, until) => {
      const ref = refs.get(name);
      if (ref) void vault.setCooldown(ref, until).catch(() => undefined);
    },
  };
}

/** Refresh one provider's token when it expires within `minValidityMs`. */
export async function refreshByokProvider(
  vault: ByokVault,
  provider: ByokRuntimeProvider,
  minValidityMs: number,
): Promise<boolean> {
  const oauth = byokOAuth(provider.kind);
  const store = createByokCredentialStore(vault, new Map([[provider.name, provider]]));
  let refreshed = false;
  await store.modify(provider.name, async (current) => {
    if (current?.type !== "oauth" || current.expires - Date.now() > minValidityMs) return undefined;
    refreshed = true;
    return oauth.refresh(current, AbortSignal.timeout(30_000));
  });
  return refreshed;
}
