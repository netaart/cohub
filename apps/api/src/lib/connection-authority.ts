import { isChannelTurnSource, isOutsideSource } from "@cohub/protocol";
import type { ExecutionAuthPrincipal } from "../auth.js";

/** An agent or command acting for its user alone: not an App, not for a viewer, not narrowed to scopes. */
const actsForItsUser = (execution: ExecutionAuthPrincipal) =>
  Boolean(execution.actorUserId) && !execution.appId && !execution.viewerUserId && execution.scopes.length === 0;

/** Every connection of its user, unless it works on text someone outside Cohub wrote: a channel Chat or a connection hook. */
export const mayUseConnections = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !isOutsideSource(execution.source);

export const inheritedSource = (execution: Pick<ExecutionAuthPrincipal, "source"> | null) =>
  execution && isOutsideSource(execution.source) ? execution.source : null;

/** The actions a Space's channel allows. Connection hooks act through these; channel Chats answer through the channel itself. */
export const mayRunChannelActions = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !isChannelTurnSource(execution.source);
