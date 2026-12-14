import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createLogger } from "@cohub/infra/logging";
import { chatKindOf } from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import type { GatewayInboundEvent, PlannedGatewayOutboundCommand, TelegramChannelConfig } from "@cohub/protocol/gateway";
import { resolveChannelCommand } from "../../channel-commands.js";
import { markChannelDegraded, markChannelReady } from "../../channel-health.js";
import { downloadInboundUrl, ingestInboundMedia, type InboundDownloadedFile, type InboundDownloadedImage } from "../../media/inbound-attachments.js";
import { detectImageMimeType, sanitizeFilename } from "../../media/mime.js";
import { EditThrottle } from "../../edit-throttle.js";
import { KeyedQueue } from "../../keyed-queue.js";
import { redisCommandClient } from "../../redis.js";
import { buildEditableDeliveryPlan, splitPlannedMessage } from "../../session-output-planner.js";
import { deliverEditable } from "../editable.js";
import { OutboundDeliveryUnknownError } from "../base.js";
import type { Admission, ConnectorListener, GatewayOutboundContext, GatewayOutboundResult, ListenerContext } from "../base.js";
import {
  ALLOWED_UPDATES,
  TELEGRAM_FILE_HOST,
  TelegramApi,
  TelegramApiError,
  type TelegramFileRef,
  type TelegramMessage,
  type TelegramUpdate,
  type TelegramUser,
} from "./api.js";
import { telegramHtml } from "./format.js";
import { actorOf, addressedTo, chatKeyOf, chatTitle, fullName, membershipEvent, reactionEvents } from "./rules.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const POLL_TIMEOUT_SEC = 25;
const UPDATE_RETRY_SECONDS = [1, 2, 4, 8, 16, 30, 30];
const OFFSET_TTL_SEC = 7 * 24 * 60 * 60;
const MESSAGE_LIMIT = 4096;
const CHUNK_LIMIT = 3500;
const EDIT_INTERVAL_MS = 1200;
const RETRY_AFTER_MAX_SEC = 30;
const BOT_FILE_MAX_BYTES = 20 * 1024 * 1024;
const MEDIA_MAX_COUNT = 8;

const offsetKey = (connectionId: string) => `gateway:telegram:${connectionId}:offset`;

export class TelegramListener implements ConnectorListener {
  private readonly api: TelegramApi;
  private readonly controller = new AbortController();
  private readonly throttle = new EditThrottle(EDIT_INTERVAL_MS);
  private readonly queue = new KeyedQueue();
  private bot: TelegramUser | null = null;
  private ready = false;

  constructor(private readonly context: ListenerContext) {
    this.api = new TelegramApi(String(context.credentials.accessToken));
    void this.run();
  }

  destroy() {
    this.controller.abort();
  }

  private get id() {
    return this.context.id;
  }

  private async run() {
    const { signal } = this.controller;
    let failures = 0;
    while (!signal.aborted) {
      try {
        if (!this.bot) {
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
          const info = await this.api.call<{ url: string }>("getWebhookInfo", {}, timeout);
          if (info.url) throw new Error("Telegram already has a webhook. Disconnect it before starting long polling.");
          this.bot = await this.api.call<TelegramUser>("getMe", {}, timeout);
          await markChannelReady(this.id);
          this.ready = true;
        }
        const offset = Number(await redisCommandClient.get(offsetKey(this.id))) || undefined;
        const updates = await this.api.call<TelegramUpdate[]>("getUpdates", {
          offset, limit: 16,
          timeout: POLL_TIMEOUT_SEC,
          allowed_updates: ALLOWED_UPDATES,
        }, AbortSignal.any([signal, AbortSignal.timeout((POLL_TIMEOUT_SEC + 10) * 1000)]));
        const handled = await Promise.allSettled(updates.map((update) =>
          this.queue.push(chatKeyOf(update), () => this.processUpdate(update, signal))));
        const failed = handled.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
        signal.throwIfAborted();
        const last = updates.at(-1);
        if (last) await redisCommandClient.set(offsetKey(this.id), String(last.update_id + 1), "EX", OFFSET_TTL_SEC);
        failures = 0;
        if (!this.ready) {
          this.ready = true;
          logger.info(`[Telegram:${this.id}] polling as @${this.bot.username ?? this.bot.id}`);
          void markChannelReady(this.id).catch(() => undefined);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof TelegramApiError && error.unauthorized) {
          this.context.refused("Telegram no longer accepts this bot token");
          return;
        }
        failures += 1;
        // 409: another poller holds the bot for a moment, as when the connection moves between nodes.
        if (failures >= 3 || !(error instanceof TelegramApiError && error.status === 409)) {
          this.ready = false;
          void markChannelDegraded(this.id, error).catch(() => undefined);
        }
        logger.warn(`[Telegram:${this.id}] polling failed (${failures})`, { error: error instanceof Error ? error.message : String(error) });
        const wait = error instanceof TelegramApiError && error.retryAfterSec ? error.retryAfterSec : Math.min(30, 2 ** failures);
        await delay(wait * 1000, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  private async processUpdate(update: TelegramUpdate, signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        await this.handle(update);
        return;
      } catch (error) {
        signal.throwIfAborted();
        const wait = UPDATE_RETRY_SECONDS[attempt];
        if (wait !== undefined) {
          await delay(wait * 1000, undefined, { signal });
          continue;
        }
        // Do not confirm the batch to Telegram until even an unprocessable update is recoverable.
        await redisCommandClient.eval(`
          redis.call('XADD', KEYS[1], 'MAXLEN', '~', 1000, '*', 'connectionId', ARGV[1], 'update', ARGV[2])
          redis.call('XTRIM', KEYS[1], 'MINID', ARGV[3])
          return redis.call('EXPIRE', KEYS[1], 86400)
        `, 1, "stream:gateway:telegram:failed", this.id, JSON.stringify(update), `${Date.now() - 86_400_000}-0`);
        logger.error(`[Telegram:${this.id}] archived failed update`, { updateId: update.update_id, error });
        return;
      }
    }
  }

  private async handle(update: TelegramUpdate) {
    if (update.message) return this.handleMessage(update.message);
    if (update.callback_query) {
      const query = update.callback_query;
      void this.api.call("answerCallbackQuery", { callback_query_id: query.id }).catch(() => undefined);
      if (!query.message) return;
      return this.context.event({
        id: `u${update.update_id}`,
        type: "interaction",
        scope: [String(query.message.chat.id)],
        messageId: String(query.message.message_id),
        actor: actorOf(query.from),
        data: { value: query.data ?? null },
      });
    }
    for (const event of reactionEvents(update)) await this.context.event(event);
    const membership = update.my_chat_member
      ? membershipEvent(update.update_id, update.my_chat_member, "bot")
      : update.chat_member ? membershipEvent(update.update_id, update.chat_member, "member") : null;
    if (membership) await this.context.event(membership);
  }

  private async handleMessage(message: TelegramMessage) {
    const sender = message.from;
    if (!sender || sender.is_bot || !this.bot) return;
    const chatId = String(message.chat.id);
    const direct = message.chat.type === "private";
    const raw = message.text ?? message.caption ?? "";
    const admission = await this.context.admit({
      scope: [chatId],
      direct,
      mentioned: addressedTo(this.bot, message),
      names: { [chatId]: chatTitle(message.chat) },
    });
    if (!admission) return;

    const thread = message.is_topic_message ? message.message_thread_id : undefined;
    if (admission.chat) {
      void this.api.call("sendChatAction", { chat_id: chatId, action: "typing", message_thread_id: thread }).catch(() => undefined);
    }
    const handle = this.bot.username ? new RegExp(`@${this.bot.username}\\b`, "gi") : null;
    let text = (handle ? raw.replace(handle, "") : raw).trim();
    const quoted = message.reply_to_message && message.reply_to_message.from?.id !== this.bot.id
      ? (message.reply_to_message.text ?? message.reply_to_message.caption ?? "").trim()
      : "";
    if (quoted) text = `[Quoted message]\n${quoted}\n\n${text}`.trim();
    const command = resolveChannelCommand(text);
    const bindingKey = thread ? `telegram:${chatId}:${thread}` : `telegram:${chatId}`;
    const base = {
      eventId: randomUUID(),
      timestamp: Date.now(),
      channelId: admission.channelId,
      provider: "telegram" as const,
      externalChatId: chatId,
      externalMessageId: String(message.message_id),
      bindingKey,
      binding: { key: bindingKey },
      conversation: { id: `${this.bot.id}:${chatId}`, kind: chatKindOf(direct, Boolean(thread)), meta: { kind: message.chat.type, ...(thread ? { threadId: thread } : {}) } },
      message: { parentMessageId: null },
      sender: { id: String(sender.id), name: fullName(sender) || sender.username },
      content: (text ? [{ type: "text", text }] : []) as ContentBlock[],
      meta: { chatType: message.chat.type },
    } satisfies Omit<GatewayInboundEvent, "eventType" | "command">;
    const event: GatewayInboundEvent = command ? { ...base, eventType: "channel_command", command } : { ...base, eventType: "message_create" };
    if (admission.chat && !command) {
      const media = await this.media(message, event).catch((error) => {
        logger.warn(`[Telegram:${this.id}] failed to bring in attachments`, { error: error instanceof Error ? error.message : String(error) });
        return [] as ContentBlock[];
      });
      event.content = [...event.content, ...media];
    }
    if (event.content.length === 0) event.content = [{ type: "text", text: "[Message]" }];
    await this.context.emit(event);
  }

  private filesOf(message: TelegramMessage): Array<{ ref: TelegramFileRef; kind: "image" | "file" }> {
    const photo = message.photo?.at(-1);
    const files: Array<{ ref: TelegramFileRef; kind: "image" | "file" }> = photo ? [{ ref: photo, kind: "image" }] : [];
    for (const ref of [message.document, message.audio, message.voice, message.video, message.video_note, message.animation]) {
      if (ref) files.push({ ref, kind: "file" });
    }
    return files;
  }

  private async media(message: TelegramMessage, event: GatewayInboundEvent): Promise<ContentBlock[]> {
    const images: InboundDownloadedImage[] = [];
    const files: InboundDownloadedFile[] = [];
    const blocks: ContentBlock[] = [];
    for (const [index, { ref, kind }] of this.filesOf(message).slice(0, MEDIA_MAX_COUNT).entries()) {
      const name = sanitizeFilename(ref.file_name, `telegram-${kind}-${index + 1}`);
      if ((ref.file_size ?? 0) > BOT_FILE_MAX_BYTES) {
        blocks.push({ type: "text", text: `[Attachment too large for a bot to download: ${name}]` });
        continue;
      }
      try {
        const url = await this.api.fileUrl(ref.file_id);
        if (!url) throw new Error("Telegram gave no file path");
        const downloaded = await downloadInboundUrl({ url, maxBytes: BOT_FILE_MAX_BYTES, label: `telegram:${this.id}:file`, allowedHosts: [TELEGRAM_FILE_HOST] });
        const imageType = kind === "image" ? detectImageMimeType(downloaded.buffer) : null;
        if (imageType) images.push({ id: `image-${index}`, buffer: downloaded.buffer, mediaType: imageType, filename: `${name}.${imageType.split("/")[1]}` });
        else files.push({ id: `file-${index}`, buffer: downloaded.buffer, mediaType: ref.mime_type ?? downloaded.mediaType, name, relativePath: name });
      } catch (error) {
        logger.warn(`[Telegram:${this.id}] attachment download failed`, { error: error instanceof Error ? error.message : String(error) });
        blocks.push({ type: "text", text: kind === "image" ? "[Image unavailable]" : `[Attachment unavailable: ${name}]` });
      }
    }
    if (images.length === 0 && files.length === 0) return blocks;
    const ingested = await ingestInboundMedia({ event, source: "telegram", images, files, label: `telegram:${this.id}` });
    return [...blocks, ...ingested.blocks];
  }

  async deliver(cmd: PlannedGatewayOutboundCommand, admission: Admission, context?: GatewayOutboundContext): Promise<GatewayOutboundResult> {
    const plan = buildEditableDeliveryPlan(cmd, admission.config as TelegramChannelConfig | null, CHUNK_LIMIT);
    if (!plan.primaryText.trim() && plan.files.length === 0) return { success: true };
    const chatId = cmd.externalChatId;
    const topic = String(cmd.meta?.bindingKey ?? "").match(/^telegram:-?\d+:(\d+)$/)?.[1];
    const thread = topic ? Number(topic) : undefined;
    try {
      return await deliverEditable({
        id: this.id, chat: cmd.externalChatId, plan, throttle: this.throttle,
        edit: (target, text) => this.edit(chatId, Number(target), text, plan.final),
        send: (text, replyTo) => this.send(chatId, text, replyTo, plan.final, thread),
        image: async (photo) => (await this.api.call<TelegramMessage>("sendPhoto", { chat_id: chatId, message_thread_id: thread, photo })).message_id,
      }, context);
    } catch (error) {
      if (error instanceof OutboundDeliveryUnknownError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[Telegram:${this.id}] failed to deliver to ${chatId}`, { error: message });
      return { success: false, error: message, retryable: !(error instanceof TelegramApiError && error.status === 403) };
    }
  }

  private async send(chatId: string, markdown: string, replyTo: string | undefined, final: boolean, thread?: number): Promise<number | null> {
    const reply = replyTo && /^\d+$/.test(replyTo) ? { reply_parameters: { message_id: Number(replyTo), allow_sending_without_reply: true } } : {};
    const sent = await this.formatted(markdown, final, (text, html) => this.api.call<TelegramMessage>("sendMessage", {
      chat_id: chatId,
      message_thread_id: thread,
      text,
      ...(html ? { parse_mode: "HTML" } : {}),
      link_preview_options: { is_disabled: true },
      ...reply,
    }));
    return sent?.message_id ?? null;
  }

  private async edit(chatId: string, messageId: number, markdown: string, final: boolean): Promise<boolean> {
    try {
      await this.formatted(markdown, final, (text, html) => this.api.call("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(html ? { parse_mode: "HTML" } : {}),
        link_preview_options: { is_disabled: true },
      }));
      return true;
    } catch (error) {
      if (error instanceof TelegramApiError && error.status === 400) {
        if (/not modified/i.test(error.description)) return true;
        if (/not found|can't be edited/i.test(error.description)) return false;
      }
      throw error;
    }
  }

  private async formatted<T>(markdown: string, final: boolean, call: (text: string, html: boolean) => Promise<T>): Promise<T | null> {
    const html = telegramHtml(markdown);
    const plain = splitPlannedMessage(markdown, MESSAGE_LIMIT)[0] ?? markdown.slice(0, MESSAGE_LIMIT);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return html && html.length <= MESSAGE_LIMIT ? await call(html, true).catch((error) => {
          if (error instanceof TelegramApiError && error.status === 400 && /parse entities/i.test(error.description)) return call(plain, false);
          throw error;
        }) : await call(plain, false);
      } catch (error) {
        if (!(error instanceof TelegramApiError && error.status === 429)) throw error;
        if (!final) return null;
        if (attempt > 0 || (error.retryAfterSec ?? 0) > RETRY_AFTER_MAX_SEC) throw error;
        await delay((error.retryAfterSec ?? 1) * 1000);
      }
    }
  }
}
