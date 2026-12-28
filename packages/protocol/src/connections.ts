import { CHANNEL_PROVIDERS, type ChannelProvider } from "./gateway/index.js";
import type { ChannelConfig, ChannelHealth, ChannelHealthReasonCode, ChannelRuntimeState } from "./gateway/types.js";
import { mentionLabel } from "./notifications.js";
import { CONNECTION_HOOK_SOURCE } from "./space-hooks.js";

export const CONNECTOR_IDS = ["dingtalk_bot", "discord", "discord_bot", "feishu", "feishu_bot", "github", "google", "qq_bot", "slack_bot", "telegram_bot", "wechat"] as const;
export type ConnectorId = (typeof CONNECTOR_IDS)[number];

export const isConnectorId = (value: unknown): value is ConnectorId =>
  typeof value === "string" && (CONNECTOR_IDS as readonly string[]).includes(value);

/** Connectors the gateway can listen on, and the messaging platform each one speaks. */
export const CONNECTOR_CHANNELS = {
  dingtalk_bot: "dingtalk",
  discord_bot: "discord",
  feishu: "feishu",
  feishu_bot: "feishu",
  github: "github",
  qq_bot: "qq",
  slack_bot: "slack",
  telegram_bot: "telegram",
  wechat: "wechat",
} as const satisfies Partial<Record<ConnectorId, ChannelProvider | "github">>;
export type ChannelConnectorId = keyof typeof CONNECTOR_CHANNELS;

export const isChannelConnectorId = (value: unknown): value is ChannelConnectorId =>
  typeof value === "string" && Object.hasOwn(CONNECTOR_CHANNELS, value);

/**
 * What a Space can hear on each channel connector. `message` is a `connection.message` hook event; every other
 * type arrives as `connection.event`. Types mean the same thing on every connector that has them.
 */
export const CONNECTION_EVENT_TYPES = {
  dingtalk_bot: ["message"],
  discord_bot: ["message", "message.deleted", "reaction.added", "reaction.removed", "interaction", "command", "bot.added", "bot.removed", "member.joined", "member.left"],
  feishu: ["mail.received"],
  feishu_bot: [
    "message",
    "message.deleted",
    "reaction.added",
    "reaction.removed",
    "interaction",
    "bot.added",
    "bot.removed",
    "member.joined",
    "member.left",
    "direct.opened",
    "document.edited",
    "base.records_changed",
    "calendar.changed",
  ],
  github: [
    "pull_request.opened", "pull_request.updated", "pull_request.review_requested", "pull_request.closed", "pull_request.merged",
    "review.submitted", "review.commented", "issue.opened", "issue.labeled", "issue.commented", "ci.completed",
  ],
  qq_bot: ["message"],
  slack_bot: ["message", "message.deleted", "reaction.added", "reaction.removed", "interaction", "bot.added", "bot.removed", "member.joined", "member.left"],
  telegram_bot: ["message", "reaction.added", "reaction.removed", "interaction", "bot.added", "bot.removed", "member.joined", "member.left"],
  wechat: ["message"],
} as const satisfies Record<ChannelConnectorId, readonly string[]>;
export type ConnectionEventType<C extends ChannelConnectorId = ChannelConnectorId> = (typeof CONNECTION_EVENT_TYPES)[C][number];

export type ConnectionStatus = "active" | "needs_reauth";

export type ConnectorActionEffect = "read" | "write";

export type ConnectorActionFile = "upload" | "download";

export type ConnectorAction = {
  name: string;
  description: string;
  effect: ConnectorActionEffect;
  ownerOnly?: boolean;
  channelAllowed?: boolean;
  scopes: string[];
  input: Record<string, unknown>;
  file: ConnectorActionFile | null;
};

export type ConnectorEvent = {
  type: string;
  description: string;
  scopes: string[];
};

export type ConnectorAccessLevel = "read" | "write";

/** A part of the service a connection can use. `read` is null when it only writes, `write` is null when it only reads, and `write` includes `read`. */
export type ConnectorCapability = {
  id: string;
  read: string[] | null;
  write: string[] | null;
};

type CapabilityScopes = { readonly read: readonly string[] | null; readonly write: readonly string[] | null };

export const capabilityLevels = (capability: CapabilityScopes): ConnectorAccessLevel[] =>
  (["read", "write"] as const).filter((level) => capability[level] !== null);

export const capabilityScopes = (capability: CapabilityScopes, level: ConnectorAccessLevel): readonly string[] =>
  (level === "write" ? capability.write ?? capability.read : capability.read ?? capability.write) ?? [];

export function capabilityAccess(capability: CapabilityScopes, granted: readonly string[]): ConnectorAccessLevel | null {
  const has = (scopes: readonly string[] | null) => scopes?.every((scope) => granted.includes(scope)) ?? false;
  return has(capability.write) ? "write" : has(capability.read) ? "read" : null;
}

export function feishuScopeImport(connectors: readonly Pick<Connector, "id" | "scopes">[], requested: readonly string[] = []) {
  const supported = (id: ConnectorId) => connectors.find((connector) => connector.id === id)?.scopes.supported
    .filter((scope) => !/^(approval|mail):/.test(scope) || requested.includes(scope)) ?? [];
  return { scopes: { tenant: supported("feishu_bot"), user: supported("feishu") } };
}

export function scopesForAccess<C extends CapabilityScopes & { readonly id: string }>(
  capabilities: readonly C[],
  access: Readonly<Record<string, ConnectorAccessLevel | null | undefined>>,
): string[] {
  const scopes = new Set<string>();
  for (const capability of capabilities) {
    const level = access[capability.id];
    if (level) for (const scope of capabilityScopes(capability, level)) scopes.add(scope);
  }
  return [...scopes];
}

export type ConnectorField = {
  key: string;
  secret: boolean;
  options?: string[];
  placeholder?: string;
};

export type Connector = {
  id: ConnectorId;
  name: string;
  available: boolean;
  connect: "oauth" | "credentials" | "qr";
  /** The messaging platform this connector can listen on, when a Space can use it as a channel. */
  channel: ChannelProvider | "github" | null;
  fields: ConnectorField[];
  scopes: {
    default: string[];
    supported: string[];
  };
  capabilities: ConnectorCapability[];
  actions: ConnectorAction[];
  events: ConnectorEvent[];
};

export const CONNECTION_NAME_MAX_LENGTH = 64;

/** A Space that listens on the connection, and the chats it covers there (null: every chat no other Space names). */
export type ConnectionChannel = {
  spaceId: string;
  spaceName: string;
  scope: string[] | null;
};

export type Connection = {
  id: string;
  connector: ConnectorId;
  accountId: string;
  label: string;
  name: string | null;
  avatarUrl: string | null;
  scopes: string[];
  settings: Record<string, string>;
  status: ConnectionStatus;
  error: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  channels: ConnectionChannel[];
  health: ChannelHealth | null;
};

export const connectionTitle = (connection: Pick<Connection, "name" | "label">) => connection.name || connection.label;

export const CONNECTION_MENTION_URI_PREFIX = "cohub://connections/";
export const buildConnectionMentionMarkdown = (input: { connectionId: string; label: string }) =>
  `@[${mentionLabel(input.label, "connection")}](${CONNECTION_MENTION_URI_PREFIX}${input.connectionId})`;

export type ConnectionUpdateInput = {
  name?: string | null;
};

export type ConnectionChat = {
  id: string;
  name: string | null;
  direct: boolean;
  lastSeenAt: string | null;
  space: { id: string; name: string } | null;
};

export type ConnectionRepositoryAccess = {
  selection: "all" | "selected";
  count: number;
  manageUrl: string | null;
};

export type ConnectionHealthEvent = {
  state: ChannelRuntimeState;
  reasonCode: ChannelHealthReasonCode | null;
  message: string | null;
  at: string;
};

export type ConnectionSession = {
  id: string;
  spaceId: string;
  spaceName: string;
  title: string | null;
  lastMessageAt: string | null;
};

export type ConnectionActivity = {
  events: ConnectionHealthEvent[];
  sessions: ConnectionSession[];
  received: Array<{ type: string; at: string }>;
};

export type ConnectionsResponse = {
  connections: Connection[];
  connectors: Connector[];
  redirectUri: string;
};

export type ConnectionAuthorizationInput = {
  connector: ConnectorId;
  scopes?: string[];
  returnTo?: string;
  fields?: Record<string, string>;
  connection?: string;
  /** Consent in the service's own mobile app (Discord's Social SDK) with the authorization `url`'s parameters; the app's code is then granted. */
  mobile?: boolean;
};

export type ConnectionCreateInput = {
  connector: ConnectorId;
  fields?: Record<string, string>;
  connection?: string;
};

export type ConnectionAuthorization = {
  id: string;
  connector: ConnectorId;
  url: string;
  expiresAt: string;
};

export type ConnectionAuthorizationStatus = {
  id: string;
  connector: ConnectorId;
  state: "pending" | "consented" | "code_required" | "completed" | "failed";
  connection: Connection | null;
  error: string | null;
};

export const CONNECTION_AUTHORIZATION_PARAM = "cohub_connection";
export const CONNECTION_ERROR_PARAM = "cohub_connection_error";

export type ConnectionActionResponse<T = unknown> = { result: T };

export type ConnectionActionFile = { name: string; type: string; blob: Blob };

export const CONNECTION_ACTION_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const CONNECTION_ACTION_FILE_NAME_HEADER = "x-cohub-file-name";

export const CONNECTION_ERROR_CODES = {
  connectorUnavailable: "connector_unavailable",
  notFound: "connection_not_found",
  alreadyLinked: "connection_already_linked",
  authorizationInvalid: "connection_authorization_invalid",
  authorizationForbidden: "connection_authorization_forbidden",
  reauthRequired: "connection_reauth_required",
  scopeMissing: "connection_scope_missing",
  scopesNotEnabled: "connection_scopes_not_enabled",
  actionNotFound: "connection_action_not_found",
  inputInvalid: "connection_input_invalid",
  rateLimited: "connection_rate_limited",
  providerError: "connection_provider_error",
  providerRejected: "connection_provider_rejected",
  accessDenied: "connection_access_denied",
  credentialsRejected: "connection_credentials_rejected",
  inUse: "connection_in_use",
  accountMismatch: "connection_account_mismatch",
  listenerMissing: "connection_listener_missing",
} as const;
const CHANNEL_TURN_SOURCES: ReadonlySet<string> = new Set(CHANNEL_PROVIDERS.filter((provider) => provider !== "web"));

/** The source of a channel Chat's turn: whoever messages the bot wrote it. */
export const isChannelTurnSource = (source: string) => CHANNEL_TURN_SOURCES.has(source);

export const isOutsideSource = (source: string) => isChannelTurnSource(source) || source === CONNECTION_HOOK_SOURCE;

/**
 * The source an execution answers for, from the turns it runs, owner last. Turns merge into one run, so text
 * written outside Cohub (a channel Chat, a connection hook) holds the whole run to its limits, whichever turn owns it.
 */
export function executionSourceOf(sources: readonly unknown[]): string | null {
  const named = sources.map((source) => typeof source === "string" ? source.trim() : "");
  return named.find(isChannelTurnSource) ?? named.find((source) => source === CONNECTION_HOOK_SOURCE) ?? (named.at(-1) || null);
}

/** Why a Space refused a channel request. */
export const SPACE_CHANNEL_ERROR_CODES = {
  inputInvalid: "channel_input_invalid",
  notOwner: "channel_not_owner",
  reconnectRequired: "channel_reconnect_required",
  botTaken: "channel_bot_taken",
  alreadyBound: "channel_already_bound",
  everyChatTaken: "channel_every_chat_taken",
  /** The body's `chat` names the chat another Space's channel covers. */
  chatTaken: "channel_chat_taken",
  notBound: "channel_not_bound",
} as const;

export type SpaceChannelErrorCode = (typeof SPACE_CHANNEL_ERROR_CODES)[keyof typeof SPACE_CHANNEL_ERROR_CODES];

export type ConnectionUpstreamError = { code: number; message: string; logId: string | null };

export type ConnectionErrorCode = (typeof CONNECTION_ERROR_CODES)[keyof typeof CONNECTION_ERROR_CODES];

/** A connection a Space uses as a channel: messages in its scope open Chats in the Space and get its replies. */
export type SpaceChannel = {
  id: string;
  spaceId: string;
  connectionId: string;
  /** The chats, threads or servers it covers; null covers every chat no other Space's channel names. */
  scope: string[] | null;
  config: ChannelConfig | null;
  /** Connector actions the Space may run on the connection, as its owner. */
  actions: string[];
  createdAt: string | null;
  connection: {
    id: string;
    userId: string;
    connector: ChannelConnectorId;
    provider: ChannelProvider | "github";
    label: string;
    name: string | null;
    avatarUrl: string | null;
    status: ConnectionStatus;
  };
  health: ChannelHealth;
};

export type SpaceChannelInput = {
  config?: ChannelConfig | null;
  scope?: string[] | null;
  /** Only the connection's owner can set these. */
  actions?: string[];
};
