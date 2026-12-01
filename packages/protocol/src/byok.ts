/** Provider kinds a user can connect with their own subscription. */
export const BYOK_PROVIDER_KINDS = ["openai-codex"] as const;
export type ByokProviderKind = (typeof BYOK_PROVIDER_KINDS)[number];

export const isByokProviderKind = (value: unknown): value is ByokProviderKind =>
  typeof value === "string" && (BYOK_PROVIDER_KINDS as readonly string[]).includes(value);

/** Lowercase letters, digits and dashes; becomes the provider name in model selection. */
export const BYOK_PROVIDER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export type ByokProviderStatus = "active" | "needs_reauth";

/** Usage totals are reported over this many days. */
export const BYOK_USAGE_WINDOW_DAYS = 30;

export type ByokUser = {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
};

export type ByokModel = { id: string; name: string };

/** A model the provider account offers, as discovered from the provider. */
export type ByokDiscoveredModel = {
  id: string;
  name: string;
  contextWindow: number;
  input: Array<"text" | "image">;
  /** Reasoning efforts the model accepts, e.g. `low` … `max`; empty when it does not reason. */
  reasoningEfforts: string[];
  defaultReasoningEffort: string | null;
};

export type ByokUsage = {
  user: ByokUser;
  requests: number;
  totalTokens: number;
};

export type ByokGrant = {
  user: ByokUser;
  createdAt: string;
};

/** A provider the user connected. `usage` covers everyone using it, the owner included. */
export type ByokProvider = {
  name: string;
  kind: ByokProviderKind;
  account: string | null;
  plan: string | null;
  status: ByokProviderStatus;
  error: string | null;
  /** Set while the subscription's usage limit is reached; requests fail until then. */
  cooldownUntil: string | null;
  models: ByokModel[];
  grants: ByokGrant[];
  usage: ByokUsage[];
  createdAt: string;
  updatedAt: string;
};

/** A provider another user shared, selectable as `<owner username>/<name>`. */
export type ByokSharedProvider = {
  name: string;
  kind: ByokProviderKind;
  owner: ByokUser;
  plan: string | null;
  status: ByokProviderStatus;
  cooldownUntil: string | null;
  models: ByokModel[];
  sharedAt: string;
};

export type ByokProviderKindInfo = {
  kind: ByokProviderKind;
  label: string;
  defaultName: string;
};

export type ByokProviders = {
  providers: ByokProvider[];
  shared: ByokSharedProvider[];
};

export type ByokProvidersResponse = ByokProviders & {
  kinds: ByokProviderKindInfo[];
};

/**
 * `device`: the user enters a code on the provider's site (default).
 * `callback`: the user signs in through a link and pastes back the address the
 * provider redirected to, for accounts that can't use device codes.
 */
export const BYOK_LOGIN_METHODS = ["device", "callback"] as const;
export type ByokLoginMethod = (typeof BYOK_LOGIN_METHODS)[number];

export type ByokLoginInput = {
  kind: ByokProviderKind;
  name: string;
  method?: ByokLoginMethod;
};

export type ByokLoginState = "starting" | "waiting" | "completed" | "failed" | "cancelled";

/**
 * One sign-in attempt. With `device`, the user approves `userCode` at
 * `verificationUri`. With `callback`, the user opens `authorizationUrl` and
 * submits the address it redirects to.
 */
export type ByokLogin = {
  id: string;
  kind: ByokProviderKind;
  name: string;
  method: ByokLoginMethod;
  state: ByokLoginState;
  userCode: string | null;
  verificationUri: string | null;
  authorizationUrl: string | null;
  expiresAt: string;
  error: string | null;
  provider: ByokProvider | null;
};
