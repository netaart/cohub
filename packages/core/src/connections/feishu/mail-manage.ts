import * as z from "zod";
import { defineAction } from "../connector.js";
import { feishuData } from "./api.js";
import { mailbox, mailId, mailPath, modify, post, profile, read } from "./mail.js";
import { invalid } from "./refs.js";

const ids = z.array(mailId).min(1).max(20);
const batch = z.object({ mailbox, messageIds: ids });
const name = z.string().trim().min(1).max(100);
const list = (path: string, description: string) =>
  defineAction({
    description,
    effect: "read",
    scopes: [profile],
    input: z.object({ mailbox }),
    run: (c, i) => feishuData(c, mailPath(i.mailbox, path)),
  });
const remove = (kind: string) =>
  defineAction({
    description: `Delete a mail ${kind} by id.`,
    effect: "write",
    scopes: modify,
    input: z.object({ mailbox, id: mailId, confirmed: z.literal(true) }),
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `${kind}s/${i.id}`), { method: "DELETE" }),
  });
const folder = (update: boolean) =>
  defineAction({
    description: update ? "Rename or move a folder." : "Create a mail folder.",
    effect: "write",
    scopes: modify,
    input: z.object({ mailbox, name, parentFolderId: update ? mailId.optional() : mailId, id: update ? mailId : z.never().optional() }),
    run: (c, i) =>
      feishuData(c, mailPath(i.mailbox, i.id ? `folders/${i.id}` : "folders"), {
        method: update ? "PATCH" : "POST",
        body: { name: i.name, parent_folder_id: i.parentFolderId },
      }),
  });
const label = (update: boolean) =>
  defineAction({
    description: update ? "Update a mail label." : "Create a mail label.",
    effect: "write",
    scopes: modify,
    input: z.object({ mailbox, name, color: z.string().optional(), id: update ? mailId : z.never().optional() }),
    run: (c, i) =>
      feishuData(c, mailPath(i.mailbox, i.id ? `labels/${i.id}` : "labels"), {
        method: update ? "PATCH" : "POST",
        body: { label: { name: i.name, background_color: i.color } },
      }),
  });
const template = (update: boolean) =>
  defineAction({
    description: update ? "Update a mail template's name, subject and body." : "Create a mail template.",
    effect: "write",
    scopes: modify,
    input: z.object({
      mailbox,
      name,
      subject: z.string().max(1000),
      content: z.string().min(1),
      html: z.boolean().default(false),
      id: update ? mailId : z.never().optional(),
    }),
    async run(c, i) {
      const path = mailPath(i.mailbox, i.id ? `templates/${i.id}` : "templates");
      const current = update ? ((await feishuData(c, path)).template as object) : {};
      return feishuData(c, path, {
        method: update ? "PUT" : "POST",
        body: { template: { ...current, name: i.name, subject: i.subject, template_content: i.content, is_plain_text_mode: !i.html } },
      });
    },
  });
export const manage = {
  list_mail_folders: list("folders", "List mail folders."),
  list_mail_labels: list("labels", "List mail labels."),
  list_mail_signatures: list("settings/signatures", "List signatures and their usage."),
  list_mail_templates: list("templates", "List mail templates."),
  get_mail_template: defineAction({
    description: "Read a mail template.",
    effect: "read",
    scopes: [profile],
    input: z.object({ mailbox, id: mailId }),
    run: (c, i) => feishuData(c, mailPath(i.mailbox, `templates/${i.id}`)),
  }),
  create_mail_folder: folder(false),
  update_mail_folder: folder(true),
  delete_mail_folder: remove("folder"),
  create_mail_label: label(false),
  update_mail_label: label(true),
  delete_mail_label: remove("label"),
  create_mail_template: template(false),
  update_mail_template: template(true),
  delete_mail_template: remove("template"),
  trash_emails: defineAction({
    description: "Move messages to trash, not permanent deletion.",
    effect: "write",
    scopes: modify,
    input: batch,
    run: (c, i) => feishuData(c, mailPath(i.mailbox, "messages/batch_trash"), post({ message_ids: i.messageIds })),
  }),
  modify_emails: defineAction({
    description: "Mark messages read or starred, change labels or move to a folder.",
    effect: "write",
    scopes: modify,
    input: batch.extend({
      read: z.boolean().optional(),
      starred: z.boolean().optional(),
      folderId: mailId.optional(),
      addLabels: ids.optional(),
      removeLabels: ids.optional(),
    }),
    async run(c, i) {
      const add = new Set(i.addLabels),
        remove = new Set(i.removeLabels);
      if (i.read !== undefined) (i.read ? remove : add).add("UNREAD");
      if (i.starred !== undefined) (i.starred ? add : remove).add("FLAGGED");
      if (!i.folderId && !add.size && !remove.size) throw invalid("No changes requested");
      if ([...add].some((id) => remove.has(id))) throw invalid("Conflicting label changes");
      return feishuData(
        c,
        mailPath(i.mailbox, "messages/batch_modify"),
        post({ message_ids: i.messageIds, add_label_ids: [...add], remove_label_ids: [...remove], add_folder: i.folderId }),
      );
    },
  }),
};
export const sharing = defineAction({
  description: "Share a message as a Feishu chat card. Owner confirmation required.",
  ownerOnly: true,
  effect: "write",
  scopes: [profile, ...read, "im:message", "im:message.send_as_user"],
  input: z.object({ mailbox, messageId: mailId, chatId: mailId, confirmed: z.literal(true) }),
  async run(c, i) {
    const data = await feishuData(c, mailPath(i.mailbox, "messages/share_token"), post({ message_id: i.messageId }));
    return feishuData(c, mailPath(i.mailbox, `share_tokens/${mailId.parse(data.card_id)}/send`), {
      ...post({ receive_id: i.chatId }),
      query: { receive_id_type: "chat_id" },
    });
  },
});
