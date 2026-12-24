import { Buffer } from "node:buffer";
import * as z from "zod";
import { ConnectorDownload, defineAction, type ConnectorContext } from "../connector.js";
import { api, id, invalid, page, scope } from "./api.js";

const read = [scope("gmail.readonly")];
const send = [scope("gmail.send")];
const base = "gmail/v1/users/me";
const messages = `${base}/messages`;
const messageId = id;
const line = z.string().min(1).regex(/^[^\r\n\0]+$/);
const mail = z.object({ to: z.array(z.email()).min(1).max(50), subject: line.max(200), text: z.string().min(1) });

type Part = {
  mimeType: string; filename?: string; parts?: Part[]; partId?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; data?: string; size: number };
};
type Message = { id: string; threadId: string; snippet: string; payload: Part };
const header = (part: Part, name: string) => part.headers?.find((item) => item.name.toLowerCase() === name)?.value;

function* parts(part: Part, path = "root"): Generator<[string, Part]> {
  yield [`part:${part.partId || path}`, part];
  for (const [index, child] of (part.parts ?? []).entries()) yield* parts(child, `${path}.${index}`);
}

function unpack({ id, threadId, snippet, payload }: Message) {
  const attachments: { attachmentId: string; name?: string; mimeType: string; size: number }[] = [];
  const plain: string[] = [];
  const html: string[] = [];
  for (const [ref, part] of parts(payload)) {
    if (part.body?.attachmentId || (part.filename && part.body?.data !== undefined)) {
      const attachmentId = part.body.attachmentId ?? ref;
      attachments.push({ attachmentId, name: part.filename, mimeType: part.mimeType, size: part.body.size });
    } else if (part.body?.data && !part.filename && ["text/plain", "text/html"].includes(part.mimeType)) {
      const text = Buffer.from(part.body.data, "base64url").toString("utf8");
      if (part.mimeType === "text/plain") plain.push(text);
      else html.push(text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    }
  }
  return { id, threadId, from: header(payload, "from"), to: header(payload, "to"), date: header(payload, "date"), subject: header(payload, "subject"),
    text: (plain.length ? plain : html).join("\n") || snippet, attachments };
}

function encode(input: z.infer<typeof mail>, reply?: { threadId: string; messageId: string }) {
  const subject = input.subject.match(/.{1,11}/gsu)?.map((chunk) => `=?UTF-8?B?${Buffer.from(chunk).toString("base64")}?=`).join("\r\n ");
  const mime = [
    `To: ${input.to.join(",\r\n ")}`, `Subject: ${subject}`,
    ...(reply ? [`In-Reply-To: ${reply.messageId}`, `References: ${reply.messageId}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from(input.text).toString("base64").match(/.{1,76}/g)?.join("\r\n"),
  ].join("\r\n");
  return { raw: Buffer.from(mime).toString("base64url"), threadId: reply?.threadId };
}

const get = (ctx: ConnectorContext, id: string, format = "full") => api<Message>(ctx, `${messages}/${id}`, { query: { format } });

export const gmailActions = {
  search_emails: defineAction({
    description: "Search Gmail with Gmail syntax. Returns message and thread IDs; use get_email or get_thread for content.",
    effect: "read", scopes: read, input: z.object({ query: z.string().optional(), ...page }),
    run: (ctx, input) => api(ctx, messages, { query: { q: input.query, maxResults: input.pageSize, pageToken: input.pageToken } }),
  }),
  get_email: defineAction({
    description: "Read a Gmail message and list its attachments.", effect: "read", scopes: read, input: z.object({ messageId }),
    run: async (ctx, input) => unpack(await get(ctx, input.messageId)),
  }),
  get_thread: defineAction({
    description: "Read a Gmail conversation in order.", effect: "read", scopes: read, input: z.object({ threadId: id }),
    async run(ctx, { threadId }) {
      const thread = await api<{ messages: Message[] }>(ctx, `${base}/threads/${threadId}`);
      return { threadId, messages: thread.messages.map(unpack) };
    },
  }),
  download_attachment: defineAction({
    description: "Download a Gmail attachment using the attachmentId from get_email or get_thread. Supply its name to keep the filename.", effect: "read", scopes: read, file: "download",
    input: z.object({ messageId, attachmentId: z.union([id, z.string().regex(/^part:[\w.-]*$/)]), name: z.string().regex(/^[^/\\\r\n]+$/).optional() }),
    async run(ctx, { messageId, attachmentId, name }) {
      if (attachmentId.startsWith("part:")) {
        const { payload } = await get(ctx, messageId);
        for (const [ref, part] of parts(payload)) {
          if (ref !== attachmentId || !part.filename || part.body?.data === undefined) continue;
          const bytes = Buffer.from(part.body.data, "base64url");
          const filename = part.filename.split(/[/\\]/).at(-1);
          return new ConnectorDownload(name ?? (filename || "attachment"), part.mimeType, bytes, bytes.length);
        }
        throw invalid("No matching inline attachment in this message");
      }
      const { data } = await api<{ data: string }>(ctx, `${messages}/${messageId}/attachments/${attachmentId}`);
      const bytes = Buffer.from(data, "base64url");
      return new ConnectorDownload(name ?? "attachment", "application/octet-stream", bytes, bytes.length);
    },
  }),
};

export const sendActions = {
  send_email: defineAction({
    description: "Send a plain text email immediately. Use create_draft for review instead.", effect: "write", scopes: send, input: mail,
    run: (ctx, input) => api(ctx, `${messages}/send`, { body: encode(input) }),
  }),
  reply_email: defineAction({
    description: "Send a reply to explicit recipients in an existing Gmail thread. Also requires Gmail read access.",
    effect: "write", scopes: [...read, ...send], input: mail.omit({ subject: true }).extend({ messageId }),
    async run(ctx, input) {
      const original = await get(ctx, input.messageId, "metadata");
      const messageId = header(original.payload, "message-id");
      if (!messageId || !/^<[^<>\s]+>$/.test(messageId)) throw invalid("The original email has no valid Message-ID");
      const subject = (header(original.payload, "subject") ?? "").replace(/[\r\n]+/g, " ");
      const body = encode({ ...input, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}` }, { threadId: original.threadId, messageId });
      return api(ctx, `${messages}/send`, { body });
    },
  }),
};

export const draftActions = {
  create_draft: defineAction({
    description: "Save a plain text Gmail draft without sending it.", effect: "write", scopes: [scope("gmail.compose")], input: mail,
    run: (ctx, input) => api(ctx, `${base}/drafts`, { body: { message: encode(input) } }),
  }),
};
