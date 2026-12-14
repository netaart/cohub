import { mayHearRepository } from "../api-client.js";
import { markChannelReady } from "../channel-health.js";
import type { ListenerEvent, ListenerFactory } from "./base.js";

// App webhooks cover the installation; the authorizing user may see fewer repositories.
export const githubListener: ListenerFactory = (context) => {
  void markChannelReady(context.id).catch(() => undefined);
  return {
    destroy() {},
    async receive(payload) {
      const event = payload as ListenerEvent;
      const [repo] = event.scope;
      const id = event.data.repositoryId;
      if (!repo || typeof id !== "number" || !await context.route(event.scope)) return;
      if (await mayHearRepository(context.id, repo, id)) await context.event(event);
    },
    async deliver() {
      return { success: false, retryable: false, error: "GitHub channels only receive events" };
    },
  };
};
