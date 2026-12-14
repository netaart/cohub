import { createHash } from "node:crypto";
import type { DiscordDeliveryPlan, GatewayMediaItem } from "@cohub/protocol/gateway";
import type { MessageCreateOptions } from "discord.js";
import { OutboundDeliveryUnknownError, type GatewayOutboundContext, type GatewayOutboundResult } from "../base.js";
import { discordFile } from "./attachments.js";

export const DISCORD_NATIVE_COMMAND_MESSAGE_PREFIX = "interaction:";

type Transport = {
  send(options: MessageCreateOptions): Promise<string>;
  edit(content: string, files?: DiscordFile[]): Promise<string | null>;
  prepare?: typeof discordFile;
};
type DiscordFile = NonNullable<Awaited<ReturnType<typeof discordFile>>>;

type Prepared = PromiseSettledResult<DiscordFile | null>;
type Outcome = { id: string } | "split" | "skipped";

const direct: GatewayOutboundContext["checkpoint"] = async <T, P = undefined>(_key: string, send: (prepared: P) => Promise<T>, prepare?: () => Promise<P>) =>
  send(prepare ? await prepare() : undefined as P);

export async function deliverDiscordReply(commandId: string, plan: DiscordDeliveryPlan, transport: Transport, context?: GatewayOutboundContext): Promise<GatewayOutboundResult> {
  const checkpoint = context?.checkpoint ?? direct;
  const signal = context?.signal;
  let previous = plan.replyToExternalMessageId;
  let firstId: string | undefined;
  const post = async (key: string, content: string, files?: DiscordFile[]) => {
    signal?.throwIfAborted();
    if (!firstId) {
      const edited = await transport.edit(content, files);
      if (edited) return edited;
    }
    signal?.throwIfAborted();
    return transport.send({
      content: content || undefined, files, allowedMentions: { parse: [], repliedUser: false },
      nonce: createHash("sha256").update(`${commandId}:${key}`).digest("hex").slice(0, 24), enforceNonce: true,
      ...(previous && !previous.startsWith(DISCORD_NATIVE_COMMAND_MESSAGE_PREFIX) ? { reply: { messageReference: previous, failIfNotExists: false } } : {}),
    });
  };
  for (const [index, text] of [plan.primaryText, ...plan.continuationChunks].entries()) {
    if (!text) continue;
    const key = `text:${index}`;
    previous = await checkpoint(key, () => post(key, text));
    firstId ??= previous;
  }

  let retry = false;
  let missing = false;
  const prepare = transport.prepare ?? discordFile;
  // Record a split before sending individual files so a retry never sends the original group again.
  const deliver = async (key: string, items: GatewayMediaItem[], cached?: Prepared): Promise<void> => {
    signal?.throwIfAborted();
    let prepared: Prepared[] | undefined;
    try {
      const result = await checkpoint<Outcome, Prepared[]>(key, async (results) => {
        const files: DiscordFile[] = [];
        for (const file of results) {
          if (file.status === "rejected") {
            if (items.length > 1) return "split";
            throw file.reason;
          }
          if (file.value) files.push(file.value);
          else if (items.length > 1 && items.some((item) => item.source.type === "base64")) return "split";
        }
        if (!files.length) return "skipped";
        try {
          return { id: await post(key, "", files) };
        } catch (error) {
          const status = (error as { status?: number } | null)?.status;
          if (status !== 400 && status !== 413) throw error;
          return items.length > 1 ? "split" : "skipped";
        }
      }, async () => {
        prepared = cached ? [cached] : await Promise.allSettled(items.map((item) => prepare(item, signal)));
        return prepared;
      });
      if (result === "split") {
        for (const [index, item] of items.entries()) await deliver(`${key}:${index}`, [item], prepared?.[index]);
      } else if (result !== "skipped") {
        firstId ??= result.id;
        previous = result.id;
      } else if (items.some((item) => item.source.type === "base64")) missing = true;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof OutboundDeliveryUnknownError || !firstId) throw error;
      retry = true;
    }
  };
  for (let offset = 0; offset < plan.attachments.length; offset += 3) {
    await deliver(`files:${offset}`, plan.attachments.slice(offset, offset + 3));
  }
  if (retry || missing) return { success: false, retryable: retry, externalMessageId: firstId, error: "Discord attachments could not be delivered" };
  return { success: true, externalMessageId: firstId };
}
