import * as z from "zod";
import { defineAction, ServiceResponseError, type ConnectorContext, type ConnectorUpload } from "../connector.js";
import { feishuData, pageOf } from "./api.js";
import { decode, detail, getMessage, mailbox, mailId, mailPage, mailPath, modify, post, read, send, summary, type Message } from "./mail.js";
import { invalid } from "./refs.js";

const line = z
  .string()
  .max(998)
  .regex(/^[^\r\n\0]*$/);
const addresses = z.array(z.email()).min(1).max(100);
const content = {
  mailbox,
  signatureId: mailId.optional().describe("Append this signature to HTML mail"),
  cc: addresses.optional(),
  bcc: addresses.optional(),
  text: z.string().min(1).optional(),
  html: z.string().min(1).optional(),
};
const compose = z.strictObject({ ...content, to: addresses, subject: line });
const delivery = {
  idempotencyKey: z.string().min(1).max(128).optional().describe("Reuse for the same immediate send"),
  sendAt: z.iso.datetime({ offset: true }).optional(),
};
const draft = z.strictObject({ mailbox, draftId: mailId });
const message = z.strictObject({ mailbox, messageId: mailId });
const schedule = (at?: string) => {
  if (!at) return {};
  if (Date.parse(at) <= Date.now()) throw invalid("sendAt must be in the future");
  return { send_time: String(Math.floor(Date.parse(at) / 1000)) };
};

async function sender(c: ConnectorContext, box?: string) {
  if (box) return box;
  const profile = await feishuData(c, mailPath(undefined, "profile"));
  const address = z.email().safeParse(profile.primary_email_address);
  if (!address.success) throw invalid("Select an address from list_mailboxes");
  return address.data;
}

type Letter = z.output<typeof compose> & { inReplyTo?: string; references?: string; idempotencyKey?: string; sendAt?: string };
async function encode(c: ConnectorContext, letter: Letter, file: ConnectorUpload | null) {
  if (!letter.text && !letter.html) throw invalid("Provide text or html");
  let html = letter.html;
  if (letter.signatureId) {
    if (!html) throw invalid("A mail signature requires html");
    const data = await feishuData(c, mailPath(letter.mailbox, "settings/signatures"));
    const signature = ((data.signatures ?? []) as { id: string; content: string }[]).find((s) => s.id === letter.signatureId);
    if (!signature) throw invalid("Unknown mail signature");
    html += signature.content;
  }
  const from = await sender(c, letter.mailbox);
  const { default: MailComposer } = await import("nodemailer/lib/mail-composer");
  const node = new MailComposer({
    from,
    to: letter.to,
    cc: letter.cc,
    bcc: letter.bcc,
    subject: letter.subject.replace(/[\r\n\0]/g, " ").slice(0, 998),
    text: letter.text,
    html,
    inReplyTo: letter.inReplyTo,
    references: letter.references,
    disableFileAccess: true,
    disableUrlAccess: true,
    attachments: file ? [{ filename: file.name, content: Buffer.from(file.bytes) }] : undefined,
  }).compile();
  node.keepBcc = true;
  return (await node.build()).toString("base64url");
}

async function saveDraft(c: ConnectorContext, letter: Letter, file: ConnectorUpload | null, draftId?: string) {
  const raw = await encode(c, letter, file);
  const data = await feishuData(c, mailPath(letter.mailbox, draftId ? `drafts/${draftId}` : "drafts"), {
    method: draftId ? "PUT" : "POST",
    body: { raw },
  });
  const id = mailId.safeParse((data.draft as { id?: string })?.id ?? draftId);
  if (!id.success) throw new ServiceResponseError(502, "Missing draft id", null);
  return { draftId: id.data };
}
async function deliver(c: ConnectorContext, letter: Letter, file: ConnectorUpload | null) {
  if (letter.sendAt) {
    const body = schedule(letter.sendAt);
    const { draftId } = await saveDraft(c, letter, file);
    return feishuData(c, mailPath(letter.mailbox, `drafts/${draftId}/send`), post(body));
  }
  const raw = await encode(c, letter, file);
  return feishuData(c, mailPath(letter.mailbox, "messages/send"), post({ raw, dedupe_key: letter.idempotencyKey }));
}
const composeAction = (sending: boolean, upload: boolean) =>
  defineAction({
    description: `${sending ? "Send email" : "Save a draft without sending"}${upload ? " with an uploaded attachment" : ""}.${sending ? " For scheduled delivery also enable drafts. Never retry an uncertain send blindly." : ""}`,
    effect: "write",
    scopes: sending ? [...send, ...modify] : modify,
    file: upload ? "upload" : undefined,
    input: sending ? compose.extend(delivery) : compose,
    run: (c, i, file) => (sending ? deliver(c, i, file) : saveDraft(c, i, file)),
  });
const draftInfo = (data: { id: string; message?: Message }, offset?: number) => ({
  draftId: data.id,
  ...(data.message && (offset === undefined ? summary(data.message) : { ...detail(data.message, offset), bcc: data.message.bcc ?? [] })),
});
export const drafts = {
  create_draft: composeAction(false, false),
  create_draft_with_attachment: composeAction(false, true),
  list_drafts: defineAction({
    description: "List drafts.",
    effect: "read",
    scopes: read,
    input: z.object({ mailbox, ...mailPage }),
    async run(c, i) {
      const page = pageOf(await feishuData(c, mailPath(i.mailbox, "drafts"), { query: { page_size: i.pageSize, page_token: i.pageToken } }));
      return { ...page, items: page.items.map((item) => draftInfo(item)) };
    },
  }),
  get_draft: defineAction({
    description: "Read a draft including Bcc. Continue long bodies at nextOffset before replacing the draft.",
    effect: "read",
    scopes: read,
    input: draft.extend({ offset: z.int().nonnegative().default(0) }),
    async run(c, i) {
      const data = await feishuData(c, mailPath(i.mailbox, `drafts/${i.draftId}`), { query: { format: "full" } });
      if (!data.draft) throw new ServiceResponseError(502, "No draft returned", null);
      return draftInfo(data.draft as Parameters<typeof draftInfo>[0], i.offset);
    },
  }),
  update_draft: defineAction({
    description: "Replace a draft in full, including recipients. This removes any previous attachments.",
    effect: "write",
    scopes: modify,
    input: compose.extend({ draftId: mailId, replace: z.literal(true) }),
    run: (c, i) => saveDraft(c, i, null, i.draftId),
  }),
  delete_draft: defineAction({
    description: "Delete a draft.",
    effect: "write",
    scopes: modify,
    input: draft,
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `drafts/${i.draftId}`), { method: "DELETE" }),
  }),
};

const reply = z.strictObject({ ...content, messageId: mailId, replyAll: z.boolean().default(false) });
async function replyLetter(c: ConnectorContext, i: z.output<typeof reply>) {
  const [original, from] = await Promise.all([getMessage(c, i.mailbox, i.messageId), sender(c, i.mailbox)]);
  const { default: parse } = await import("nodemailer/lib/addressparser");
  const targets = original.reply_to ? parse(original.reply_to, { flatten: true }).map((item) => item.address) : [original.head_from?.mail_address];
  const seen = new Set([from.toLowerCase()]);
  function unique(values: (string | undefined)[]) {
    const result: string[] = [];
    for (const value of values) {
      if (!value || !z.email().safeParse(value).success) throw invalid("Invalid reply address");
      if (!seen.has(value.toLowerCase())) result.push(value);
      seen.add(value.toLowerCase());
    }
    return result;
  }
  const to = unique(targets);
  const others = i.replyAll ? [...(original.to ?? []), ...(original.cc ?? [])].map((a) => a.mail_address) : [];
  const cc = unique([...others, ...(i.cc ?? [])]);
  if (!to.length && !cc.length) throw invalid("No reply recipient other than the sender");
  const mid = original.smtp_message_id;
  if (!mid || /[\r\n]/.test(mid)) throw invalid("Missing original SMTP message id");
  const references = [original.references, mid]
    .filter(Boolean)
    .join(" ")
    .replace(/[\r\n]/g, " ");
  return {
    ...i,
    mailbox: from,
    to: to.length ? to : cc,
    cc: to.length ? cc : [],
    subject: `Re: ${(original.subject ?? "").replace(/^re:\s*/i, "")}`,
    inReplyTo: mid,
    references,
  };
}
export const sending = {
  respond_read_receipt: defineAction({
    description: "Explicitly decline a receipt or send a plain-text acknowledgment to the original sender.",
    effect: "write",
    scopes: [...read, ...modify, ...send],
    input: message.extend({ response: z.enum(["send", "decline"]) }),
    async run(c, i) {
      const m = await getMessage(c, i.mailbox, i.messageId);
      const label = "READ_RECEIPT_REQUEST";
      if (!m.label_ids?.includes(label)) throw invalid("No pending receipt request");
      const clear = () => feishuData(c, mailPath(i.mailbox, `messages/${i.messageId}/modify`), { method: "PUT", body: { remove_label_ids: [label] } });
      if (i.response === "decline") return clear();
      const target = z.email().safeParse(m.head_from?.mail_address);
      if (!target.success) throw invalid("No valid sender address");
      const sent = await deliver(
        c,
        {
          mailbox: i.mailbox,
          to: [target.data],
          subject: `Read: ${m.subject ?? ""}`,
          text: `Read at ${new Date().toISOString()}`,
          idempotencyKey: `receipt-${i.messageId}`,
        },
        null,
      );
      // Never retry a successful send because the follow-up label update failed.
      const cleared = await clear().then(() => true, () => false);
      return { ...sent, sent: true, cleared };
    },
  }),
  send_email: composeAction(true, false),
  send_email_with_attachment: composeAction(true, true),
  send_draft: defineAction({
    description: "Send or schedule an existing draft.",
    effect: "write",
    scopes: send,
    input: draft.extend({ sendAt: delivery.sendAt }),
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `drafts/${i.draftId}/send`), post(schedule(i.sendAt))),
  }),
  reply_email: defineAction({
    description: "Reply in thread. Never includes original Bcc.",
    effect: "write",
    scopes: [...read, ...send, ...modify],
    input: reply.extend(delivery),
    async run(c, i) {
      return deliver(c, await replyLetter(c, i), null);
    },
  }),
  forward_email: defineAction({
    description: "Forward plain text without attachments. Use send_email_with_attachment to resend a file.",
    effect: "write",
    scopes: [...read, ...send, ...modify],
    input: message.extend({ ...delivery, to: addresses, text: z.string().optional() }),
    async run(c, i) {
      const m = await getMessage(c, i.mailbox, i.messageId);
      if (!m.body_plain_text) throw invalid("No plain text to forward");
      return deliver(
        c,
        {
          ...i,
          subject: `Fwd: ${m.subject ?? ""}`,
          text: `${i.text ?? ""}\n\n---------- Forwarded message ----------\nFrom: ${m.head_from?.mail_address ?? ""}\n${decode(m.body_plain_text)}`,
        },
        null,
      );
    },
  }),
  cancel_scheduled_email: defineAction({
    description: "Cancel a scheduled email.",
    effect: "write",
    scopes: send,
    input: message,
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `messages/${i.messageId}/cancel_scheduled_send`), post()),
  }),
  recall_email: defineAction({
    description: "Request recall; check get_email_recall_status for results.",
    effect: "write",
    scopes: [...modify, ...send],
    input: message,
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `messages/${i.messageId}/recall`), post()),
  }),
};
export const replyDraft = (upload: boolean) =>
  defineAction({
    description: upload ? "Draft a threaded reply with a file." : "Save a threaded reply draft without sending.",
    file: upload ? "upload" : undefined,
    effect: "write",
    scopes: [...read, ...modify],
    input: reply,
    async run(c, i, file) {
      return saveDraft(c, await replyLetter(c, i), file);
    },
  });
