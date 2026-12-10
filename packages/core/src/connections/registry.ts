import type { Connector, ConnectorId } from "@cohub/protocol";
import * as z from "zod";
import type { ConnectorDefinition } from "./connector.js";
import { discordConnector } from "./discord.js";

export const CONNECTORS: Record<ConnectorId, ConnectorDefinition> = {
  discord: discordConnector,
};

export function describeConnector(connector: ConnectorDefinition, available: boolean): Connector {
  return {
    id: connector.id,
    name: connector.name,
    available,
    scopes: { default: [...connector.oauth.scopes.default], supported: [...connector.oauth.scopes.supported] },
    actions: Object.entries(connector.actions).map(([name, action]) => ({
      name,
      description: action.description,
      effect: action.effect,
      scopes: [...action.scopes],
      input: z.toJSONSchema(action.input) as Record<string, unknown>,
    })),
  };
}
