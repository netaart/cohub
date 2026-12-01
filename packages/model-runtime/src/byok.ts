import type {
  Credential,
  CredentialInfo,
  CredentialStore,
  OAuthAuth,
  OAuthCredential,
  Provider,
} from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import type { ModelDef, ModelsConfig, ProviderConfig } from "@cohub/infra/config-runtime/models";
import {
  BYOK_PROVIDER_KINDS,
  type ByokProviderKind,
  type ByokProviderKindInfo,
} from "@cohub/protocol";
import type { ByokAuthSource } from "./pi-models-adapter.js";

export type { OAuthCredential } from "@earendil-works/pi-ai";

type ByokKindDefinition = {
  info: ByokProviderKindInfo;
  provider: () => Provider;
  /** The login option that works without a local callback server. */
  loginMethod: string;
  describe(credential: OAuthCredential): { account: string | null; plan: string | null };
};

const OPENAI_AUTH_CLAIM = "https://api.openai.com/auth";
const OPENAI_PROFILE_CLAIM = "https://api.openai.com/profile";

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return value && typeof value === "object" ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function claimString(claims: Record<string, unknown> | null, path: string, key: string): string | null {
  const group = claims?.[path];
  const value = group && typeof group === "object" ? (group as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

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
    provider: once(() => openaiCodexProvider()),
    loginMethod: "device_code",
    describe(credential) {
      const claims = decodeJwtPayload(credential.access);
      return {
        account: claimString(claims, OPENAI_PROFILE_CLAIM, "email"),
        plan: claimString(claims, OPENAI_AUTH_CLAIM, "chatgpt_plan_type"),
      };
    },
  },
};

export function listByokKinds(): ByokProviderKindInfo[] {
  return BYOK_PROVIDER_KINDS.map((kind) => KINDS[kind].info);
}

export function byokOAuth(kind: ByokProviderKind): OAuthAuth {
  const oauth = KINDS[kind].provider().auth.oauth;
  if (!oauth) throw new Error(`BYOK provider kind ${kind} has no OAuth sign-in`);
  return oauth;
}

export function describeByokCredential(kind: ByokProviderKind, credential: OAuthCredential) {
  return KINDS[kind].describe(credential);
}

export function byokModels(kind: ByokProviderKind): Array<{ id: string; name: string }> {
  return KINDS[kind].provider().getModels().map((model) => ({ id: model.id, name: model.name }));
}

/** Runtime-only marker on a provider config whose auth comes from a BYOK provider. */
export type ByokProviderRef = { id: string; kind: ByokProviderKind };

export function getByokProviderRef(config: ProviderConfig | undefined): ByokProviderRef | undefined {
  const ref = config?.byok as ByokProviderRef | undefined;
  return ref && typeof ref.id === "string" ? ref : undefined;
}

function byokProviderConfig(ref: ByokProviderRef): ProviderConfig {
  const provider = KINDS[ref.kind].provider();
  const models = provider.getModels().map((model): ModelDef => ({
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
    // Subscription usage has no per-token price.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    credential: "user",
  }));
  return { baseUrl: provider.baseUrl, models, byok: ref };
}

export type ByokRuntimeProvider = ByokProviderRef & { name: string };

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
    providers[provider.name] = byokProviderConfig({ id: provider.id, kind: provider.kind });
  }
  return { providers };
}

/** Sign in through the provider's device-code flow. */
export async function runByokLogin(
  kind: ByokProviderKind,
  input: {
    signal: AbortSignal;
    onDeviceCode(code: { userCode: string; verificationUri: string; expiresInSeconds?: number }): void;
  },
): Promise<OAuthCredential> {
  const definition = KINDS[kind];
  return byokOAuth(kind).login({
    signal: input.signal,
    async prompt(prompt) {
      if (prompt.type === "select" && prompt.options.some((option) => option.id === definition.loginMethod)) {
        return definition.loginMethod;
      }
      throw new Error(`Unsupported sign-in step for ${kind}: ${prompt.type}`);
    },
    notify(event) {
      if (event.type === "device_code") {
        input.onDeviceCode({
          userCode: event.userCode,
          verificationUri: event.verificationUri,
          expiresInSeconds: event.expiresInSeconds,
        });
      }
    },
  });
}

const TERMINAL_REFRESH_ERROR = /\bfailed \((?:400|401|403)\)|invalid_grant|invalid_client|refresh_token_(?:reused|expired|invalidated)|token_revoked/i;

/** A refresh failure that only a new sign-in can fix. Transient failures keep the credential. */
export function isTerminalRefreshError(error: unknown): boolean {
  return TERMINAL_REFRESH_ERROR.test(error instanceof Error ? error.message : String(error));
}

export class ByokSignInRequiredError extends Error {
  constructor(readonly providerName: string) {
    super(`BYOK provider "${providerName}" needs to sign in again in Settings → BYOK`);
    this.name = "ByokSignInRequiredError";
  }
}

/** Sealed credential storage, one row per BYOK provider. */
export type ByokVault = {
  /** Throws `ByokSignInRequiredError` when the provider needs a new sign-in. */
  read(id: string): Promise<OAuthCredential | undefined>;
  /** Serialized across processes; `fn` sees the current credential under the lock. */
  modify(id: string, fn: (current: OAuthCredential) => Promise<OAuthCredential | undefined>): Promise<OAuthCredential | undefined>;
  markSignInRequired(id: string, error: string): Promise<void>;
};

/** Expose a user's BYOK providers to pi as a credential store keyed by provider name. */
export function createByokCredentialStore(vault: ByokVault, providers: ReadonlyMap<string, ByokProviderRef>): CredentialStore {
  const idOf = (name: string) => providers.get(name)?.id;
  return {
    async read(name) {
      const id = idOf(name);
      return id ? vault.read(id) : undefined;
    },
    async list() {
      return [...providers.keys()].map((providerId): CredentialInfo => ({ providerId, type: "oauth" }));
    },
    async modify(name, fn) {
      const id = idOf(name);
      if (!id) return undefined;
      try {
        return await vault.modify(id, async (current) => {
          const next: Credential | undefined = await fn(current);
          return next?.type === "oauth" ? next : undefined;
        });
      } catch (error) {
        if (isTerminalRefreshError(error)) {
          await vault.markSignInRequired(id, error instanceof Error ? error.message : String(error));
        }
        throw error;
      }
    },
    async delete() {
      throw new Error("BYOK providers are removed from Settings → BYOK");
    },
  };
}

/** Auth for the BYOK providers in a merged catalog, or undefined when it has none. */
export function createByokAuthSource(config: ModelsConfig, vault: ByokVault | undefined): ByokAuthSource | undefined {
  const refs = new Map<string, ByokProviderRef>();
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
    return oauth.refresh(current, AbortSignal.timeout(15_000));
  });
  return refreshed;
}
