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

export type ByokLoginInput = {
  kind: ByokProviderKind;
  name: string;
};

export type ByokLoginState = "starting" | "waiting" | "completed" | "failed" | "cancelled";

/** One sign-in attempt. The user approves `userCode` at `verificationUri`. */
export type ByokLogin = {
  id: string;
  kind: ByokProviderKind;
  name: string;
  state: ByokLoginState;
  userCode: string | null;
  verificationUri: string | null;
  expiresAt: string;
  error: string | null;
  provider: ByokProvider | null;
};
