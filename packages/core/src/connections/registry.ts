import { CONNECTOR_CHANNELS, isChannelConnectorId, type Connector, type ConnectorId } from "@cohub/protocol";
import * as z from "zod";
import type { ConnectorDefinition } from "./connector.js";
import { dingtalkBotConnector } from "./dingtalk-bot.js";
import { discordConnector } from "./discord.js";
import { discordBotConnector } from "./discord-bot.js";
import { feishuConnector, mailChannelActions } from "./feishu/user.js";
import { feishuBotConnector } from "./feishu/bot.js";
import { createGoogleConnector, googleConnector } from "./google/index.js";
import { githubConnector } from "./github/index.js";
import { qqBotConnector } from "./qq-bot.js";
import { slackBotConnector } from "./slack-bot.js";
import { telegramBotConnector } from "./telegram-bot.js";
import { wechatConnector } from "./wechat.js";

export const CONNECTORS: Record<ConnectorId, ConnectorDefinition> = {
  dingtalk_bot: dingtalkBotConnector,
  discord: discordConnector,
  discord_bot: discordBotConnector,
  feishu: feishuConnector,
  feishu_bot: feishuBotConnector,
  github: githubConnector,
  google: googleConnector,
  qq_bot: qqBotConnector,
  slack_bot: slackBotConnector,
  telegram_bot: telegramBotConnector,
  wechat: wechatConnector,
};

export function configuredConnectors(config: { googleConnectorGmail?: boolean }) {
  return config.googleConnectorGmail === false ? { ...CONNECTORS, google: createGoogleConnector(false) } : CONNECTORS;
}

export function describeConnector(connector: ConnectorDefinition, available: boolean): Connector {
  return {
    id: connector.id,
    name: connector.name,
    available,
    connect: connector.auth.type,
    channel: isChannelConnectorId(connector.id) ? CONNECTOR_CHANNELS[connector.id] : null,
    fields: connector.fields.map((field) => ({
      key: field.key,
      secret: field.secret,
      ...(field.options ? { options: [...field.options] } : {}),
      ...(field.placeholder ? { placeholder: field.placeholder } : {}),
    })),
    scopes: { default: [...connector.scopes.default], supported: [...connector.scopes.supported] },
    capabilities: (connector.capabilities ?? []).map((capability) => ({
      id: capability.id,
      read: capability.read && [...capability.read],
      write: capability.write && [...capability.write],
    })),
    actions: Object.entries(connector.actions).map(([name, action]) => ({
      name,
      description: action.description,
      effect: action.effect,
      ...(action.ownerOnly && { ownerOnly: true }),
      ...(connector.id === "feishu" && { channelAllowed: mailChannelActions.has(name) }),
      scopes: [...action.scopes],
      input: z.toJSONSchema(action.input, { io: "input" }) as Record<string, unknown>,
      file: action.file ?? null,
    })),
    events: Object.entries(connector.events ?? {}).map(([type, event]) => ({ type, description: event.description, scopes: [...event.scopes] })),
  };
}
