import type { ConnectionEventType } from "@cohub/protocol";
import * as z from "zod";
import {
  CredentialsRejectedError,
  defineAction,
  downloadOf,
  requireUpload,
  ServiceResponseError,
  uploadBlob,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorEventDefinition,
  type ConnectorUpload,
  type ListedChat,
} from "./connector.js";
import { FEISHU_APP_FIELDS, FEISHU_APP_REJECTED, feishuCall, feishuData, feishuFailure, feishuHosts, pageOf } from "./feishu-api.js";

type BotInfo = { app_name?: string; avatar_url?: string; open_id?: string };

const CHAT_PAGES = 5;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const RECEIVER_TYPES = ["chat_id", "open_id", "union_id", "user_id", "email"] as const;
const MESSAGE_TYPES = ["text", "post", "interactive", "image", "file", "share_chat", "share_user"] as const;

const messageBody = {
  text: z.string().min(1).max(30_000).optional().describe("Plain text to send; shorthand for msgType text"),
  msgType: z.enum(MESSAGE_TYPES).optional(),
  content: z.union([z.string().min(1), z.record(z.string(), z.unknown())]).optional()
    .describe("Feishu message content for msgType, as an object or JSON string, e.g. a card for interactive"),
};

type MessageInput = { text?: string; msgType?: string; content?: unknown };

const isOneMessage = ({ text, msgType, content }: MessageInput) =>
  text !== undefined ? msgType === undefined && content === undefined : msgType !== undefined && content !== undefined;

const withMessage = <T extends z.ZodRawShape>(shape: T) => z.object({ ...shape, ...messageBody })
  .refine((input) => isOneMessage(input as MessageInput), "Pass either text, or msgType with content");

function message(input: { text?: string; msgType?: string; content?: string | Record<string, unknown> }) {
  if (input.text !== undefined) return { msg_type: "text", content: JSON.stringify({ text: input.text }) };
  return { msg_type: input.msgType, content: typeof input.content === "string" ? input.content : JSON.stringify(input.content) };
}

function sent(data: Record<string, unknown>) {
  return { messageId: data.message_id ?? null, chatId: data.chat_id ?? null, createTime: data.create_time ?? null };
}

const messageId = z.string().min(1).describe("The message id (om_…)");

const FILE_TYPES: Record<string, string> = { opus: "opus", mp4: "mp4", pdf: "pdf", doc: "doc", docx: "doc", xls: "xls", xlsx: "xls", ppt: "ppt", pptx: "ppt" };
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "heic"]);

async function uploadMessageMedia(context: ConnectorContext, file: ConnectorUpload, as: "auto" | "image" | "file") {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const image = as === "image" || (as === "auto" && (file.mediaType.startsWith("image/") || IMAGE_EXTENSIONS.has(extension)) && file.bytes.byteLength <= IMAGE_MAX_BYTES);
  const form = new FormData();
  if (image) {
    form.set("image_type", "message");
    form.set("image", uploadBlob(file), file.name);
    const data = await feishuData(context, "/im/v1/images", { method: "POST", body: form });
    return { msg_type: "image", content: JSON.stringify({ image_key: data.image_key }) };
  }
  const fileType = FILE_TYPES[extension] ?? "stream";
  form.set("file_type", fileType);
  form.set("file_name", file.name);
  form.set("file", uploadBlob(file), file.name);
  const data = await feishuData(context, "/im/v1/files", { method: "POST", body: form });
  const msgType = fileType === "opus" ? "audio" : fileType === "mp4" ? "media" : "file";
  return { msg_type: msgType, content: JSON.stringify({ file_key: data.file_key }) };
}

function messageOf(item: Record<string, unknown>) {
  const raw = (item.body as { content?: unknown } | undefined)?.content;
  let content: unknown = raw ?? null;
  if (typeof raw === "string") {
    try {
      content = JSON.parse(raw);
    } catch {}
  }
  return { ...item, content };
}

const EVENTS = {
  message: {
    description: "A message someone sent the bot: a direct message, or one that mentions it in a group (all group messages with im:message.group_msg). Feishu event im.message.receive_v1.",
    scopes: ["im:message.p2p_msg:readonly", "im:message.group_at_msg:readonly"],
  },
  "message.deleted": {
    description: "A message in a chat the bot is in was recalled. Feishu event im.message.recalled_v1.",
    scopes: ["im:message:readonly"],
  },
  "reaction.added": {
    description: "Someone reacted to a message in a chat the bot is in. Feishu event im.message.reaction.created_v1.",
    scopes: ["im:message.reactions:read"],
  },
  "reaction.removed": {
    description: "Someone took a reaction back. Feishu event im.message.reaction.deleted_v1.",
    scopes: ["im:message.reactions:read"],
  },
  interaction: {
    description: "Someone pressed a button or picked an option on a card the bot sent; data.value is the element's value. Feishu callback card.action.trigger.",
    scopes: [],
  },
  "bot.added": {
    description: "The bot was added to a group. Feishu event im.chat.member.bot.added_v1.",
    scopes: ["im:chat:read"],
  },
  "bot.removed": {
    description: "The bot was removed from a group. Feishu event im.chat.member.bot.deleted_v1.",
    scopes: ["im:chat:read"],
  },
  "member.joined": {
    description: "People joined a group the bot is in; data.users lists them. Feishu event im.chat.member.user.added_v1.",
    scopes: ["im:chat.members:read"],
  },
  "member.left": {
    description: "People left or were removed from a group the bot is in. Feishu events im.chat.member.user.deleted_v1 and im.chat.member.user.withdrawn_v1.",
    scopes: ["im:chat.members:read"],
  },
  "direct.opened": {
    description: "Someone opened a direct chat with the bot. Feishu event im.chat.access_event.bot_p2p_chat_entered_v1.",
    scopes: [],
  },
  "document.edited": {
    description: "A document someone subscribed to with the Feishu connection's subscribe_document_events was edited or renamed. Feishu events drive.file.edit_v1 and drive.file.title_updated_v1.",
    scopes: [],
  },
  "base.records_changed": {
    description: "Records changed in a Base someone subscribed to with subscribe_document_events; data.actions lists them. Feishu event drive.file.bitable_record_changed_v1.",
    scopes: [],
  },
  "calendar.changed": {
    description: "Events changed in a calendar someone subscribed to with the Feishu connection's subscribe_calendar_events. Feishu event calendar.calendar.event.changed_v4.",
    scopes: [],
  },
} satisfies Record<ConnectionEventType<"feishu_bot">, ConnectorEventDefinition>;

export const feishuBotConnector: ConnectorDefinition = {
  id: "feishu_bot",
  name: "Feishu Bot",
  fields: FEISHU_APP_FIELDS,
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      try {
        const envelope = await feishuCall({ settings: fields, fetch, signal }, "/auth/v3/tenant_access_token/internal", {
          method: "POST",
          body: { app_id: fields.appId, app_secret: fields.appSecret },
        });
        const token = envelope.tenant_access_token;
        if (typeof token !== "string" || !token) throw new ServiceResponseError(502, "No tenant_access_token in the response", envelope);
        return { accessToken: token, expiresAt: typeof envelope.expire === "number" ? Date.now() + envelope.expire * 1000 : null };
      } catch (error) {
        const code = error instanceof ServiceResponseError ? (error.body as { code?: unknown } | null)?.code : undefined;
        if (typeof code === "number" && FEISHU_APP_REJECTED.has(code)) throw new CredentialsRejectedError((error as Error).message);
        throw error;
      }
    },
  },
  scopes: {
    required: [],
    default: [
      "im:message:send_as_bot",
      "im:message:readonly",
      "im:message.p2p_msg:readonly",
      "im:message.group_at_msg:readonly",
      "im:resource",
      "im:chat:read",
      "im:message.reactions:read",
    ],
    supported: [
      "im:message:send_as_bot",
      "im:message:readonly",
      "im:message.p2p_msg:readonly",
      "im:message.group_at_msg:readonly",
      "im:message.group_msg",
      "im:resource",
      "im:chat:read",
      "im:chat.members:read",
      "im:message:update",
      "im:message:recall",
      "im:message.reactions:read",
      "im:message.reactions:write_only",
    ],
  },
  exclusive: false,
  app: (settings) => settings.appId || null,
  events: EVENTS,
  async identify(context) {
    const bot = (await feishuCall(context, "/bot/v3/info")).bot as BotInfo | undefined;
    return { accountId: context.settings.appId as string, label: bot?.app_name || (context.settings.appId as string), avatarUrl: bot?.avatar_url || null };
  },
  async chats(context) {
    const chats: ListedChat[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < CHAT_PAGES; page += 1) {
      const data = await feishuData(context, "/im/v1/chats", { query: { page_size: 100, page_token: pageToken } });
      for (const item of pageOf(data).items as Array<{ chat_id?: string; name?: string }>) {
        if (item.chat_id) chats.push({ id: item.chat_id, name: item.name || null, direct: false });
      }
      pageToken = typeof data.page_token === "string" && data.has_more === true ? data.page_token : undefined;
      if (!pageToken) break;
    }
    return chats;
  },
  actions: {
    send_message: defineAction({
      description: "Send a message as the bot to a chat it is in, or to a user in its organization. Use text for plain text, or msgType with content for rich text (post) and cards (interactive).",
      effect: "write",
      scopes: ["im:message:send_as_bot"],
      input: withMessage({
        receiveIdType: z.enum(RECEIVER_TYPES).default("chat_id"),
        receiveId: z.string().min(1).describe("The chat id (oc_…), or the user's id or email per receiveIdType"),
        uuid: z.string().min(1).max(50).optional().describe("Idempotency key: the same uuid within an hour sends once"),
      }),
      async run(context, input) {
        return sent(await feishuData(context, "/im/v1/messages", {
          method: "POST",
          query: { receive_id_type: input.receiveIdType },
          body: { receive_id: input.receiveId, ...message(input), uuid: input.uuid },
        }));
      },
    }),
    reply_message: defineAction({
      description: "Reply to a message as the bot, optionally in its thread.",
      effect: "write",
      scopes: ["im:message:send_as_bot"],
      input: withMessage({
        messageId: z.string().min(1).describe("The message id (om_…)"),
        inThread: z.boolean().optional(),
        uuid: z.string().min(1).max(50).optional(),
      }),
      async run(context, input) {
        return sent(await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`, {
          method: "POST",
          body: { ...message(input), reply_in_thread: input.inThread, uuid: input.uuid },
        }));
      },
    }),
    list_chats: defineAction({
      description: "Chats the bot is in.",
      effect: "read",
      scopes: ["im:chat:read"],
      input: z.object({ pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().min(1).optional() }),
      async run(context, input) {
        return pageOf(await feishuData(context, "/im/v1/chats", { query: { page_size: input.pageSize, page_token: input.pageToken } }));
      },
    }),
    get_chat: defineAction({
      description: "A chat's name, description, owner and member counts.",
      effect: "read",
      scopes: ["im:chat:read"],
      input: z.object({ chatId: z.string().min(1).describe("The chat id (oc_…)") }),
      async run(context, input) {
        return feishuData(context, `/im/v1/chats/${encodeURIComponent(input.chatId)}`);
      },
    }),
    list_messages: defineAction({
      description: "Messages in a chat the bot is in, newest first by default, with parsed content. Times are Unix seconds.",
      effect: "read",
      scopes: ["im:message:readonly", "im:message.group_msg"],
      input: z.object({
        chatId: z.string().min(1).describe("The chat id (oc_…)"),
        startTime: z.number().int().nonnegative().optional(),
        endTime: z.number().int().nonnegative().optional(),
        order: z.enum(["newest", "oldest"]).default("newest"),
        pageSize: z.number().int().min(1).max(50).optional(),
        pageToken: z.string().min(1).optional(),
      }),
      async run(context, input) {
        const page = pageOf(await feishuData(context, "/im/v1/messages", {
          query: {
            container_id_type: "chat",
            container_id: input.chatId,
            start_time: input.startTime,
            end_time: input.endTime,
            sort_type: input.order === "newest" ? "ByCreateTimeDesc" : "ByCreateTimeAsc",
            page_size: input.pageSize,
            page_token: input.pageToken,
          },
        }));
        return { ...page, items: (page.items as Array<Record<string, unknown>>).map(messageOf) };
      },
    }),
    get_message: defineAction({
      description: "A message as Feishu gives it, with content parsed. For a merged forward, forwarded lists the messages it carries.",
      effect: "read",
      scopes: ["im:message:readonly"],
      input: z.object({ messageId }),
      async run(context, input) {
        const data = await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}`);
        const items = (Array.isArray(data.items) ? data.items : []) as Array<Record<string, unknown>>;
        const [message, ...forwarded] = items.map(messageOf);
        if (!message) throw new ServiceResponseError(404, `Message ${input.messageId} was not found`, data);
        return { ...message, forwarded };
      },
    }),
    edit_message: defineAction({
      description: "Edit a message the bot sent: text or post in place, or replace an interactive card's content (cards need update_multi or a shared card).",
      effect: "write",
      scopes: ["im:message:update"],
      input: withMessage({ messageId }),
      async run(context, input) {
        const body = message(input);
        const path = `/im/v1/messages/${encodeURIComponent(input.messageId)}`;
        if (body.msg_type === "interactive") await feishuData(context, path, { method: "PATCH", body: { content: body.content } });
        else await feishuData(context, path, { method: "PUT", body });
        return { messageId: input.messageId };
      },
    }),
    recall_message: defineAction({
      description: "Recall (delete) a message the bot sent.",
      effect: "write",
      scopes: ["im:message:recall"],
      input: z.object({ messageId }),
      async run(context, input) {
        await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}`, { method: "DELETE" });
        return { messageId: input.messageId };
      },
    }),
    add_reaction: defineAction({
      description: "React to a message as the bot. emoji is a Feishu emoji type such as THUMBSUP, OK, DONE or SMILE. Keep reactionId to take it back.",
      effect: "write",
      scopes: ["im:message.reactions:write_only"],
      input: z.object({ messageId, emoji: z.string().min(1).max(64) }),
      async run(context, input) {
        const data = await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}/reactions`, {
          method: "POST",
          body: { reaction_type: { emoji_type: input.emoji } },
        });
        return { reactionId: data.reaction_id ?? null };
      },
    }),
    remove_reaction: defineAction({
      description: "Take back a reaction the bot added.",
      effect: "write",
      scopes: ["im:message.reactions:write_only"],
      input: z.object({ messageId, reactionId: z.string().min(1) }),
      async run(context, input) {
        await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}/reactions/${encodeURIComponent(input.reactionId)}`, { method: "DELETE" });
        return { reactionId: input.reactionId };
      },
    }),
    list_chat_members: defineAction({
      description: "People in a chat the bot is in (bots are not listed).",
      effect: "read",
      scopes: ["im:chat.members:read"],
      input: z.object({ chatId: z.string().min(1).describe("The chat id (oc_…)"), pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().min(1).optional() }),
      async run(context, input) {
        const data = await feishuData(context, `/im/v1/chats/${encodeURIComponent(input.chatId)}/members`, {
          query: { member_id_type: "open_id", page_size: input.pageSize, page_token: input.pageToken },
        });
        return { ...pageOf(data), memberTotal: data.member_total ?? null };
      },
    }),
    send_file: defineAction({
      description: "Send a file as the bot: images show inline, .opus as voice, .mp4 as video, anything else as a file. Up to 30 MB (images 10 MB). Send to a chat or user, or reply to a message.",
      effect: "write",
      scopes: ["im:message:send_as_bot", "im:resource"],
      file: "upload",
      input: z.object({
        receiveIdType: z.enum(RECEIVER_TYPES).default("chat_id"),
        receiveId: z.string().min(1).optional().describe("The chat id (oc_…), or the user's id or email per receiveIdType; omit when replying"),
        replyTo: z.string().min(1).optional().describe("A message to reply to instead"),
        inThread: z.boolean().optional(),
        as: z.enum(["auto", "image", "file"]).default("auto"),
      }).refine((input) => Boolean(input.receiveId) !== Boolean(input.replyTo), "Pass receiveId or replyTo"),
      async run(context, input, file) {
        const media = await uploadMessageMedia(context, requireUpload(file), input.as);
        if (input.replyTo) {
          return sent(await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.replyTo)}/reply`, {
            method: "POST",
            body: { ...media, reply_in_thread: input.inThread },
          }));
        }
        return sent(await feishuData(context, "/im/v1/messages", {
          method: "POST",
          query: { receive_id_type: input.receiveIdType },
          body: { receive_id: input.receiveId, ...media },
        }));
      },
    }),
    download_resource: defineAction({
      description: "Download an image, file, voice or video from a message, by its key (image_key or file_key in the message content). Files the bot sent itself cannot be downloaded this way.",
      effect: "read",
      scopes: ["im:resource"],
      file: "download",
      input: z.object({
        messageId,
        key: z.string().min(1).describe("image_key (img_…) or file_key (file_…)"),
        type: z.enum(["image", "file"]).optional().describe("Defaults from the key: img_ is an image"),
      }),
      async run(context, input) {
        const type = input.type ?? (input.key.startsWith("img_") ? "image" : "file");
        const url = `${feishuHosts(context.settings).open}/im/v1/messages/${encodeURIComponent(input.messageId)}/resources/${encodeURIComponent(input.key)}?type=${type}`;
        const response = await context.fetch(url, { headers: { Authorization: `Bearer ${context.accessToken}` }, signal: context.signal });
        // Feishu answers a failure as JSON without a file name; a .json attachment carries one.
        const failed = !response.ok || (response.headers.get("content-type")?.includes("application/json") && !response.headers.get("content-disposition"));
        if (failed) throw feishuFailure(response.status, await response.json().catch(() => null));
        return downloadOf(response, input.key);
      },
    }),
  },
};
