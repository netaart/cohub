import { randomUUID } from "node:crypto";
import { createLogger } from "@cohub/infra/logging";
import { chatKindOf } from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import type { GatewayInboundEvent, PlannedGatewayOutboundCommand } from "@cohub/protocol/gateway";
import { resolveChannelCommand } from "../../channel-commands.js";
import { markChannelDegraded, markChannelError, markChannelReady } from "../../channel-health.js";
import { downloadInboundUrl, ingestInboundMedia, type InboundDownloadedFile, type InboundDownloadedImage } from "../../media/inbound-attachments.js";
import { detectImageMimeType, sanitizeFilename } from "../../media/mime.js";
import { buildEditableDeliveryPlan } from "../../session-output-planner.js";
import type { Admission, ConnectorListener, GatewayOutboundContext, GatewayOutboundResult, ListenerContext } from "../base.js";
import { DingTalkApi, DingTalkApiError } from "./api.js";
import { chatOf, markdownTitle, robotAttachments, robotText, type RobotMessage } from "./rules.js";
import { DingTalkStream, ROBOT_TOPIC } from "./stream.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const CHUNK_LIMIT = 4000;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
const MEDIA_MAX_COUNT = 8;

export class DingTalkListener implements ConnectorListener {
  private readonly api: DingTalkApi;
  private readonly stream: DingTalkStream;

  constructor(private readonly context: ListenerContext) {
    this.api = new DingTalkApi({ clientId: String(context.credentials.clientId), clientSecret: String(context.credentials.clientSecret) });
    this.stream = new DingTalkStream({
      api: this.api,
      onCallback: (topic, data) => topic === ROBOT_TOPIC ? this.message(data as RobotMessage) : Promise.resolve(),
      onReady: () => {
        logger.info(`[DingTalk:${this.id}] stream connected`);
        void markChannelReady(this.id).catch(() => undefined);
      },
      onError: (error, attempts) => void this.failed(error, attempts),
    });
    this.stream.start();
  }

  destroy() {
    this.stream.stop();
  }

  private async failed(error: unknown, attempts: number) {
    logger.warn(`[DingTalk:${this.id}] stream failed (${attempts})`, { error: error instanceof Error ? error.message : String(error) });
    if (error instanceof DingTalkApiError && error.client) {
      if (!await this.api.acceptsCredentials().catch(() => true)) {
        this.stream.stop();
        this.context.refused("DingTalk no longer accepts this app's Client ID and Client Secret");
        return;
      }
      void markChannelError(this.id, `${error.message}. Check that the robot receives messages in Stream mode and the app is published.`).catch(() => undefined);
      return;
    }
    if (attempts >= 2) void markChannelDegraded(this.id, error).catch(() => undefined);
  }

  private get id() {
    return this.context.id;
  }

  private async message(message: RobotMessage) {
    const chat = chatOf(message);
    if (!chat || !message.msgId) return;
    const admission = await this.context.admit({
      scope: [chat.id],
      direct: chat.direct,
      mentioned: !chat.direct,
      names: { [chat.id]: chat.direct ? message.senderNick ?? null : message.conversationTitle ?? null },
    });
    if (!admission) return;
    const text = robotText(message);
    const command = resolveChannelCommand(text);
    const bindingKey = `dingtalk:${chat.id}`;
    const base = {
      eventId: randomUUID(),
      timestamp: Date.now(),
      channelId: admission.channelId,
      provider: "dingtalk" as const,
      externalChatId: chat.id,
      externalMessageId: message.msgId,
      bindingKey,
      binding: { key: bindingKey },
      conversation: { id: `${this.id}:${chat.id}`, kind: chatKindOf(chat.direct, false), meta: { kind: chat.direct ? "direct" : "group" } },
      message: { parentMessageId: null },
      sender: { id: message.senderStaffId ?? message.senderId ?? "unknown", name: message.senderNick },
      content: (text ? [{ type: "text", text }] : []) as ContentBlock[],
      meta: { conversationType: message.conversationType },
    } satisfies Omit<GatewayInboundEvent, "eventType" | "command">;
    const event: GatewayInboundEvent = command ? { ...base, eventType: "channel_command", command } : { ...base, eventType: "message_create" };
    if (admission.chat && !command) {
      const media = await this.media(message, event).catch((error) => {
        logger.warn(`[DingTalk:${this.id}] failed to bring in attachments`, { error: error instanceof Error ? error.message : String(error) });
        return [] as ContentBlock[];
      });
      event.content = [...event.content, ...media];
    }
    if (event.content.length === 0) event.content = [{ type: "text", text: "[Message]" }];
    await this.context.emit(event);
  }

  private async media(message: RobotMessage, event: GatewayInboundEvent): Promise<ContentBlock[]> {
    const images: InboundDownloadedImage[] = [];
    const files: InboundDownloadedFile[] = [];
    const blocks: ContentBlock[] = [];
    for (const [index, attachment] of robotAttachments(message).slice(0, MEDIA_MAX_COUNT).entries()) {
      const name = sanitizeFilename(attachment.name, `dingtalk-${attachment.kind}-${index + 1}`);
      try {
        const url = await this.api.downloadUrl(attachment.downloadCode);
        if (!url) throw new Error("DingTalk gave no download link");
        const downloaded = await downloadInboundUrl({ url, maxBytes: FILE_MAX_BYTES, label: `dingtalk:${this.id}:file` });
        const imageType = attachment.kind === "image" ? detectImageMimeType(downloaded.buffer) : null;
        if (imageType) images.push({ id: `image-${index}`, buffer: downloaded.buffer, mediaType: imageType, filename: `${name}.${imageType.split("/")[1]}` });
        else files.push({ id: `file-${index}`, buffer: downloaded.buffer, mediaType: downloaded.mediaType, name, relativePath: name });
      } catch (error) {
        logger.warn(`[DingTalk:${this.id}] attachment download failed`, { error: error instanceof Error ? error.message : String(error) });
        blocks.push({ type: "text", text: attachment.kind === "image" ? "[Image unavailable]" : `[Attachment unavailable: ${name}]` });
      }
    }
    if (images.length === 0 && files.length === 0) return blocks;
    const ingested = await ingestInboundMedia({ event, source: "dingtalk", images, files, label: `dingtalk:${this.id}` });
    return [...blocks, ...ingested.blocks];
  }

  async deliver(cmd: PlannedGatewayOutboundCommand, _admission: Admission, context?: GatewayOutboundContext): Promise<GatewayOutboundResult> {
    if (cmd.meta?.sessionOutput?.type === "session.turn.patch") return { success: true };
    const plan = buildEditableDeliveryPlan(cmd, null, CHUNK_LIMIT);
    try {
      let last: string | undefined;
      const send = (key: string, type: string, params: Record<string, string>) => {
        const post = () => this.api.send(cmd.externalChatId, type, params).then((reply) => reply.processQueryKey);
        return context ? context.checkpoint(key, post) : post();
      };
      for (const [index, text] of [plan.primaryText, ...plan.continuationChunks].entries()) {
        if (text.trim()) last = await send(`text-${index}`, "sampleMarkdown", { title: markdownTitle(text), text });
      }
      for (const [index, url] of plan.files.entries()) last = await send(`image-${index}`, "sampleImageMsg", { photoURL: url });
      return { success: true, ...(last ? { externalMessageId: last } : {}) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[DingTalk:${this.id}] failed to deliver to ${cmd.externalChatId}`, { error: message });
      return { success: false, error: message, retryable: !(error instanceof DingTalkApiError && error.status < 500 && error.status !== 429) };
    }
  }
}
