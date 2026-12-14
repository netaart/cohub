import { CONNECTION_ERROR_CODES as CODES, type ConnectionEventType } from "@cohub/protocol";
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
} from "./connector.js";
import { ConnectionError } from "./errors.js";

const API = "https://api.telegram.org";
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type TelegramReply<T> = {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
};

type TelegramUser = {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  can_read_all_group_messages?: boolean;
};

type TelegramChat = {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
  description?: string;
  is_forum?: boolean;
};

type TelegramMessage = { message_id: number; chat: TelegramChat; message_thread_id?: number };

type TelegramFile = { file_id: string; file_unique_id: string; file_size?: number; file_path?: string };

type TelegramContext = Pick<ConnectorContext, "accessToken" | "fetch" | "signal">;

async function telegram<T>(context: TelegramContext, method: string, body?: Record<string, unknown> | FormData): Promise<T> {
  const form = body instanceof FormData;
  const response = await context.fetch(`${API}/bot${context.accessToken}/${method}`, {
    method: "POST",
    headers: form ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json; charset=utf-8" },
    body: form ? body : JSON.stringify(body ?? {}),
    signal: context.signal,
  });
  const reply = await response.json().catch(() => null) as TelegramReply<T> | null;
  if (reply?.ok) return reply.result as T;
  const status = reply?.error_code ?? response.status;
  const message = reply?.description || `HTTP ${status}`;
  if (status === 401 || status === 404) throw new ServiceResponseError(401, message, reply);
  if (status === 403) throw new ServiceResponseError(403, message, reply);
  if (status === 429) throw new ServiceResponseError(429, message, reply, reply?.parameters?.retry_after);
  if (status === 400) {
    const moved = reply?.parameters?.migrate_to_chat_id;
    throw new ConnectionError(400, CODES.inputInvalid, moved ? `${message}: the group is now the supergroup ${moved}` : message);
  }
  throw new ServiceResponseError(status, message, reply);
}

const getMe = (context: TelegramContext) => telegram<TelegramUser>(context, "getMe");

const chatId = z.string().trim().regex(/^(-?\d{1,20}|@\w{5,32})$/, "must be a chat id such as -1001234567890, or a public @username")
  .describe("The chat id the event gave (negative for groups), or a public channel's @username");
const messageId = z.number().int().positive().describe("The message id within that chat");
const threadId = z.number().int().positive().optional().describe("A forum topic to post in");
const parseMode = z.enum(["HTML", "MarkdownV2"]).optional()
  .describe("How Telegram formats text; leave it out for plain text. MarkdownV2 needs _*[]()~`>#+-=|{}.! escaped with a backslash outside formatting");
const buttons = z.array(z.array(z.object({
  text: z.string().trim().min(1).max(64),
  data: z.string().min(1).max(64).optional().describe("Sent back as an interaction event when pressed"),
  url: z.url().optional().describe("Opened when pressed"),
}).refine((button) => Boolean(button.data) !== Boolean(button.url), "give a button either data or url")).min(1).max(8)).max(10).optional()
  .describe("Rows of buttons under the message");

const keyboardOf = (rows: z.output<typeof buttons>) => rows
  ? { inline_keyboard: rows.map((row) => row.map((button) => button.url ? { text: button.text, url: button.url } : { text: button.text, callback_data: button.data })) }
  : undefined;

const replyOf = (replyTo: number | undefined) => replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};

const sent = (message: TelegramMessage) => ({ chatId: String(message.chat.id), messageId: message.message_id });

const chatOf = (chat: TelegramChat) => ({
  id: String(chat.id),
  type: chat.type,
  title: chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(" ") || null),
  username: chat.username ?? null,
  ...(chat.description ? { description: chat.description } : {}),
  forum: chat.is_forum ?? false,
});

const EVENTS = {
  message: {
    description: "A message the channel takes in: a direct message, or a group message that mentions the bot, replies to it or is a command for it (any group message when the channel does not require a mention). With the bot's group privacy on (BotFather /setprivacy), Telegram sends only those addressed to it. Telegram update message.",
    scopes: [],
  },
  "reaction.added": {
    description: "Someone reacted to a message; data.emoji has the emoji. Telegram sends reactions in groups only to bots that are administrators there. Telegram update message_reaction.",
    scopes: [],
  },
  "reaction.removed": {
    description: "Someone took a reaction back. Telegram update message_reaction.",
    scopes: [],
  },
  interaction: {
    description: "Someone pressed a button the bot sent with data; data.value has it. Telegram is answered right away, so the button stops spinning. Telegram update callback_query.",
    scopes: [],
  },
  "bot.added": {
    description: "The bot was added to a group or channel, or someone started it in a direct chat. Telegram update my_chat_member.",
    scopes: [],
  },
  "bot.removed": {
    description: "The bot was removed from a group or channel, or someone blocked it. Telegram update my_chat_member.",
    scopes: [],
  },
  "member.joined": {
    description: "Someone joined a group. Telegram sends this only to bots that are administrators there. Telegram update chat_member.",
    scopes: [],
  },
  "member.left": {
    description: "Someone left a group or was removed. Administrators only, as member.joined. Telegram update chat_member.",
    scopes: [],
  },
} satisfies Record<ConnectionEventType<"telegram_bot">, ConnectorEventDefinition>;

export const telegramBotConnector: ConnectorDefinition = {
  id: "telegram_bot",
  name: "Telegram Bot",
  fields: [{ key: "token", secret: true, pattern: /^\d{5,16}:[\w-]{30,64}$/, placeholder: "123456789:AAE…" }],
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      const accessToken = fields.token as string;
      try {
        await getMe({ accessToken, fetch, signal });
      } catch (error) {
        if (error instanceof ServiceResponseError && error.status === 401) throw new CredentialsRejectedError("Telegram does not recognize this bot token");
        throw error;
      }
      return { accessToken, expiresAt: null };
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const bot = await getMe(context);
    return {
      accountId: String(bot.id),
      label: bot.first_name || bot.username || String(bot.id),
      avatarUrl: null,
      settings: {
        ...(bot.username ? { username: bot.username } : {}),
        groupPrivacy: bot.can_read_all_group_messages ? "off" : "on",
      },
    };
  },
  events: EVENTS,
  actions: {
    send_message: defineAction({
      description: "Send a message as the bot to a chat it is in, optionally with buttons. Up to 4096 characters.",
      effect: "write",
      scopes: [],
      input: z.object({
        chatId,
        text: z.string().min(1).max(4096),
        parseMode,
        buttons,
        replyTo: messageId.optional().describe("A message in that chat to reply to"),
        threadId,
        silent: z.boolean().optional().describe("Deliver without a notification sound"),
      }),
      async run(context, input) {
        return sent(await telegram<TelegramMessage>(context, "sendMessage", {
          chat_id: input.chatId,
          text: input.text,
          parse_mode: input.parseMode,
          reply_markup: keyboardOf(input.buttons),
          message_thread_id: input.threadId,
          disable_notification: input.silent,
          ...replyOf(input.replyTo),
        }));
      },
    }),
    send_file: defineAction({
      description: "Send a file as the bot, with an optional caption. JPEG, PNG and WebP images up to 10 MB show as photos; anything else goes as a document, up to 50 MB.",
      effect: "write",
      scopes: [],
      file: "upload",
      input: z.object({
        chatId,
        caption: z.string().min(1).max(1024).optional(),
        parseMode,
        replyTo: messageId.optional().describe("A message in that chat to reply to"),
        threadId,
      }),
      async run(context, input, file) {
        const upload = requireUpload(file);
        const photo = PHOTO_TYPES.has(upload.mediaType) && upload.bytes.byteLength <= PHOTO_MAX_BYTES;
        const form = new FormData();
        form.set("chat_id", input.chatId);
        if (input.caption) form.set("caption", input.caption);
        if (input.parseMode) form.set("parse_mode", input.parseMode);
        if (input.threadId) form.set("message_thread_id", String(input.threadId));
        if (input.replyTo) form.set("reply_parameters", JSON.stringify(replyOf(input.replyTo).reply_parameters));
        form.set(photo ? "photo" : "document", uploadBlob(upload), upload.name);
        return sent(await telegram<TelegramMessage>(context, photo ? "sendPhoto" : "sendDocument", form));
      },
    }),
    edit_message: defineAction({
      description: "Replace the text and buttons of a message the bot sent. Leaving buttons out removes them.",
      effect: "write",
      scopes: [],
      input: z.object({ chatId, messageId, text: z.string().min(1).max(4096), parseMode, buttons }),
      async run(context, input) {
        const edited = await telegram<TelegramMessage | true>(context, "editMessageText", {
          chat_id: input.chatId,
          message_id: input.messageId,
          text: input.text,
          parse_mode: input.parseMode,
          reply_markup: keyboardOf(input.buttons),
        });
        return edited === true ? { chatId: input.chatId, messageId: input.messageId } : sent(edited);
      },
    }),
    delete_message: defineAction({
      description: "Delete a message. The bot can delete its own messages, and others' in groups where it is an administrator allowed to; Telegram refuses after 48 hours.",
      effect: "write",
      scopes: [],
      input: z.object({ chatId, messageId }),
      async run(context, input) {
        await telegram(context, "deleteMessage", { chat_id: input.chatId, message_id: input.messageId });
        return { messageId: input.messageId };
      },
    }),
    set_reaction: defineAction({
      description: "Set the bot's reaction on a message, replacing any it had; leave emoji out to clear it. Telegram takes only its standard reaction emoji, such as 👍 ❤ 🔥 🎉 🤔 👀 🙏 👌.",
      effect: "write",
      scopes: [],
      input: z.object({ chatId, messageId, emoji: z.string().trim().min(1).max(16).optional() }),
      async run(context, input) {
        await telegram(context, "setMessageReaction", {
          chat_id: input.chatId,
          message_id: input.messageId,
          reaction: input.emoji ? [{ type: "emoji", emoji: input.emoji }] : [],
        });
        return { messageId: input.messageId };
      },
    }),
    pin_message: defineAction({
      description: "Pin a message in a chat, or unpin it. In groups the bot needs to be an administrator allowed to pin.",
      effect: "write",
      scopes: [],
      input: z.object({ chatId, messageId, unpin: z.boolean().default(false), silent: z.boolean().optional() }),
      async run(context, input) {
        await telegram(context, input.unpin ? "unpinChatMessage" : "pinChatMessage", {
          chat_id: input.chatId,
          message_id: input.messageId,
          ...(input.unpin ? {} : { disable_notification: input.silent }),
        });
        return { messageId: input.messageId, pinned: !input.unpin };
      },
    }),
    get_chat: defineAction({
      description: "A chat the bot is in: its type (private, group, supergroup or channel), title, @username, description and member count.",
      effect: "read",
      scopes: [],
      input: z.object({ chatId }),
      async run(context, input) {
        const [chat, members] = await Promise.all([
          telegram<TelegramChat>(context, "getChat", { chat_id: input.chatId }),
          telegram<number>(context, "getChatMemberCount", { chat_id: input.chatId }).catch(() => null),
        ]);
        return { ...chatOf(chat), memberCount: members };
      },
    }),
    get_chat_member: defineAction({
      description: "Someone's membership in a chat: their status (creator, administrator, member, restricted, left or kicked) and name.",
      effect: "read",
      scopes: [],
      input: z.object({ chatId, userId: z.number().int().positive() }),
      async run(context, input) {
        const member = await telegram<{ status: string; user: TelegramUser }>(context, "getChatMember", { chat_id: input.chatId, user_id: input.userId });
        const { user } = member;
        return {
          status: member.status,
          user: { id: user.id, name: [user.first_name, user.last_name].filter(Boolean).join(" "), username: user.username ?? null, bot: user.is_bot },
        };
      },
    }),
    download_file: defineAction({
      description: "Download a file someone sent, by the fileId a message event gives. Telegram serves bots files up to 20 MB.",
      effect: "read",
      scopes: [],
      file: "download",
      input: z.object({ fileId: z.string().trim().min(1).max(256), name: z.string().trim().min(1).max(255).optional().describe("The file name to save it as") }),
      async run(context, input) {
        const file = await telegram<TelegramFile>(context, "getFile", { file_id: input.fileId });
        if (!file.file_path) throw new ConnectionError(400, CODES.inputInvalid, "Telegram cannot hand out this file; bots can download files up to 20 MB");
        const response = await context.fetch(`${API}/file/bot${context.accessToken}/${file.file_path}`, { signal: context.signal });
        if (!response.ok) throw new ServiceResponseError(response.status, `Telegram answered ${response.status} for file ${input.fileId}`, null);
        return downloadOf(response, input.name ?? file.file_path.split("/").at(-1) ?? file.file_unique_id);
      },
    }),
  },
};
