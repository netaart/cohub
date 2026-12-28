import { createHash } from "node:crypto";
import { mailTargets, syncMailSubscriptions } from "../../api-client.js";
import { markChannelDegraded, markChannelReady, touchChannelInbound } from "../../channel-health.js";
import { rememberReceived } from "../../listener-host.js";
import { connectionEvent } from "../../listener-rules.js";
import { enqueueSpaceHookFromEvent } from "../../space-hooks.js";
import type { ListenerFactory } from "../base.js";

export const mailListener: ListenerFactory = ({ id }) => {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let pending = Promise.resolve();
  const reconcile = () => {
    pending = pending.then(async () => {
      clearTimeout(timer);
      try {
        await syncMailSubscriptions(id);
        if (!stopped) {
          await markChannelReady(id);
          if (!stopped) timer = setTimeout(reconcile, 30 * 60_000);
        }
      } catch (error) {
        if (!stopped) {
          timer = setTimeout(reconcile, 60_000);
          await markChannelDegraded(id, error).catch(() => undefined);
        }
      }
    });
  };
  reconcile();
  return {
    channelsChanged: reconcile,
    destroy() {
      stopped = true;
      clearTimeout(timer);
      reconcile();
    },
    async deliver() {
      return { success: false, retryable: false, error: "Mailbox channels only receive events" };
    },
  };
};

type Received = { mail_address?: string; message_id?: string; mailbox_type?: number; subscriber?: { user_ids?: { open_id?: string }[] } };
export async function receiveMail(botId: string, raw: Received) {
  const mailbox = raw.mail_address?.toLowerCase();
  const messageId = raw.message_id;
  const subscribers = raw.subscriber?.user_ids?.flatMap((user) => (user.open_id ? [user.open_id] : []));
  if (!mailbox || !messageId || !subscribers?.length) return;
  const targets = await mailTargets(botId, mailbox, subscribers);
  for (const { id, spaceId } of targets) {
    const event = connectionEvent({ id, connector: "feishu" }, spaceId, {
      id: messageId,
      type: "mail.received",
      scope: [mailbox],
      messageId,
      data: { mailbox, mailboxType: raw.mailbox_type },
    });
    event.id = `mail:${createHash("sha256")
      .update(JSON.stringify([spaceId, mailbox, messageId]))
      .digest("hex")}`;
    await enqueueSpaceHookFromEvent(event, true);
    rememberReceived(id, "mail.received");
    await touchChannelInbound(id).catch(() => undefined);
  }
}
