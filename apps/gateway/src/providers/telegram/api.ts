const API = "https://api.telegram.org";
export const TELEGRAM_FILE_HOST = "api.telegram.org";

export class TelegramApiError extends Error {
  override name = "TelegramApiError";
  constructor(readonly status: number, readonly description: string, readonly retryAfterSec: number | null) {
    super(`Telegram ${status}: ${description}`);
  }

  get unauthorized() {
    return this.status === 401 || this.status === 404;
  }
}

type Reply<T> = { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };

export type TelegramUser = { id: number; is_bot: boolean; first_name: string; last_name?: string; username?: string };
export type TelegramChat = { id: number; type: "private" | "group" | "supergroup" | "channel"; title?: string; first_name?: string; last_name?: string; username?: string };
export type TelegramEntity = { type: string; offset: number; length: number; user?: TelegramUser };
export type TelegramFileRef = { file_id: string; file_unique_id: string; file_size?: number; file_name?: string; mime_type?: string };

export type TelegramMessage = {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  entities?: TelegramEntity[];
  caption_entities?: TelegramEntity[];
  reply_to_message?: TelegramMessage;
  photo?: Array<TelegramFileRef & { width: number; height: number }>;
  document?: TelegramFileRef;
  audio?: TelegramFileRef;
  voice?: TelegramFileRef;
  video?: TelegramFileRef;
  video_note?: TelegramFileRef;
  animation?: TelegramFileRef;
};

type ReactionType = { type: "emoji"; emoji: string } | { type: "custom_emoji"; custom_emoji_id: string } | { type: "paid" };

export type TelegramMemberUpdate = {
  chat: TelegramChat;
  from: TelegramUser;
  date: number;
  old_chat_member: { status: string; user: TelegramUser };
  new_chat_member: { status: string; user: TelegramUser };
};

export type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: { id: string; from: TelegramUser; message?: TelegramMessage; data?: string };
  message_reaction?: {
    chat: TelegramChat;
    message_id: number;
    user?: TelegramUser;
    actor_chat?: TelegramChat;
    date: number;
    old_reaction: ReactionType[];
    new_reaction: ReactionType[];
  };
  my_chat_member?: TelegramMemberUpdate;
  chat_member?: TelegramMemberUpdate;
};

export const ALLOWED_UPDATES = ["message", "callback_query", "message_reaction", "my_chat_member", "chat_member"] as const;

export class TelegramApi {
  constructor(private readonly token: string) {}

  async call<T>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${API}/bot${this.token}/${method}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    const reply = await response.json().catch(() => null) as Reply<T> | null;
    if (reply?.ok) return reply.result as T;
    throw new TelegramApiError(reply?.error_code ?? response.status, reply?.description || `HTTP ${response.status}`, reply?.parameters?.retry_after ?? null);
  }

  /** The URL a file downloads from. It carries the bot token, so it is fetched here and never logged or sent on. */
  async fileUrl(fileId: string) {
    const file = await this.call<{ file_path?: string }>("getFile", { file_id: fileId });
    return file.file_path ? `${API}/file/bot${this.token}/${file.file_path}` : null;
  }
}
