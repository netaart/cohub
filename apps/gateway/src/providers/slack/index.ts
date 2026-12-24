import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createLogger } from "@cohub/infra/logging";
import { chatKindOf } from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import type { GatewayInboundEvent, PlannedGatewayOutboundCommand, SlackChannelConfig } from "@cohub/protocol/gateway";
import { resolveChannelCommand } from "../../channel-commands.js";
import { markChannelReady } from "../../channel-health.js";
import { EditThrottle } from "../../edit-throttle.js";
import { KeyedQueue } from "../../keyed-queue.js";
import { downloadInboundUrl, ingestInboundMedia, type InboundDownloadedFile, type InboundDownloadedImage } from "../../media/inbound-attachments.js";
import { detectImageMimeType, sanitizeFilename } from "../../media/mime.js";
import { redisCommandClient } from "../../redis.js";
import { buildEditableDeliveryPlan } from "../../session-output-planner.js";
import { deliverEditable } from "../editable.js";
import { OutboundDeliveryUnknownError } from "../base.js";
import type { Admission, ConnectorListener, GatewayOutboundContext, GatewayOutboundResult, ListenerContext, ListenerEvent } from "../base.js";
import {
  SLACK_FILE_HOST,
  SlackApi,
  SlackApiError,
  type SlackBlockActions,
  type SlackEvent,
  type SlackEventCallback,
  type SlackMessageEvent,
} from "./api.js";
import { chatOf, isSpoken, mentions, plainText, targetOf } from "./rules.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const CHUNK_LIMIT = 11_000;
const EDIT_INTERVAL_MS = 1500;
const RETRY_AFTER_MAX_SEC = 30;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
const MEDIA_MAX_COUNT = 8;
const THREAD_TTL_SEC = 14 * 24 * 60 * 60;

const threadKey = (connectionId: string, chatId: string) => `gateway:slack:${connectionId}:thread:${chatId}`;

export class SlackListener implements ConnectorListener {
  private readonly api: SlackApi;
  private readonly controller = new AbortController();
  private readonly queue = new KeyedQueue();
  private readonly throttle = new EditThrottle(EDIT_INTERVAL_MS);
  private readonly channelNames = new Map<string, Promise<string | null>>();
  private readonly bot: { userId: string };

  constructor(private readonly context: ListenerContext) {
    this.api = new SlackApi(String(context.credentials.accessToken));
    this.bot = { userId: String(context.credentials.botUserId) };
    void markChannelReady(this.id).catch(() => undefined);
  }

  destroy() {
    this.controller.abort();
  }

  private get id() {
    return this.context.id;
  }

  async receive(payload: unknown) {
    this.controller.signal.throwIfAborted();
    const body = payload as SlackEventCallback | SlackBlockActions;
    if (body.type === "block_actions") {
      return this.queue.push(body.container?.channel_id ?? body.channel?.id ?? "", () => this.interaction(body));
    }
    const event = body.event;
    if (!event) return;
    if (event.type === "app_uninstalled" || event.type === "tokens_revoked") {
      // Revocations can concern a previous install or someone else's user token.
      try {
        await this.api.call("auth.test");
      } catch (error) {
        if (!(error instanceof SlackApiError && error.refused)) throw error;
        this.context.refused("Slack no longer accepts this app's token: install it again");
      }
      return;
    }
    const key = "channel" in event ? event.channel : "item" in event ? event.item.channel : "";
    return this.queue.push(key ?? "", () => this.handle(body.event_id, event));
  }

  private async handle(eventId: string, event: SlackEvent) {
    const bot = this.bot;
    switch (event.type) {
      case "message":
        if (isSpoken(event)) return this.message(event, bot);
        if (event.subtype === "message_deleted" && event.deleted_ts) {
          const chat = chatOf({ ...event, ts: event.deleted_ts, thread_ts: event.previous_message?.thread_ts });
          return this.context.event({ id: eventId, type: "message.deleted", scope: [chat.id, chat.channel], messageId: event.deleted_ts, data: {} });
        }
        return;
      case "reaction_added":
      case "reaction_removed": {
        if (event.user === bot.userId || event.item.type !== "message" || !event.item.channel || !event.item.ts) return;
        return this.context.event({
          id: eventId,
          type: event.type === "reaction_added" ? "reaction.added" : "reaction.removed",
          scope: [event.item.channel],
          messageId: event.item.ts,
          actor: { id: event.user },
          data: { emoji: event.reaction },
        });
      }
      case "member_joined_channel":
      case "member_left_channel": {
        const self = event.user === bot.userId;
        const joined = event.type === "member_joined_channel";
        const type: ListenerEvent["type"] = self ? (joined ? "bot.added" : "bot.removed") : joined ? "member.joined" : "member.left";
        return this.context.event({
          id: eventId,
          type,
          scope: [event.channel],
          actor: event.inviter ? { id: event.inviter } : self ? null : { id: event.user },
          data: { channelType: event.channel_type ?? null, ...(self ? {} : { user: { id: event.user } }) },
        });
      }
      case "channel_left":
      case "group_left":
        return this.context.event({ id: eventId, type: "bot.removed", scope: [event.channel], actor: event.actor_id ? { id: event.actor_id } : null, data: {} });
    }
  }

  private async interaction(body: SlackBlockActions) {
    const channel = body.container?.channel_id ?? body.channel?.id;
    const ts = body.container?.message_ts ?? body.message?.ts;
    const action = body.actions[0];
    if (!channel || !ts || !action) return;
    const threadTs = body.container?.thread_ts ?? body.message?.thread_ts;
    await this.context.event({
      id: body.trigger_id,
      type: "interaction",
      scope: [...(threadTs ? [`${channel}:${threadTs}`] : []), channel],
      messageId: ts,
      actor: { id: body.user.id, name: body.user.name ?? body.user.username ?? null },
      data: { actionId: action.action_id, blockId: action.block_id ?? null, value: action.value ?? action.selected_option?.value ?? null },
    });
  }

  private channelName(channel: string): Promise<string | null> {
    let name = this.channelNames.get(channel);
    if (!name) {
      if (this.channelNames.size >= 1000) this.channelNames.clear();
      name = this.api.call<{ channel: { name?: string } }>("conversations.info", { channel })
        .then((reply) => reply.channel.name ? `#${reply.channel.name}` : null)
        .catch(() => {
          this.channelNames.delete(channel);
          return null;
        });
      this.channelNames.set(channel, name);
    }
    return name;
  }

  private async message(message: SlackMessageEvent, bot: { userId: string }) {
    if (!message.user || message.bot_id || message.user === bot.userId) return;
    const chat = chatOf(message);
    const raw = message.text ?? "";
    const mentioned = mentions(raw, bot.userId)
      || (chat.threadTs !== null && message.thread_ts !== undefined && await redisCommandClient.exists(threadKey(this.id, chat.id)) === 1);
    const admission = await this.context.admit({
      scope: chat.id === chat.channel ? [chat.id] : [chat.id, chat.channel],
      direct: chat.direct,
      mentioned,
      names: { [chat.channel]: chat.direct ? null : await this.channelName(chat.channel) },
    });
    if (!admission) return;

    const text = plainText(raw, bot.userId);
    const command = resolveChannelCommand(text);
    const bindingKey = `slack:${chat.id}`;
    const base = {
      eventId: randomUUID(),
      timestamp: Date.now(),
      channelId: admission.channelId,
      provider: "slack" as const,
      externalChatId: chat.id,
      externalMessageId: message.ts,
      bindingKey,
      binding: { key: bindingKey },
      conversation: { id: `${this.id}:${chat.id}`, kind: chatKindOf(chat.direct, Boolean(chat.threadTs)), meta: { kind: chat.direct ? "direct" : "thread", channel: chat.channel } },
      message: { parentMessageId: null },
      sender: { id: message.user },
      content: (text ? [{ type: "text", text }] : []) as ContentBlock[],
      meta: { channelType: message.channel_type ?? null },
    } satisfies Omit<GatewayInboundEvent, "eventType" | "command">;
    const event: GatewayInboundEvent = command ? { ...base, eventType: "channel_command", command } : { ...base, eventType: "message_create" };
    if (admission.chat && !command && message.files?.length) {
      const media = await this.media(message, event).catch((error) => {
        logger.warn(`[Slack:${this.id}] failed to bring in attachments`, { error: error instanceof Error ? error.message : String(error) });
        return [] as ContentBlock[];
      });
      event.content = [...event.content, ...media];
    }
    if (event.content.length === 0) event.content = [{ type: "text", text: "[Message]" }];
    await this.context.emit(event);
    if (admission.chat && !chat.direct) await redisCommandClient.set(threadKey(this.id, chat.id), "1", "EX", THREAD_TTL_SEC);
  }

  private async media(message: SlackMessageEvent, event: GatewayInboundEvent): Promise<ContentBlock[]> {
    const images: InboundDownloadedImage[] = [];
    const files: InboundDownloadedFile[] = [];
    const blocks: ContentBlock[] = [];
    for (const [index, file] of (message.files ?? []).slice(0, MEDIA_MAX_COUNT).entries()) {
      const name = sanitizeFilename(file.name ?? file.title, `slack-file-${index + 1}`);
      if (!file.url_private_download || file.mode === "tombstone" || (file.size ?? 0) > FILE_MAX_BYTES) {
        blocks.push({ type: "text", text: `[Attachment unavailable: ${name}]` });
        continue;
      }
      try {
        const downloaded = await downloadInboundUrl({
          url: file.url_private_download,
          maxBytes: FILE_MAX_BYTES,
          label: `slack:${this.id}:file`,
          allowedHosts: [SLACK_FILE_HOST],
          headers: { Authorization: `Bearer ${this.api.token}` },
        });
        if (downloaded.mediaType === "text/html" && file.mimetype !== "text/html") throw new Error("Slack refused the download");
        const imageType = file.mimetype?.startsWith("image/") ? detectImageMimeType(downloaded.buffer) : null;
        if (imageType) images.push({ id: `image-${index}`, buffer: downloaded.buffer, mediaType: imageType, filename: name });
        else files.push({ id: `file-${index}`, buffer: downloaded.buffer, mediaType: file.mimetype ?? downloaded.mediaType, name, relativePath: name });
      } catch (error) {
        logger.warn(`[Slack:${this.id}] attachment download failed`, { error: error instanceof Error ? error.message : String(error) });
        blocks.push({ type: "text", text: `[Attachment unavailable: ${name}]` });
      }
    }
    if (images.length === 0 && files.length === 0) return blocks;
    const ingested = await ingestInboundMedia({ event, source: "slack", images, files, label: `slack:${this.id}` });
    return [...blocks, ...ingested.blocks];
  }

  async deliver(cmd: PlannedGatewayOutboundCommand, admission: Admission, context?: GatewayOutboundContext): Promise<GatewayOutboundResult> {
    const plan = buildEditableDeliveryPlan(cmd, admission.config as SlackChannelConfig | null, CHUNK_LIMIT);
    if (!plan.primaryText.trim() && plan.files.length === 0) return { success: true };
    const { channel, threadTs } = targetOf(cmd.externalChatId);
    try {
      return await deliverEditable({
        id: this.id, chat: cmd.externalChatId, plan, throttle: this.throttle,
        edit: (target, text) => this.update(channel, target, text, plan.final),
        send: (text) => this.post(channel, threadTs, text, plan.final),
        image: async (url) => (await this.api.call<{ ts: string }>("chat.postMessage", {
          channel, thread_ts: threadTs ?? undefined, text: url, blocks: [{ type: "image", image_url: url, alt_text: "Image" }],
        })).ts,
      }, context);
    } catch (error) {
      if (error instanceof OutboundDeliveryUnknownError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[Slack:${this.id}] failed to deliver to ${cmd.externalChatId}`, { error: message });
      if (error instanceof SlackApiError && error.refused) this.context.refused("Slack no longer accepts this app's token: install it again");
      return { success: false, error: message, retryable: !(error instanceof SlackApiError && error.permanent) };
    }
  }

  private async post(channel: string, threadTs: string | null, markdown: string, final: boolean): Promise<string | null> {
    const sent = await this.send(markdown, final, (body) => this.api.call<{ ts: string }>("chat.postMessage", { channel, thread_ts: threadTs ?? undefined, unfurl_links: false, ...body }));
    return sent?.ts ?? null;
  }

  private async update(channel: string, ts: string, markdown: string, final: boolean): Promise<boolean> {
    try {
      await this.send(markdown, final, (body) => this.api.call("chat.update", { channel, ts, ...body }));
      return true;
    } catch (error) {
      if (error instanceof SlackApiError && (error.code === "message_not_found" || error.code === "cant_update_message")) return false;
      throw error;
    }
  }

  private async send<T>(markdown: string, final: boolean, call: (body: Record<string, unknown>) => Promise<T>): Promise<T | null> {
    const fallback = markdown.slice(0, 3000);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call({ text: fallback, blocks: [{ type: "markdown", text: markdown }] }).catch((error) => {
          if (error instanceof SlackApiError && error.code === "invalid_blocks") return call({ text: markdown.slice(0, 40_000) });
          throw error;
        });
      } catch (error) {
        if (!(error instanceof SlackApiError && error.code === "ratelimited")) throw error;
        if (!final) return null;
        if (attempt > 0 || (error.retryAfterSec ?? 0) > RETRY_AFTER_MAX_SEC) throw error;
        await delay((error.retryAfterSec ?? 1) * 1000);
      }
    }
  }
}
