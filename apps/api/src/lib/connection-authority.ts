import { CONNECTION_HOOK_SOURCE } from "@cohub/protocol";
import type { ChannelProvider } from "@cohub/protocol/gateway";
import type { ExecutionAuthPrincipal } from "../auth.js";

const CHANNEL_SOURCES: ReadonlySet<string> = new Set(["discord", "feishu", "wechat", "qq", "telegram", "slack"] satisfies Exclude<ChannelProvider, "web">[]);

/** An agent or command acting for its user alone: not an App, not for a viewer, not narrowed to scopes. */
const actsForItsUser = (execution: ExecutionAuthPrincipal) =>
  Boolean(execution.actorUserId) && !execution.appId && !execution.viewerUserId && execution.scopes.length === 0;

/** Every connection of its user, unless it works on text someone outside Cohub wrote: a channel Chat or a connection hook. */
export const mayUseConnections = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !CHANNEL_SOURCES.has(execution.source) && execution.source !== CONNECTION_HOOK_SOURCE;

/** The actions a Space's channel allows. Connection hooks act through these; channel Chats answer through the channel itself. */
export const mayRunChannelActions = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !CHANNEL_SOURCES.has(execution.source);
