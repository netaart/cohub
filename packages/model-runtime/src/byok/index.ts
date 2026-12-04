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
import type { ModelDef, ModelsConfig, ProviderConfig } from "@cohub/infra/config-runtime/models";
import {
  BYOK_PROVIDER_KINDS,
  type ByokModel,
  type ByokProviderKind,
  type ByokProviderKindInfo,
  type UsageLimits,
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
  readCodexLimits,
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
  /** IDs of the models the account offers, in the provider's order. */
  discoverModels(credential: OAuthCredential, signal?: AbortSignal): Promise<string[]>;
  readLimits(credential: OAuthCredential, signal?: AbortSignal): Promise<UsageLimits | null>;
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
    readLimits: readCodexLimits,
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

export function readByokLimits(kind: ByokProviderKind, credential: OAuthCredential, signal?: AbortSignal) {
  return KINDS[kind].readLimits(credential, signal);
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
 * The provider's models: pi's catalog entries for the models the account
 * offers, in the account's order. Models pi doesn't know yet are left out
 * until pi-ai adds them. None before the first discovery, which the worker retries.
 */
function byokModelDefs(kind: ByokProviderKind, discovered: readonly string[] | null | undefined): ModelDef[] {
  const catalog = KINDS[kind].catalog();
  return (discovered ?? []).flatMap((id) => catalog.find((model) => model.id === id) ?? []).map(catalogModelDef);
}

export function byokModels(kind: ByokProviderKind, discovered: readonly string[] | null | undefined): ByokModel[] {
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
  /** IDs of the models the account offers; `null` before the first discovery. */
  models?: string[] | null;
};

/**
 * Refs made by `withByokProviders` from server rows. A `byok` field that arrives
 * any other way, such as from a user's or a mod's models.json, is not one.
 */
const trustedRefs = new WeakSet<object>();

export function getByokProviderRef(config: ProviderConfig | undefined): ByokRuntimeProvider | undefined {
  const ref = config?.byok;
  return ref && typeof ref === "object" && trustedRefs.has(ref) ? ref as ByokRuntimeProvider : undefined;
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
  trustedRefs.add(marker);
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
  /**
   * Throws `ByokUnavailableError` when the provider is revoked or cooling down, or
   * needs a new sign-in and its access token is no longer usable.
   */
  read(provider: ByokRuntimeProvider, options?: { duringCooldown?: boolean }): Promise<OAuthCredential | undefined>;
  /**
   * Serialized across processes by a refresh claim stored before `fn` runs, so a
   * refresh token is sent at most once. When `fn` fails with a `ByokRefreshError`
   * whose outcome is `rejected` or `unknown`, or a claim is left behind, the
   * provider needs a new sign-in; only a rejection also stops its access token.
   */
  modify(provider: ByokRuntimeProvider, fn: (current: OAuthCredential) => Promise<OAuthCredential | undefined>): Promise<OAuthCredential | undefined>;
  setCooldown(provider: ByokRuntimeProvider, until: Date): Promise<void>;
  /** The provider answered HTTP 401 to `accessToken`: refresh once if possible, else stop using it. */
  rejectAccess(provider: ByokRuntimeProvider, accessToken: string): Promise<void>;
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

/** pi's text for a 429 whose body carried `resets_at`, which plain rate limiting doesn't. */
const USAGE_LIMIT_RESET = /usage limit\b.*\bTry again in ~\s*(\d+)\s*min/is;

/** When a provider error reports a reached subscription usage limit, the time it resets. */
export function usageLimitResetAt(errorMessage: string | undefined, now = Date.now()): Date | null {
  const minutes = Number(errorMessage?.match(USAGE_LIMIT_RESET)?.[1]);
  return Number.isFinite(minutes) && errorMessage ? new Date(now + (minutes + 1) * 60_000) : null;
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
    reportUnauthorized: (name, accessToken) => {
      const ref = refs.get(name);
      if (ref) void vault.rejectAccess(ref, accessToken).catch(() => undefined);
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
  let refreshed = false;
  let failure: unknown;
  await vault.modify(provider, async (current) => {
    if (current.expires - Date.now() > minValidityMs) return undefined;
    const next = await oauth.refresh(current, AbortSignal.timeout(30_000)).catch((error: unknown) => {
      failure = error;
      throw error;
    });
    refreshed = true;
    return next;
  });
  // The vault serves a still-valid token after an unknown outcome; the refresh itself still failed.
  if (failure) throw failure;
  return refreshed;
}
