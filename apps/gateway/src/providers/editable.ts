import type { EditThrottle } from "../edit-throttle.js";
import { getTurnMessageExternalRef, setTurnMessageExternalRef } from "../redis.js";
import type { buildEditableDeliveryPlan } from "../session-output-planner.js";
import type { GatewayOutboundContext, GatewayOutboundResult } from "./base.js";

type Reply = {
  id: string;
  chat: string;
  plan: ReturnType<typeof buildEditableDeliveryPlan>;
  throttle: EditThrottle;
  edit(target: string, text: string): Promise<boolean>;
  send(text: string, replyTo?: string): Promise<string | number | null>;
  image(url: string): Promise<string | number>;
};

export async function deliverEditable(reply: Reply, context?: GatewayOutboundContext): Promise<GatewayOutboundResult> {
  const { plan, id, chat, throttle } = reply;
  const anchor = plan.turnAnchorMessageId?.trim();
  const checkpoint = <T>(key: string, send: () => Promise<T>) =>
    context && (plan.continuationChunks.length || plan.files.length) ? context.checkpoint(key, send) : send();
  let first: string | undefined;
  if (plan.primaryText.trim()) {
    const result = await checkpoint("primary", async () => {
      const target = plan.preferredEditExternalMessageId?.trim() || (anchor && await getTurnMessageExternalRef(id, anchor));
      if (target) {
        const key = `${chat}:${target}`;
        if (!throttle.allows(key, plan.final)) return target;
        if (await reply.edit(target, plan.primaryText)) {
          throttle.edited(key, plan.final);
          return target;
        }
      }
      const posted = await reply.send(plan.primaryText, plan.replyToExternalMessageId);
      if (posted === null) return null;
      const ref = String(posted);
      if (anchor) await setTurnMessageExternalRef(id, anchor, ref).catch(() => undefined);
      throttle.edited(`${chat}:${ref}`, plan.final);
      return ref;
    });
    first = result ?? undefined;
  }
  let previous = first;
  for (const [index, text] of plan.continuationChunks.entries()) {
    const ref = await checkpoint(`text-${index}`, () => reply.send(text, previous));
    if (ref !== null) previous = String(ref);
  }
  for (const [index, url] of plan.files.entries()) {
    const ref = await checkpoint(`image-${index}`, () => reply.image(url));
    first ??= String(ref);
  }
  return { success: true, externalMessageId: first };
}
