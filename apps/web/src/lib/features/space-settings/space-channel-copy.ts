import type { SpaceChannel } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	type ChannelProblem,
	SCOPE_ID_MAX_LENGTH,
	SCOPE_MAX_CHATS,
	type ScopeProblem,
} from "./space-channels.ts";

export function scopeProblemText(problem: ScopeProblem, locale: Locale) {
	switch (problem) {
		case "empty":
			return m.space_channel_scope_empty({}, { locale });
		case "too_many":
			return m.space_channel_scope_too_many(
				{ max: SCOPE_MAX_CHATS },
				{ locale },
			);
		case "too_long":
			return m.space_channel_scope_too_long(
				{ max: SCOPE_ID_MAX_LENGTH },
				{ locale },
			);
	}
}

export function scopeSummary(scope: SpaceChannel["scope"], locale: Locale) {
	if (scope === null) return m.space_channel_scope_every({}, { locale });
	return scope.length === 1
		? scope[0]
		: m.space_channel_scope_count({ count: scope.length }, { locale });
}

export function channelProblemText(
	problem: ChannelProblem,
	fallback: string,
	locale: Locale,
) {
	switch (problem.kind) {
		case "not_owner":
			return m.space_channel_error_not_owner({}, { locale });
		case "forbidden":
			return m.space_channel_error_forbidden({}, { locale });
		case "reconnect":
			return m.space_channel_error_reconnect({}, { locale });
		case "every_chat_taken":
			return m.space_channel_error_every_chat_taken({}, { locale });
		case "chat_taken":
			return m.space_channel_error_chat_taken(
				{ chat: problem.chat },
				{ locale },
			);
		case "already_bound":
			return m.space_channel_error_already_bound({}, { locale });
		case "bot_taken":
			return m.space_channel_error_bot_taken({}, { locale });
		case "gone":
			return m.space_channel_error_gone({}, { locale });
		case "unknown":
			return fallback;
	}
}

const ACTION_LABELS: Record<string, (locale: Locale) => string> = {
	send_message: (locale) => m.connections_action_send_message({}, { locale }),
	reply_message: (locale) => m.connections_action_reply_message({}, { locale }),
	list_chats: (locale) => m.connections_action_list_chats({}, { locale }),
	get_chat: (locale) => m.connections_action_get_chat({}, { locale }),
	list_messages: (locale) => m.connections_action_list_messages({}, { locale }),
};

export const actionLabel = (action: string, locale: Locale) =>
	ACTION_LABELS[action]?.(locale) ?? action;
