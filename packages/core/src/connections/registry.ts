import type { Connector, ConnectorId } from "@cohub/protocol";
import * as z from "zod";
import type { ConnectorDefinition } from "./connector.js";
import { discordConnector } from "./discord.js";
import { feishuConnector } from "./feishu.js";
import { feishuBotConnector } from "./feishu-bot.js";

export const CONNECTORS: Record<ConnectorId, ConnectorDefinition> = {
  discord: discordConnector,
  feishu: feishuConnector,
  feishu_bot: feishuBotConnector,
};

export function describeConnector(connector: ConnectorDefinition, available: boolean): Connector {
  return {
    id: connector.id,
    name: connector.name,
    available,
    connect: connector.auth.type,
    fields: connector.fields.map((field) => ({
      key: field.key,
      secret: field.secret,
      ...(field.options ? { options: [...field.options] } : {}),
      ...(field.placeholder ? { placeholder: field.placeholder } : {}),
    })),
    scopes: { default: [...connector.scopes.default], supported: [...connector.scopes.supported] },
    actions: Object.entries(connector.actions).map(([name, action]) => ({
      name,
      description: action.description,
      effect: action.effect,
      scopes: [...action.scopes],
      input: z.toJSONSchema(action.input, { io: "input" }) as Record<string, unknown>,
    })),
  };
}
