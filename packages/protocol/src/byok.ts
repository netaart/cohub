/** Provider kinds a user can connect with their own subscription. */
export const BYOK_PROVIDER_KINDS = ["openai-codex"] as const;
export type ByokProviderKind = (typeof BYOK_PROVIDER_KINDS)[number];

export const isByokProviderKind = (value: unknown): value is ByokProviderKind =>
  typeof value === "string" && (BYOK_PROVIDER_KINDS as readonly string[]).includes(value);

/** Lowercase letters, digits and dashes; becomes the provider name in model selection. */
export const BYOK_PROVIDER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export type ByokProviderStatus = "active" | "needs_reauth";

export type ByokProvider = {
  name: string;
  kind: ByokProviderKind;
  account: string | null;
  plan: string | null;
  status: ByokProviderStatus;
  error: string | null;
  models: Array<{ id: string; name: string }>;
  createdAt: string;
  updatedAt: string;
};

export type ByokProviderKindInfo = {
  kind: ByokProviderKind;
  label: string;
  defaultName: string;
};

export type ByokProvidersResponse = {
  providers: ByokProvider[];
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
