import { createHmac, timingSafeEqual } from "node:crypto";
import { CONNECTION_ERROR_CODES as CODES, type ConnectionEventType } from "@cohub/protocol";
import * as z from "zod";
import {
  defineAction,
  downloadOf,
  requireUpload,
  ServiceResponseError,
  uploadBlob,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorEventDefinition,
  type WebhookRequest,
} from "./connector.js";
import { ConnectionError } from "./errors.js";

const API = "https://slack.com/api";
const SIGNATURE_WINDOW_SEC = 5 * 60;
const MARKDOWN_MAX = 12_000;

const READ = ["channels:read", "groups:read", "im:read", "mpim:read"];
const HISTORY = ["channels:history", "groups:history", "im:history", "mpim:history"];
const SCOPES = [...READ, ...HISTORY, "chat:write", "reactions:read", "reactions:write", "files:read", "files:write", "users:read", "team:read"];
const REAUTH = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"]);
const INVALID = new Set(["channel_not_found", "not_in_channel", "is_archived", "message_not_found", "cant_update_message", "cant_delete_message", "invalid_blocks", "msg_too_long", "no_text", "user_not_found", "file_not_found", "already_reacted", "no_reaction", "invalid_name", "thread_not_found"]);

type SlackReply = { ok: boolean; error?: string; needed?: string; [key: string]: unknown };

const formOf = (body: Record<string, unknown>) => {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && value !== null) form.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return form;
};

export async function slack<T>(context: Pick<ConnectorContext, "accessToken" | "fetch" | "signal">, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await context.fetch(`${API}/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${context.accessToken}`, Accept: "application/json" },
    body: formOf(body),
    signal: context.signal,
  });
  const reply = await response.json().catch(() => null) as SlackReply | null;
  if (response.status === 429) throw new ServiceResponseError(429, "ratelimited", reply, Number(response.headers.get("retry-after")) || undefined);
  if (response.ok && reply?.ok) return reply as T;
  const error = reply?.error ?? `HTTP ${response.status}`;
  if (error === "no_permission") throw new ServiceResponseError(403, error, reply);
  if (REAUTH.has(error)) throw new ServiceResponseError(401, error, reply);
  if (error === "missing_scope") throw new ConnectionError(403, CODES.scopeMissing, `Slack needs ${reply?.needed ?? "another scope"}: reinstall the app to grant it`);
  if (INVALID.has(error)) throw new ConnectionError(400, CODES.inputInvalid, `Slack: ${error}`);
  throw new ServiceResponseError(response.status >= 400 ? response.status : 502, error, reply);
}

export const markdownMessage = (text: string) => ({ text: text.slice(0, 3000), blocks: [{ type: "markdown", text }] });

const channel = z.string().trim().regex(/^[CDG][A-Z0-9]{6,20}$/, "must be a Slack conversation id such as C0123ABCD").describe("A channel, private channel or direct message id");
const ts = z.string().trim().regex(/^\d{10}\.\d{6}$/, "must be a Slack message ts such as 1712345678.000100");
const emoji = z.string().trim().regex(/^:?[\w+-]{1,80}:?$/).transform((name) => name.replace(/^:|:$/g, "")).describe("An emoji name such as thumbsup or :eyes:");

type SlackMessage = { ts: string; thread_ts?: string; user?: string; bot_id?: string; text?: string; reply_count?: number; files?: Array<{ id: string; name?: string; mimetype?: string; size?: number }> };
type SlackFile = { id: string; name?: string; title?: string; mimetype?: string; size?: number; url_private_download?: string };

const messageOf = (message: SlackMessage) => ({
  ts: message.ts,
  threadTs: message.thread_ts ?? null,
  user: message.user ?? message.bot_id ?? null,
  text: message.text ?? "",
  replies: message.reply_count ?? 0,
  files: (message.files ?? []).map((file) => ({ id: file.id, name: file.name ?? null, type: file.mimetype ?? null, size: file.size ?? null })),
});

const page = { limit: z.number().int().min(1).max(200).default(50), cursor: z.string().max(500).optional().describe("The nextCursor of the previous page") };
const nextCursor = (reply: { response_metadata?: { next_cursor?: string } }) => reply.response_metadata?.next_cursor || null;

function verifySignature(request: WebhookRequest, secret: string) {
  const timestamp = request.headers.get("x-slack-request-timestamp") ?? "";
  const signature = request.headers.get("x-slack-signature") ?? "";
  if (!/^\d+$/.test(timestamp) || Math.abs(request.now / 1000 - Number(timestamp)) > SIGNATURE_WINDOW_SEC) return false;
  const expected = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:`).update(request.body).digest("hex")}`;
  return /^v0=[0-9a-f]{64}$/.test(signature) && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function parseBody(request: WebhookRequest): Record<string, unknown> | null {
  const text = new TextDecoder().decode(request.body);
  try {
    if ((request.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) {
      const payload = new URLSearchParams(text).get("payload");
      return payload ? JSON.parse(payload) as Record<string, unknown> : null;
    }
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const EVENTS = {
  message: {
    description: "A message the channel takes in: a direct message, a channel message that @mentions the bot or continues a thread it answered (any channel message when the channel does not require a mention). The bot hears channels it was invited to. Slack event message.",
    scopes: HISTORY,
  },
  "message.deleted": { description: "A message was deleted in a conversation the bot is in. Slack event message (message_deleted).", scopes: HISTORY },
  "reaction.added": { description: "Someone reacted to a message in a conversation the bot is in; data.emoji has the emoji's name. Slack event reaction_added.", scopes: ["reactions:read"] },
  "reaction.removed": { description: "Someone took a reaction back. Slack event reaction_removed.", scopes: ["reactions:read"] },
  interaction: { description: "Someone pressed a button or picked from a menu on a message the bot sent; data has the actionId and value. Slack interactivity block_actions.", scopes: [] },
  "bot.added": { description: "The bot was added to a channel. Slack event member_joined_channel.", scopes: READ },
  "bot.removed": { description: "The bot was removed from a channel. Slack events channel_left and group_left.", scopes: READ },
  "member.joined": { description: "Someone joined a channel the bot is in. Slack event member_joined_channel.", scopes: READ },
  "member.left": { description: "Someone left a channel the bot is in. Slack event member_left_channel.", scopes: READ },
} satisfies Record<ConnectionEventType<"slack_bot">, ConnectorEventDefinition>;

export const slackBotConnector: ConnectorDefinition = {
  id: "slack_bot",
  name: "Slack",
  fields: [],
  auth: {
    type: "oauth",
    endpoints: () => ({ authorizeUrl: "https://slack.com/oauth/v2/authorize", tokenUrl: `${API}/oauth.v2.access`, revokeUrl: `${API}/auth.revoke` }),
    tokenRequest: "basic-form",
    pkce: false,
    scopeSeparator: ",",
  },
  scopes: { required: SCOPES, default: SCOPES, supported: SCOPES },
  exclusive: true,
  async identify(context) {
    const auth = await slack<{ team_id: string; team: string; user_id: string; bot_id?: string; url: string; is_enterprise_install?: boolean }>(context, "auth.test");
    if (auth.is_enterprise_install) throw new ConnectionError(400, CODES.inputInvalid, "Install Cohub on one Slack workspace, not across an Enterprise Grid organization");
    const team = await slack<{ team: { name: string; icon?: { image_88?: string } } }>(context, "team.info").catch(() => null);
    return {
      accountId: auth.team_id,
      label: team?.team.name ?? auth.team,
      avatarUrl: team?.team.icon?.image_88 ?? null,
      settings: { botUserId: auth.user_id, ...(auth.bot_id ? { botId: auth.bot_id } : {}), teamUrl: auth.url },
    };
  },
  async chats(context) {
    const reply = await slack<{ channels: Array<{ id: string; name?: string; is_im?: boolean }> }>(context, "users.conversations", {
      types: "public_channel,private_channel,mpim",
      exclude_archived: true,
      limit: 200,
    });
    return reply.channels.map((item) => ({ id: item.id, name: item.name ? `#${item.name}` : null, direct: Boolean(item.is_im) }));
  },
  webhook: {
    verify: verifySignature,
    receive(request) {
      const body = parseBody(request);
      if (!body) return null;
      if (body.type === "url_verification") return { reply: { challenge: body.challenge }, accounts: [], id: null, payload: null };
      // Do not enqueue Slack's legacy verification token or interactive response URL.
      delete body.token;
      delete body.response_url;
      if (body.type === "event_callback") {
        return { accounts: typeof body.team_id === "string" ? [body.team_id] : [], id: typeof body.event_id === "string" ? body.event_id : null, payload: body };
      }
      if (body.type === "block_actions") {
        const team = (body.team as { id?: string } | undefined)?.id;
        const trigger = typeof body.trigger_id === "string" ? body.trigger_id : null;
        return { accounts: team ? [team] : [], id: trigger, payload: body };
      }
      return { accounts: [], id: null, payload: null };
    },
  },
  events: EVENTS,
  actions: {
    send_message: defineAction({
      description: "Send a Markdown message as the bot to a conversation it is in, optionally as a reply in a thread.",
      effect: "write",
      scopes: ["chat:write"],
      input: z.object({ channel, text: z.string().min(1).max(MARKDOWN_MAX), threadTs: ts.optional().describe("The ts of the thread's first message") }),
      async run(context, input) {
        const sent = await slack<{ channel: string; ts: string }>(context, "chat.postMessage", { channel: input.channel, thread_ts: input.threadTs, ...markdownMessage(input.text) });
        return { channel: sent.channel, ts: sent.ts };
      },
    }),
    update_message: defineAction({
      description: "Replace the text of a message the bot sent.",
      effect: "write",
      scopes: ["chat:write"],
      input: z.object({ channel, ts, text: z.string().min(1).max(MARKDOWN_MAX) }),
      async run(context, input) {
        const updated = await slack<{ channel: string; ts: string }>(context, "chat.update", { channel: input.channel, ts: input.ts, ...markdownMessage(input.text) });
        return { channel: updated.channel, ts: updated.ts };
      },
    }),
    delete_message: defineAction({
      description: "Delete a message the bot sent.",
      effect: "write",
      scopes: ["chat:write"],
      input: z.object({ channel, ts }),
      async run(context, input) {
        await slack(context, "chat.delete", { channel: input.channel, ts: input.ts });
        return { ts: input.ts };
      },
    }),
    add_reaction: defineAction({
      description: "React to a message as the bot.",
      effect: "write",
      scopes: ["reactions:write"],
      input: z.object({ channel, ts, emoji }),
      async run(context, input) {
        await slack(context, "reactions.add", { channel: input.channel, timestamp: input.ts, name: input.emoji });
        return { ts: input.ts };
      },
    }),
    remove_reaction: defineAction({
      description: "Take back a reaction the bot added.",
      effect: "write",
      scopes: ["reactions:write"],
      input: z.object({ channel, ts, emoji }),
      async run(context, input) {
        await slack(context, "reactions.remove", { channel: input.channel, timestamp: input.ts, name: input.emoji });
        return { ts: input.ts };
      },
    }),
    list_messages: defineAction({
      description: "Recent top-level messages in a conversation the bot is in, newest first. Read a thread's replies with get_thread.",
      effect: "read",
      scopes: HISTORY,
      input: z.object({ channel, ...page, oldest: ts.optional().describe("Only messages after this ts") }),
      async run(context, input) {
        const reply = await slack<{ messages: SlackMessage[]; response_metadata?: { next_cursor?: string } }>(context, "conversations.history", {
          channel: input.channel,
          limit: input.limit,
          cursor: input.cursor,
          oldest: input.oldest,
        });
        return { messages: reply.messages.map(messageOf), nextCursor: nextCursor(reply) };
      },
    }),
    get_thread: defineAction({
      description: "Read replies in direct or group direct messages. Slack bot tokens cannot read public or private channel threads.",
      effect: "read",
      scopes: HISTORY,
      input: z.object({ channel, ts: ts.describe("The ts of the thread's first message"), ...page }),
      async run(context, input) {
        const reply = await slack<{ messages: SlackMessage[]; response_metadata?: { next_cursor?: string } }>(context, "conversations.replies", {
          channel: input.channel,
          ts: input.ts,
          limit: input.limit,
          cursor: input.cursor,
        });
        return { messages: reply.messages.map(messageOf), nextCursor: nextCursor(reply) };
      },
    }),
    list_channels: defineAction({
      description: "The channels and group direct messages the bot is a member of.",
      effect: "read",
      scopes: READ,
      input: z.object(page),
      async run(context, input) {
        const reply = await slack<{ channels: Array<{ id: string; name?: string; is_private?: boolean; is_mpim?: boolean; topic?: { value?: string }; num_members?: number }>; response_metadata?: { next_cursor?: string } }>(context, "users.conversations", {
          types: "public_channel,private_channel,mpim",
          exclude_archived: true,
          limit: input.limit,
          cursor: input.cursor,
        });
        return {
          channels: reply.channels.map((item) => ({
            id: item.id,
            name: item.name ?? null,
            private: Boolean(item.is_private || item.is_mpim),
            topic: item.topic?.value || null,
            members: item.num_members ?? null,
          })),
          nextCursor: nextCursor(reply),
        };
      },
    }),
    get_user: defineAction({
      description: "A workspace member: name, display name, title, time zone and whether they are a bot.",
      effect: "read",
      scopes: ["users:read"],
      input: z.object({ userId: z.string().trim().regex(/^[UW][A-Z0-9]{6,20}$/) }),
      async run(context, input) {
        const { user } = await slack<{ user: { id: string; name: string; real_name?: string; is_bot?: boolean; tz?: string; profile?: { display_name?: string; title?: string } } }>(context, "users.info", { user: input.userId });
        return {
          id: user.id,
          name: user.real_name || user.name,
          displayName: user.profile?.display_name || null,
          title: user.profile?.title || null,
          timeZone: user.tz ?? null,
          bot: Boolean(user.is_bot),
        };
      },
    }),
    send_file: defineAction({
      description: "Upload a file as the bot into a conversation, optionally in a thread and with a comment.",
      effect: "write",
      scopes: ["files:write"],
      file: "upload",
      input: z.object({ channel, threadTs: ts.optional(), comment: z.string().min(1).max(4000).optional() }),
      async run(context, input, file) {
        const upload = requireUpload(file);
        const target = await slack<{ upload_url: string; file_id: string }>(context, "files.getUploadURLExternal", { filename: upload.name, length: upload.bytes.byteLength });
        const form = new FormData();
        form.set("file", uploadBlob(upload), upload.name);
        if (new URL(target.upload_url).origin !== "https://files.slack.com") throw new ServiceResponseError(502, "Unexpected Slack upload host", null);
        const sent = await context.fetch(target.upload_url, { method: "POST", body: form, signal: context.signal });
        if (!sent.ok) throw new ServiceResponseError(sent.status, `Slack's upload answered ${sent.status}`, null);
        await slack(context, "files.completeUploadExternal", {
          files: [{ id: target.file_id, title: upload.name }],
          channel_id: input.channel,
          thread_ts: input.threadTs,
          initial_comment: input.comment,
        });
        return { fileId: target.file_id };
      },
    }),
    download_file: defineAction({
      description: "Download a file shared in a conversation the bot is in, by the file id a message gives.",
      effect: "read",
      scopes: ["files:read"],
      file: "download",
      input: z.object({ fileId: z.string().trim().regex(/^F[A-Z0-9]{6,20}$/) }),
      async run(context, input) {
        const { file } = await slack<{ file: SlackFile }>(context, "files.info", { file: input.fileId });
        if (!file.url_private_download || new URL(file.url_private_download).origin !== "https://files.slack.com") throw new ConnectionError(400, CODES.inputInvalid, `Slack has no download for file ${input.fileId}`);
        const response = await context.fetch(file.url_private_download, { redirect: "error", headers: { Authorization: `Bearer ${context.accessToken}` }, signal: context.signal });
        if (!response.ok || (response.headers.get("content-type") ?? "").startsWith("text/html")) {
          throw new ServiceResponseError(response.ok ? 403 : response.status, `Slack did not hand out file ${input.fileId}`, null);
        }
        return downloadOf(response, file.name ?? file.title ?? input.fileId);
      },
    }),
  },
};
