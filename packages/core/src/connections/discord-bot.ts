import { CONNECTION_ERROR_CODES as CODES, type ConnectionEventType } from "@cohub/protocol";
import * as z from "zod";
import {
  CredentialsRejectedError,
  defineAction,
  downloadOf,
  requestJson,
  requireUpload,
  ServiceResponseError,
  uploadBlob,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorEventDefinition,
  type ConnectorUpload,
} from "./connector.js";
import { DISCORD_API, discordAvatarUrl, snowflake, type DiscordUser } from "./discord.js";
import { ConnectionError } from "./errors.js";

type DiscordAttachment = { id: string; filename: string; size: number; content_type?: string; url: string };

type DiscordMessage = {
  id: string;
  channel_id: string;
  author: { id: string; username: string; bot?: boolean };
  content: string;
  timestamp: string;
  attachments: DiscordAttachment[];
  message_reference?: { message_id?: string };
};

type DiscordChannel = {
  id: string;
  type: number;
  name?: string | null;
  guild_id?: string;
  parent_id?: string | null;
  topic?: string | null;
  position?: number;
};

const CHANNEL_TYPES: Record<number, string> = {
  0: "text",
  1: "direct",
  2: "voice",
  3: "group_direct",
  4: "category",
  5: "announcement",
  10: "announcement_thread",
  11: "public_thread",
  12: "private_thread",
  13: "stage",
  15: "forum",
  16: "media",
};
const PUBLIC_THREAD = 11;
const CDN_HOSTS = ["cdn.discordapp.com", "media.discordapp.net"];

const invalid = (message: string) => new ConnectionError(400, CODES.inputInvalid, message);

const discord = <T>(context: ConnectorContext, path: string, init: { method?: string; body?: unknown } = {}) =>
  requestJson<T>(context, `${DISCORD_API}${path}`, { ...init, scheme: "Bot" });

const getBot = (context: ConnectorContext) => discord<DiscordUser>(context, "/users/@me");

const MESSAGE_CONTENT = 1 << 18;
const MESSAGE_CONTENT_LIMITED = 1 << 19;
const GUILD_MEMBERS = 1 << 14;
const GUILD_MEMBERS_LIMITED = 1 << 15;

function intentOf(flags: number | undefined, enabled: number, limited: number) {
  if (flags === undefined) return "unknown";
  if (flags & enabled) return "enabled";
  return flags & limited ? "limited" : "disabled";
}

const messageOf = (message: DiscordMessage) => ({
  id: message.id,
  author: { id: message.author.id, username: message.author.username, bot: message.author.bot ?? false },
  content: message.content,
  timestamp: message.timestamp,
  attachments: message.attachments.map((attachment) => ({
    id: attachment.id,
    filename: attachment.filename,
    size: attachment.size,
    contentType: attachment.content_type ?? null,
  })),
  replyTo: message.message_reference?.message_id ?? null,
});

const channelOf = (channel: DiscordChannel) => ({
  id: channel.id,
  type: CHANNEL_TYPES[channel.type] ?? String(channel.type),
  name: channel.name ?? null,
  guildId: channel.guild_id ?? null,
  parentId: channel.parent_id ?? null,
  ...(channel.topic ? { topic: channel.topic } : {}),
});

const sent = (message: Pick<DiscordMessage, "id" | "channel_id">) => ({ messageId: message.id, channelId: message.channel_id });

const ALLOWED_MENTIONS = { parse: ["users"] };

const postOf = (input: { content?: string; replyTo?: string }) => ({
  ...(input.content ? { content: input.content } : {}),
  allowed_mentions: ALLOWED_MENTIONS,
  ...(input.replyTo ? { message_reference: { message_id: input.replyTo, fail_if_not_exists: false } } : {}),
});

async function replyCommand(context: ConnectorContext, input: { token: string; content?: string; suppressEmbeds?: boolean }, upload: ConnectorUpload | null) {
  const applicationId = context.settings.applicationId || (await discord<{ id: string }>(context, "/applications/@me")).id;
  const payload = {
    content: input.content ?? "",
    ...(input.suppressEmbeds !== undefined ? { flags: input.suppressEmbeds ? 4 : 0 } : {}),
    allowed_mentions: ALLOWED_MENTIONS,
    attachments: upload ? [{ id: 0, filename: upload.name }] : [],
  };
  let body: unknown = payload;
  if (upload) {
    const form = new FormData();
    form.set("payload_json", JSON.stringify(payload));
    form.set("files[0]", uploadBlob(upload), upload.name);
    body = form;
  }
  return sent(await discord<DiscordMessage>(context, `/webhooks/${applicationId}/${encodeURIComponent(input.token)}/messages/@original`, { method: "PATCH", body }));
}

const commandToken = z.string().regex(/^[^\s/?#]{20,1000}$/, "must be the token of a command event").describe("data.token of the command event");

function fileNameOf(url: URL) {
  const name = url.pathname.split("/").at(-1) || "attachment";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function downloadFromCdn(context: ConnectorContext, href: string, name: string) {
  const url = new URL(href);
  if (url.protocol !== "https:" || !CDN_HOSTS.includes(url.hostname)) {
    throw new ConnectionError(502, CODES.providerError, `${url.hostname} is not Discord's CDN; the attachment was not fetched`);
  }
  const response = await context.fetch(url, { signal: context.signal });
  if (!response.ok) throw new ServiceResponseError(response.status, `Discord's CDN answered ${response.status} for ${name}`, null);
  return downloadOf(response, name);
}

const emoji = z.string().trim().min(1).max(100).describe("A unicode emoji such as 👍, or a custom emoji as name:id (or <:name:id> as messages write it)");

const messageRef = { channelId: snowflake.describe("The channel or thread id"), messageId: snowflake };
const reactionPath = (input: { channelId: string; messageId: string; emoji: string }) =>
  `/channels/${input.channelId}/messages/${input.messageId}/reactions/${encodeURIComponent(input.emoji.replace(/^<a?:(\w+:\d+)>$/, "$1"))}/@me`;

const EVENTS = {
  message: {
    description: "A message the channel takes in: a direct message, or a server message that mentions the bot (any server message when the channel does not require a mention). Server messages carry text only with the Message Content intent enabled in the Developer Portal. Discord event MESSAGE_CREATE.",
    scopes: [],
  },
  "message.deleted": {
    description: "A message was deleted in a channel the bot can see or in a direct message with it. Discord says neither who deleted it nor what it said. Discord event MESSAGE_DELETE.",
    scopes: [],
  },
  "reaction.added": {
    description: "Someone reacted to a message in a channel the bot can see or in a direct message with it; data.emoji has its name, and id for a custom emoji. Discord event MESSAGE_REACTION_ADD.",
    scopes: [],
  },
  "reaction.removed": {
    description: "Someone took a reaction back. Discord event MESSAGE_REACTION_REMOVE.",
    scopes: [],
  },
  interaction: {
    description: "Someone pressed a button or picked from a select menu on a message the bot sent; data has the component's customId, componentType (button or select) and the picked values. Discord is answered right away, so the user sees no error. Discord event INTERACTION_CREATE.",
    scopes: [],
  },
  command: {
    description: "Someone ran a declared Discord command. data has type (chat or message), name, locale (the invoker's language), guildId and token. Chat commands have options by name (users, roles and channels as { id, name }; attachments as { id, name, contentType, size, url }). Message commands have targetMessage { id, channelId, url, content, author, embeds, truncated? }. actor is the invoker, not necessarily the author. Answer with reply_command or reply_command_file within 15 minutes. Discord event INTERACTION_CREATE.",
    scopes: [],
  },
  "bot.added": {
    description: "The bot was added to a server; data.guildName names it. Discord event GUILD_CREATE.",
    scopes: [],
  },
  "bot.removed": {
    description: "The bot was removed from a server, or the server was deleted. Discord event GUILD_DELETE.",
    scopes: [],
  },
  "member.joined": {
    description: "Someone joined a server the bot is in; data.bot tells whether it is a bot. Needs the privileged Server Members intent enabled in the Developer Portal before the bot is connected (connect it again after enabling). Discord event GUILD_MEMBER_ADD.",
    scopes: [],
  },
  "member.left": {
    description: "Someone left a server the bot is in, or was kicked or banned. Needs the Server Members intent, as member.joined does. Discord event GUILD_MEMBER_REMOVE.",
    scopes: [],
  },
} satisfies Record<ConnectionEventType<"discord_bot">, ConnectorEventDefinition>;

export const discordBotConnector: ConnectorDefinition = {
  id: "discord_bot",
  name: "Discord Bot",
  fields: [{ key: "token", secret: true, pattern: /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/ }],
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      const accessToken = fields.token as string;
      try {
        await getBot({ accessToken, settings: {}, fetch, signal });
      } catch (error) {
        if (error instanceof ServiceResponseError && error.status === 401) throw new CredentialsRejectedError("Discord does not recognize this bot token");
        throw error;
      }
      return { accessToken, expiresAt: null };
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const [bot, application] = await Promise.all([
      getBot(context),
      discord<{ id: string; flags?: number }>(context, "/applications/@me").catch(() => null),
    ]);
    return {
      accountId: bot.id,
      label: bot.global_name || bot.username,
      avatarUrl: discordAvatarUrl(bot),
      settings: {
        applicationId: application?.id ?? bot.id,
        messageContent: intentOf(application?.flags, MESSAGE_CONTENT, MESSAGE_CONTENT_LIMITED),
        guildMembers: intentOf(application?.flags, GUILD_MEMBERS, GUILD_MEMBERS_LIMITED),
      },
    };
  },
  async chats(context) {
    const guilds = await discord<Array<{ id: string; name: string }>>(context, "/users/@me/guilds?limit=200");
    return guilds.map((guild) => ({ id: guild.id, name: guild.name, direct: false }));
  },
  events: EVENTS,
  actions: {
    send_message: defineAction({
      description: "Send a message as the bot to a channel or thread it can post in. User mentions ping; @everyone, @here and role mentions do not.",
      effect: "write",
      scopes: [],
      input: z.object({
        channelId: snowflake.describe("The channel or thread id"),
        content: z.string().min(1).max(2000),
        replyTo: snowflake.optional().describe("A message in that channel to reply to"),
      }),
      async run(context, input) {
        return sent(await discord<DiscordMessage>(context, `/channels/${input.channelId}/messages`, { method: "POST", body: postOf(input) }));
      },
    }),
    send_file: defineAction({
      description: "Send a file as the bot to a channel or thread, with optional text; images and videos show inline. Discord takes up to 10 MB per file (more in boosted servers). Mentions work as in send_message.",
      effect: "write",
      scopes: [],
      file: "upload",
      input: z.object({
        channelId: snowflake.describe("The channel or thread id"),
        content: z.string().min(1).max(2000).optional(),
        replyTo: snowflake.optional().describe("A message in that channel to reply to"),
      }),
      async run(context, input, file) {
        const upload = requireUpload(file);
        const form = new FormData();
        form.set("payload_json", JSON.stringify({ ...postOf(input), attachments: [{ id: 0, filename: upload.name }] }));
        form.set("files[0]", uploadBlob(upload), upload.name);
        return sent(await discord<DiscordMessage>(context, `/channels/${input.channelId}/messages`, { method: "POST", body: form }));
      },
    }),
    reply_command: defineAction({
      description: "Answer a command event with text, replacing the bot's thinking indicator, or the earlier answer when run again. Mentions work as in send_message.",
      effect: "write",
      scopes: [],
      input: z.object({ token: commandToken, content: z.string().min(1).max(2000), suppressEmbeds: z.boolean().optional().describe("Hide link previews in the reply") }),
      async run(context, input) {
        return replyCommand(context, input, null);
      },
    }),
    reply_command_file: defineAction({
      description: "Answer a command event with a file and optional text, replacing the bot's thinking indicator, or the earlier answer when run again. Images and videos show inline; Discord takes up to 10 MB per file (more in boosted servers).",
      effect: "write",
      scopes: [],
      file: "upload",
      input: z.object({ token: commandToken, content: z.string().min(1).max(2000).optional() }),
      async run(context, input, file) {
        return replyCommand(context, input, requireUpload(file));
      },
    }),
    list_messages: defineAction({
      description: "Recent messages in a channel or thread the bot can read, newest first. Page back with before (the oldest id you have) or forward with after. Without the Message Content intent, content is empty except for messages that mention the bot.",
      effect: "read",
      scopes: [],
      input: z.object({
        channelId: snowflake.describe("The channel or thread id"),
        limit: z.number().int().min(1).max(100).default(50),
        before: snowflake.optional().describe("Only messages older than this message id"),
        after: snowflake.optional().describe("Only messages newer than this message id"),
      }),
      async run(context, input) {
        if (input.before && input.after) throw invalid("Pass before or after, not both");
        const query = new URLSearchParams({ limit: String(input.limit) });
        if (input.before) query.set("before", input.before);
        if (input.after) query.set("after", input.after);
        const messages = await discord<DiscordMessage[]>(context, `/channels/${input.channelId}/messages?${query}`);
        return { messages: messages.map(messageOf) };
      },
    }),
    get_channel: defineAction({
      description: "A channel, thread or direct chat the bot can see: its type, name, server and parent (a thread's channel, or a channel's category).",
      effect: "read",
      scopes: [],
      input: z.object({ channelId: snowflake }),
      async run(context, input) {
        return channelOf(await discord<DiscordChannel>(context, `/channels/${input.channelId}`));
      },
    }),
    list_channels: defineAction({
      description: "The channels and categories of a server the bot is in. Threads are not listed.",
      effect: "read",
      scopes: [],
      input: z.object({ guildId: snowflake.describe("The server id") }),
      async run(context, input) {
        const channels = await discord<DiscordChannel[]>(context, `/guilds/${input.guildId}/channels`);
        return { channels: channels.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(channelOf) };
      },
    }),
    add_reaction: defineAction({
      description: "React to a message as the bot.",
      effect: "write",
      scopes: [],
      input: z.object({ ...messageRef, emoji }),
      async run(context, input) {
        await discord(context, reactionPath(input), { method: "PUT" });
        return { messageId: input.messageId };
      },
    }),
    remove_reaction: defineAction({
      description: "Take back a reaction the bot added.",
      effect: "write",
      scopes: [],
      input: z.object({ ...messageRef, emoji }),
      async run(context, input) {
        await discord(context, reactionPath(input), { method: "DELETE" });
        return { messageId: input.messageId };
      },
    }),
    edit_message: defineAction({
      description: "Replace the text of a message the bot sent. Mentions work as in send_message.",
      effect: "write",
      scopes: [],
      input: z.object({ ...messageRef, content: z.string().min(1).max(2000) }),
      async run(context, input) {
        return sent(await discord<DiscordMessage>(context, `/channels/${input.channelId}/messages/${input.messageId}`, {
          method: "PATCH",
          body: { content: input.content, allowed_mentions: ALLOWED_MENTIONS },
        }));
      },
    }),
    delete_message: defineAction({
      description: "Delete a message the bot sent. Other people's messages need the Manage Messages permission in that channel.",
      effect: "write",
      scopes: [],
      input: z.object(messageRef),
      async run(context, input) {
        await discord(context, `/channels/${input.channelId}/messages/${input.messageId}`, { method: "DELETE" });
        return { messageId: input.messageId };
      },
    }),
    create_thread: defineAction({
      description: "Start a public thread on a message when messageId is given, else a standalone one in a text channel. Not for forum channels. The thread archives after autoArchiveMinutes without activity.",
      effect: "write",
      scopes: [],
      input: z.object({
        channelId: snowflake.describe("The channel the thread goes in"),
        name: z.string().trim().min(1).max(100),
        messageId: snowflake.optional().describe("A message in that channel to start the thread from"),
        autoArchiveMinutes: z.literal([60, 1440, 4320, 10080]).optional(),
      }),
      async run(context, input) {
        const options = { name: input.name, auto_archive_duration: input.autoArchiveMinutes };
        const thread = input.messageId
          ? await discord<DiscordChannel>(context, `/channels/${input.channelId}/messages/${input.messageId}/threads`, { method: "POST", body: options })
          : await discord<DiscordChannel>(context, `/channels/${input.channelId}/threads`, { method: "POST", body: { ...options, type: PUBLIC_THREAD } });
        return { threadId: thread.id, name: thread.name ?? input.name };
      },
    }),
    download_attachment: defineAction({
      description: "Download a file attached to a message, by the attachment id list_messages gives, or one passed to a slash command, by the url its command event gives.",
      effect: "read",
      scopes: [],
      file: "download",
      input: z.object({
        channelId: snowflake.optional().describe("The channel or thread id"),
        messageId: snowflake.optional(),
        attachmentId: snowflake.optional(),
        url: z.url().optional().describe("A command event's attachment url, instead of channelId, messageId and attachmentId"),
      }).refine(
        (input) => input.url ? !(input.channelId || input.messageId || input.attachmentId) : Boolean(input.channelId && input.messageId && input.attachmentId),
        "Pass channelId, messageId and attachmentId, or url",
      ),
      async run(context, input) {
        if (input.url) return downloadFromCdn(context, input.url, fileNameOf(new URL(input.url)));
        const message = await discord<DiscordMessage>(context, `/channels/${input.channelId}/messages/${input.messageId}`);
        const attachment = message.attachments.find((candidate) => candidate.id === input.attachmentId);
        if (!attachment) throw invalid(`Message ${input.messageId} has no attachment ${input.attachmentId}`);
        return downloadFromCdn(context, attachment.url, attachment.filename);
      },
    }),
  },
};
