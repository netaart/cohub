import type { ListenerEvent } from "../base.js";

type Raw = Record<string, unknown>;
type UserId = { open_id?: string } | undefined;

const record = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {});
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const openId = (value: unknown) => text((value as UserId)?.open_id);
const actorOf = (value: unknown) => {
  const id = openId(value);
  return id ? { id } : null;
};
const users = (value: unknown) => (Array.isArray(value) ? value : []).map((item) => {
  const user = record(item);
  return { id: openId(user.user_id), name: text(user.name) };
});

export type FeishuListenerEvent = ListenerEvent & { chatFromMessage?: boolean };

type Mapper = (raw: Raw, id: string) => FeishuListenerEvent | null;

const memberEvent = (type: "member.joined" | "member.left", reason?: string): Mapper => (raw, id) => ({
  id,
  type,
  scope: text(raw.chat_id) ? [raw.chat_id as string] : [],
  actor: actorOf(raw.operator_id),
  data: { users: users(raw.users), chatName: text(raw.name), external: raw.external === true, ...(reason ? { reason } : {}) },
});

const botEvent = (type: "bot.added" | "bot.removed"): Mapper => (raw, id) => ({
  id,
  type,
  scope: text(raw.chat_id) ? [raw.chat_id as string] : [],
  actor: actorOf(raw.operator_id),
  data: { chatName: text(raw.name), external: raw.external === true },
});

const reactionEvent = (type: "reaction.added" | "reaction.removed"): Mapper => (raw, id) => {
  // The listener's own typing indicator, and any app's, is not something a person did.
  if (raw.operator_type === "app") return null;
  return {
    id,
    type,
    scope: [],
    chatFromMessage: true,
    messageId: text(raw.message_id),
    actor: actorOf(raw.user_id),
    data: { emoji: text(record(raw.reaction_type).emoji_type) },
  };
};

const documentEvent: Mapper = (raw, id) => ({
  id,
  type: "document.edited",
  scope: [],
  actor: actorOf(Array.isArray(raw.operator_id_list) ? raw.operator_id_list[0] : raw.operator_id),
  data: { fileToken: text(raw.file_token), fileType: text(raw.file_type), ...(raw.event_type === "drive.file.title_updated_v1" ? { titleChanged: true } : {}) },
});

export const FEISHU_EVENT_MAPPERS: Record<string, Mapper> = {
  "im.message.recalled_v1": (raw, id) => ({
    id,
    type: "message.deleted",
    scope: text(raw.chat_id) ? [raw.chat_id as string] : [],
    messageId: text(raw.message_id),
    actor: null,
    data: { recallType: text(raw.recall_type) },
  }),
  "im.message.reaction.created_v1": reactionEvent("reaction.added"),
  "im.message.reaction.deleted_v1": reactionEvent("reaction.removed"),
  "card.action.trigger": (raw, id) => {
    const context = record(raw.context);
    const action = record(raw.action);
    return {
      id,
      type: "interaction",
      scope: text(context.open_chat_id) ? [context.open_chat_id as string] : [],
      messageId: text(context.open_message_id),
      actor: actorOf(raw.operator),
      data: {
        value: action.value ?? null,
        tag: text(action.tag),
        name: text(action.name),
        option: text(action.option),
        options: Array.isArray(action.options) ? action.options : null,
        formValue: action.form_value ?? null,
        inputValue: text(action.input_value),
        checked: typeof action.checked === "boolean" ? action.checked : null,
      },
    };
  },
  "im.chat.member.bot.added_v1": botEvent("bot.added"),
  "im.chat.member.bot.deleted_v1": botEvent("bot.removed"),
  "im.chat.member.user.added_v1": memberEvent("member.joined"),
  "im.chat.member.user.deleted_v1": memberEvent("member.left", "left"),
  "im.chat.member.user.withdrawn_v1": memberEvent("member.left", "withdrawn"),
  "im.chat.access_event.bot_p2p_chat_entered_v1": (raw, id) => ({
    id,
    type: "direct.opened",
    scope: text(raw.chat_id) ? [raw.chat_id as string] : [],
    actor: actorOf(raw.operator_id),
    data: { lastMessageId: text(raw.last_message_id) },
  }),
  "drive.file.edit_v1": documentEvent,
  "drive.file.title_updated_v1": documentEvent,
  "drive.file.bitable_record_changed_v1": (raw, id) => ({
    id,
    type: "base.records_changed",
    scope: [],
    actor: actorOf(raw.operator_id),
    data: {
      fileToken: text(raw.file_token),
      tableId: text(raw.table_id),
      revision: typeof raw.revision === "number" ? raw.revision : null,
      actions: (Array.isArray(raw.action_list) ? raw.action_list : []).map((item) => {
        const change = record(item);
        return { recordId: text(change.record_id), action: text(change.action), before: change.before_value ?? null, after: change.after_value ?? null };
      }),
    },
  }),
  "calendar.calendar.event.changed_v4": (raw, id) => ({
    id,
    type: "calendar.changed",
    scope: [],
    actor: null,
    data: {
      calendarId: text(raw.calendar_id),
      eventId: text(raw.calendar_event_id),
      changeType: text(raw.change_type),
      users: (Array.isArray(raw.user_id_list) ? raw.user_id_list : []).map((user) => openId(user)).filter(Boolean),
    },
  }),
};

export function feishuListenerEvent(eventType: string, raw: unknown): FeishuListenerEvent | null {
  const mapper = FEISHU_EVENT_MAPPERS[eventType];
  if (!mapper) return null;
  const body = record(raw);
  const id = text(body.event_id) ?? text(record(body.header).event_id) ?? text(body.token);
  return id ? mapper({ ...body, event_type: eventType }, id) : null;
}
