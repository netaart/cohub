import type { ChannelConfig, PlannedGatewayOutboundCommand } from "@cohub/protocol/gateway";
import { publishInboundEvent } from "./bus.js";
import type { Admission, InboundFacts, ListenerContext } from "./providers/base.js";
import { getSpaceChannelConfig } from "./redis.js";

type MentionPolicy = { inbound?: { requireMentionInGuild?: boolean; requireMentionInGroup?: boolean } };

/** Outside direct chats a channel answers only when addressed, unless its config says otherwise. */
export function answers(config: ChannelConfig | null, facts: InboundFacts): boolean {
  if (facts.direct || facts.mentioned) return true;
  const inbound = (config as MentionPolicy | null)?.inbound;
  return (inbound?.requireMentionInGuild ?? inbound?.requireMentionInGroup) === false;
}

const admissionOf = async (channelId: string): Promise<Admission> => ({ channelId, config: await getSpaceChannelConfig(channelId) });

export const admissionForOutbound = (cmd: PlannedGatewayOutboundCommand) => admissionOf(cmd.channelId);

export function createListenerContext(id: string, credentials: Record<string, unknown>): ListenerContext {
  const route = () => admissionOf(id);
  return {
    id,
    credentials,
    route,
    async admit(facts) {
      const admission = await route();
      return answers(admission.config, facts) ? admission : null;
    },
    emit: publishInboundEvent,
  };
}
