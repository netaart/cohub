import type { ModelThinkingLevel } from "../model/thinking.js";

export type ChannelModelConfig = {
  provider: string;
  id: string;
  thinkingLevel?: ModelThinkingLevel | null;
};

export type BaseChannelConfig = {
  model?: ChannelModelConfig | null;
  inbound?: {
    /** False keeps messages out of Chats: the Space only receives them as `connection.message` hook events. */
    chat?: boolean;
  };
};

export type DiscordCommandOptionType = "string" | "integer" | "number" | "boolean" | "user" | "channel" | "role" | "attachment";

export type DiscordCommandOption = {
  name: string;
  description?: string;
  type: DiscordCommandOptionType;
  required?: boolean;
  choices?: Array<string | number | { name: string; value: string | number }>;
  min?: number;
  max?: number;
};

type DiscordCommandBase = {
  name: string;
  nameLocalizations?: Record<string, string>;
  ephemeral?: boolean;
  adminOnly?: boolean;
};

export type DiscordChatCommand = DiscordCommandBase & {
  type?: "chat";
  description: string;
  options?: DiscordCommandOption[];
};

export type DiscordMessageCommand = DiscordCommandBase & {
  type: "message";
  description?: never;
  options?: never;
};

export type DiscordCommand = DiscordChatCommand | DiscordMessageCommand;

export type DiscordChannelConfig = BaseChannelConfig & {
  inbound?: {
    requireMentionInGuild?: boolean;
  };
  outbound?: {
    showThinking?: boolean;
    showToolCalls?: boolean;
  };
  commands?: DiscordCommand[];
};

export type FeishuChannelConfig = BaseChannelConfig & {
  brand?: "feishu" | "lark";
  inbound?: {
    requireMentionInGroup?: boolean;
  };
  outbound?: {
    renderMode?: "card" | "post";
    showThinking?: boolean;
    showToolCalls?: boolean;
  };
};

export type WeChatChannelConfig = BaseChannelConfig & {
  outbound?: {
    showIntermediateStatus?: boolean;
  };
};

export type QQChannelConfig = BaseChannelConfig & {
  inbound?: {
    requireMentionInGroup?: boolean;
  };
  outbound?: {
    markdownSupport?: boolean;
  };
};

export type TelegramChannelConfig = BaseChannelConfig & {
  inbound?: {
    requireMentionInGroup?: boolean;
  };
  outbound?: {
    showThinking?: boolean;
    showToolCalls?: boolean;
  };
};

export type SlackChannelConfig = TelegramChannelConfig;

export type ChannelConfig =
  | DiscordChannelConfig
  | TelegramChannelConfig
  | FeishuChannelConfig
  | WeChatChannelConfig
  | QQChannelConfig
  | (BaseChannelConfig & Record<string, unknown>);

/** Runtime connection health for a bound gateway channel (space_channel id). */
export type ChannelRuntimeState =
  | "unbound"
  | "connecting"
  | "ready"
  | "degraded"
  | "error"
  | "stopped";

export type ChannelHealthReasonCode =
  | "invalid_credentials"
  | "auth_failed"
  | "network"
  | "permission"
  | "provider_error"
  | "rate_limit"
  | "unknown";

export type ChannelHealth = {
  state: ChannelRuntimeState;
  reasonCode?: ChannelHealthReasonCode | null;
  message?: string | null;
  detail?: string | null;
  lastReadyAt?: string | null;
  lastErrorAt?: string | null;
  lastInboundAt?: string | null;
  lastOutboundAt?: string | null;
  nodeId?: string | null;
  updatedAt: string;
  meta?: Record<string, string> | null;
};
