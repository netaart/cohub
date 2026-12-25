import * as z from "zod";
import { type ConnectorActionDefinition, type ConnectorContext, defineAction, downloadOf, ServiceResponseError } from "../connector.js";
import { feishuData, feishuFile, pageOf } from "./api.js";

export const RECEIVER_TYPES = ["chat_id", "open_id", "union_id", "user_id", "email"] as const;
const MESSAGE_TYPES = ["text", "post", "interactive", "image", "media", "audio", "file", "share_chat", "share_user"] as const;

function isJsonObject(text: string) {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

const messageBody = {
  text: z.string().min(1).max(30_000).optional().describe("Plain text to send; shorthand for msgType text"),
  msgType: z.enum(MESSAGE_TYPES).optional(),
  content: z.union([z.string().refine(isJsonObject, "A content string must be a JSON object, such as {\"text\":\"hi\"}"), z.record(z.string(), z.unknown())]).optional()
    .describe("Feishu message content for msgType, as an object or JSON string, e.g. a card for interactive"),
};

type MessageInput = { text?: string; msgType?: string; content?: unknown };

const isOneMessage = ({ text, msgType, content }: MessageInput) =>
  text !== undefined ? msgType === undefined && content === undefined : msgType !== undefined && content !== undefined;

export const withMessage = <T extends z.ZodRawShape>(shape: T) => z.object({ ...shape, ...messageBody })
  .refine((input) => isOneMessage(input as MessageInput), "Pass either text, or msgType with content");

export function message(input: { text?: string; msgType?: string; content?: string | Record<string, unknown> }) {
  if (input.text !== undefined) return { msg_type: "text", content: JSON.stringify({ text: input.text }) };
  return { msg_type: input.msgType, content: typeof input.content === "string" ? input.content : JSON.stringify(input.content) };
}

export function sent(data: Record<string, unknown>) {
  return { messageId: data.message_id ?? null, chatId: data.chat_id ?? null, createTime: data.create_time ?? null };
}

export const messageId = z.string().min(1).describe("The message id (om_…)");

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

export const historyInput = z.object({
  chatId: z.string().min(1).describe("The chat id (oc_…)"),
  startTime: z.number().int().nonnegative().optional(),
  endTime: z.number().int().nonnegative().optional(),
  order: z.enum(["newest", "oldest"]).default("newest"),
  pageSize: z.number().int().min(1).max(50).optional(),
  pageToken: z.string().min(1).optional(),
});

export async function listMessages(context: ConnectorContext, input: z.output<typeof historyInput>) {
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
}

export async function getMessage(context: ConnectorContext, id: string) {
  const data = await feishuData(context, `/im/v1/messages/${encodeURIComponent(id)}`);
  const items = (Array.isArray(data.items) ? data.items : []) as Array<Record<string, unknown>>;
  const [found, ...forwarded] = items.map(messageOf);
  if (!found) throw new ServiceResponseError(404, `Message ${id} was not found`, data);
  return { ...found, forwarded };
}

export const resourceInput = z.object({
  messageId,
  key: z.string().min(1).describe("image_key (img_…) or file_key (file_…)"),
  type: z.enum(["image", "file"]).optional().describe("Defaults from the key: img_ is an image"),
});

export async function downloadResource(context: ConnectorContext, input: z.output<typeof resourceInput>) {
  const type = input.type ?? (input.key.startsWith("img_") ? "image" : "file");
  const response = await feishuFile(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}/resources/${encodeURIComponent(input.key)}`, { type });
  return downloadOf(response, input.key);
}

const READ = ["im:message:readonly", "im:message.p2p_msg:get_as_user", "im:message.group_msg:get_as_user"];
const SEND = ["im:message", "im:message.send_as_user"];

type Found = { id?: string; display_info?: string; meta_data?: Record<string, unknown> };

export const messagesActions: Record<string, ConnectorActionDefinition> = {
  search_people: defineAction({
    description: "Find people by name or email. chatId is your one-to-one chat with them (null if you never chatted): pass it to list_messages.",
    effect: "read",
    scopes: ["contact:user:search"],
    input: z.object({ query: z.string().min(1).max(50), pageSize: z.number().int().min(1).max(30).optional(), pageToken: z.string().min(1).optional() }),
    async run(context, input) {
      const page = pageOf(await feishuData(context, "/contact/v3/users/search", {
        method: "POST",
        query: { page_size: input.pageSize, page_token: input.pageToken },
        body: { query: input.query },
      }));
      return {
        ...page,
        items: (page.items as Found[]).map(({ id, display_info, meta_data }) => ({ openId: id ?? null, name: display_info ?? null, chatId: meta_data?.chat_id || null, ...meta_data })),
      };
    },
  }),
  list_chats: defineAction({
    description: "Group chats you are in, or chats matching query.",
    effect: "read",
    scopes: ["im:chat:read"],
    input: z.object({ query: z.string().min(1).max(64).optional(), pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().min(1).optional() }),
    async run(context, input) {
      return pageOf(await feishuData(context, input.query ? "/im/v1/chats/search" : "/im/v1/chats", {
        query: { query: input.query, page_size: input.pageSize, page_token: input.pageToken },
      }));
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
    description: "Messages in a group or one-to-one chat you are in, newest first by default, with parsed content. Times are Unix seconds. For a chat with one person, find its chatId with search_people.",
    effect: "read",
    scopes: READ,
    input: historyInput,
    async run(context, input) {
      return listMessages(context, input);
    },
  }),
  get_message: defineAction({
    description: "A message as Feishu gives it, with content parsed. For a merged forward, forwarded lists the messages it carries.",
    effect: "read",
    scopes: READ,
    input: z.object({ messageId }),
    async run(context, input) {
      return getMessage(context, input.messageId);
    },
  }),
  search_messages: defineAction({
    description: "Search messages in your chats. Each hit has messageId, chatId and a snippet; read one with get_message. Times are ISO 8601.",
    effect: "read",
    scopes: ["search:message"],
    input: z.object({
      query: z.string().max(50).default(""),
      chatIds: z.array(z.string().min(1)).max(20).optional(),
      fromOpenIds: z.array(z.string().min(1)).max(20).optional().describe("Senders' open ids (ou_…)"),
      chatType: z.enum(["group", "p2p"]).optional(),
      startTime: z.string().min(1).optional(),
      endTime: z.string().min(1).optional(),
      pageSize: z.number().int().min(1).max(50).optional(),
      pageToken: z.string().min(1).optional(),
    }),
    async run(context, input) {
      const timeRange = input.startTime || input.endTime ? { start_time: input.startTime, end_time: input.endTime } : undefined;
      const page = pageOf(await feishuData(context, "/im/v1/messages/search", {
        method: "POST",
        query: { page_size: input.pageSize, page_token: input.pageToken },
        body: { query: input.query, filter: { chat_ids: input.chatIds, from_ids: input.fromOpenIds, chat_type: input.chatType, time_range: timeRange } },
      }));
      return {
        ...page,
        items: (page.items as Found[]).map(({ display_info, meta_data }) => ({ messageId: meta_data?.message_id ?? null, chatId: meta_data?.chat_id ?? null, snippet: display_info ?? null, ...meta_data })),
      };
    },
  }),
  download_resource: defineAction({
    description: "Download an image, file, voice or video from a message in your chats. Pass its key (image_key or file_key in the message content).",
    effect: "read",
    scopes: ["im:message:readonly"],
    file: "download",
    input: resourceInput,
    async run(context, input) {
      return downloadResource(context, input);
    },
  }),
  send_message: defineAction({
    description: "Send a message as you to a chat, or to a person by open id or email. Use text for plain text, or msgType with content for rich text (post) and cards (interactive). Feishu usually refuses external groups (code 230027): send those from its app, or as a bot that is in the group.",
    effect: "write",
    scopes: SEND,
    input: withMessage({
      receiveIdType: z.enum(RECEIVER_TYPES).default("chat_id"),
      receiveId: z.string().min(1).describe("The chat id (oc_…), or the person's id or email per receiveIdType"),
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
    description: "Reply to a message as you, optionally in its thread. Feishu usually refuses external groups, as with send_message.",
    effect: "write",
    scopes: SEND,
    input: withMessage({ messageId, inThread: z.boolean().optional(), uuid: z.string().min(1).max(50).optional() }),
    async run(context, input) {
      return sent(await feishuData(context, `/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`, {
        method: "POST",
        body: { ...message(input), reply_in_thread: input.inThread, uuid: input.uuid },
      }));
    },
  }),
};
