import * as z from "zod";
import { CredentialsRejectedError, defineAction, ServiceResponseError, type ConnectorDefinition, type ListedChat } from "./connector.js";
import { FEISHU_APP_FIELDS, FEISHU_APP_REJECTED, feishuCall, feishuData, pageOf } from "./feishu-api.js";

type BotInfo = { app_name?: string; avatar_url?: string; open_id?: string };

const CHAT_PAGES = 5;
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
    default: ["im:message:send_as_bot", "im:message:readonly", "im:message.group_msg", "im:chat:read"],
    supported: ["im:message:send_as_bot", "im:message:readonly", "im:message.group_msg", "im:chat:read"],
  },
  exclusive: false,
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
      description: "Messages in a chat the bot is in, newest first by default. Times are Unix seconds.",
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
        return pageOf(await feishuData(context, "/im/v1/messages", {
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
      },
    }),
  },
};
