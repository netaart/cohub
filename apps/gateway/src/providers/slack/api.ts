const API = "https://slack.com/api";
export const SLACK_FILE_HOST = "files.slack.com";
const REFUSED = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"]);
const PERMANENT = new Set([...REFUSED, "channel_not_found", "not_in_channel", "is_archived", "missing_scope", "restricted_action", "msg_too_long"]);

export class SlackApiError extends Error {
  override name = "SlackApiError";
  constructor(readonly code: string, readonly retryAfterSec?: number) {
    super(`Slack: ${code}`);
  }

  get refused() {
    return REFUSED.has(this.code);
  }

  get permanent() {
    return PERMANENT.has(this.code);
  }
}

const formOf = (body: Record<string, unknown>) => {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined && value !== null) form.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return form;
};

export class SlackApi {
  constructor(readonly token: string) {}

  async call<T = Record<string, unknown>>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${API}/${method}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      body: formOf(body),
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    if (response.status === 429) throw new SlackApiError("ratelimited", Number(response.headers.get("retry-after")) || 1);
    const reply = await response.json().catch(() => null) as ({ ok?: boolean; error?: string } & T) | null;
    if (reply?.ok) return reply;
    throw new SlackApiError(reply?.error ?? `http_${response.status}`);
  }
}

export type SlackFile = { id: string; name?: string; title?: string; mimetype?: string; size?: number; url_private_download?: string; mode?: string };

export type SlackMessageEvent = {
  type: "message";
  subtype?: string;
  channel: string;
  channel_type?: "channel" | "group" | "im" | "mpim";
  user?: string;
  bot_id?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  files?: SlackFile[];
  deleted_ts?: string;
  previous_message?: { user?: string; thread_ts?: string };
};

export type SlackReactionEvent = {
  type: "reaction_added" | "reaction_removed";
  user: string;
  reaction: string;
  item: { type: string; channel?: string; ts?: string };
};

export type SlackMemberEvent = {
  type: "member_joined_channel" | "member_left_channel";
  user: string;
  channel: string;
  channel_type?: string;
  inviter?: string;
};

export type SlackEvent =
  | SlackMessageEvent
  | SlackReactionEvent
  | SlackMemberEvent
  | { type: "channel_left" | "group_left"; channel: string; actor_id?: string }
  | { type: "app_uninstalled" | "tokens_revoked" };

export type SlackEventCallback = { type: "event_callback"; team_id: string; event_id: string; event: SlackEvent };

export type SlackBlockActions = {
  type: "block_actions";
  trigger_id: string;
  user: { id: string; name?: string; username?: string };
  channel?: { id: string };
  container?: { channel_id?: string; message_ts?: string; thread_ts?: string };
  message?: { ts: string; thread_ts?: string };
  actions: Array<{ action_id: string; block_id?: string; value?: string; selected_option?: { value?: string } }>;
};
