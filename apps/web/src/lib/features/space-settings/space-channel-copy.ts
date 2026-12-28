import type { ChannelConnectorId, SpaceChannel } from "@neta-art/cohub";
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

export function scopeSummary(
	scope: SpaceChannel["scope"],
	locale: Locale,
	repositories = false,
) {
	if (repositories) {
		if (!scope) return m.connections_repos_all({}, { locale });
		return scope.length === 1
			? scope[0]
			: m.connections_repos_count({ count: scope.length }, { locale });
	}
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
	list_mailboxes: (locale) =>
		m.connections_action_list_mailboxes({}, { locale }),
	list_emails: (locale) => m.connections_action_list_emails({}, { locale }),
	search_emails: (locale) => m.connections_action_search_emails({}, { locale }),
	get_email: (locale) => m.connections_action_get_email({}, { locale }),
	download_attachment: (locale) =>
		m.connections_action_download_attachment({}, { locale }),
	get_email_send_status: (locale) =>
		m.connections_action_get_email_send_status({}, { locale }),
	get_email_recall_status: (locale) =>
		m.connections_action_get_email_recall_status({}, { locale }),
	create_draft: (locale) => m.connections_action_create_draft({}, { locale }),
	create_draft_with_attachment: (locale) =>
		m.connections_action_create_draft_with_attachment({}, { locale }),
	list_drafts: (locale) => m.connections_action_list_drafts({}, { locale }),
	get_draft: (locale) => m.connections_action_get_draft({}, { locale }),
	update_draft: (locale) => m.connections_action_update_draft({}, { locale }),
	delete_draft: (locale) => m.connections_action_delete_draft({}, { locale }),
	list_mail_folders: (locale) =>
		m.connections_action_list_mail_folders({}, { locale }),
	list_mail_labels: (locale) =>
		m.connections_action_list_mail_labels({}, { locale }),
	list_mail_signatures: (locale) =>
		m.connections_action_list_mail_signatures({}, { locale }),
	list_mail_templates: (locale) =>
		m.connections_action_list_mail_templates({}, { locale }),
	get_mail_template: (locale) =>
		m.connections_action_get_mail_template({}, { locale }),
	create_mail_folder: (locale) =>
		m.connections_action_create_mail_folder({}, { locale }),
	update_mail_folder: (locale) =>
		m.connections_action_update_mail_folder({}, { locale }),
	delete_mail_folder: (locale) =>
		m.connections_action_delete_mail_folder({}, { locale }),
	create_mail_label: (locale) =>
		m.connections_action_create_mail_label({}, { locale }),
	update_mail_label: (locale) =>
		m.connections_action_update_mail_label({}, { locale }),
	delete_mail_label: (locale) =>
		m.connections_action_delete_mail_label({}, { locale }),
	create_mail_template: (locale) =>
		m.connections_action_create_mail_template({}, { locale }),
	update_mail_template: (locale) =>
		m.connections_action_update_mail_template({}, { locale }),
	delete_mail_template: (locale) =>
		m.connections_action_delete_mail_template({}, { locale }),
	trash_emails: (locale) => m.connections_action_trash_emails({}, { locale }),
	modify_emails: (locale) => m.connections_action_modify_emails({}, { locale }),
	create_reply_draft: (locale) =>
		m.connections_action_create_reply_draft({}, { locale }),
	create_reply_draft_with_attachment: (locale) =>
		m.connections_action_create_reply_draft_with_attachment({}, { locale }),
	respond_read_receipt: (locale) =>
		m.connections_action_respond_read_receipt({}, { locale }),
	send_email: (locale) => m.connections_action_send_email({}, { locale }),
	send_email_with_attachment: (locale) =>
		m.connections_action_send_email_with_attachment({}, { locale }),
	send_draft: (locale) => m.connections_action_send_draft({}, { locale }),
	reply_email: (locale) => m.connections_action_reply_email({}, { locale }),
	forward_email: (locale) => m.connections_action_forward_email({}, { locale }),
	cancel_scheduled_email: (locale) =>
		m.connections_action_cancel_scheduled_email({}, { locale }),
	recall_email: (locale) => m.connections_action_recall_email({}, { locale }),
	list_repositories: (locale) =>
		m.connections_action_list_repositories({}, { locale }),
	get_repository: (locale) =>
		m.connections_action_get_repository({}, { locale }),
	search_issues: (locale) => m.connections_action_search_issues({}, { locale }),
	get_issue: (locale) => m.connections_action_get_issue({}, { locale }),
	create_issue: (locale) => m.connections_action_create_issue({}, { locale }),
	update_issue: (locale) => m.connections_action_update_issue({}, { locale }),
	create_comment: (locale) =>
		m.connections_action_create_comment({}, { locale }),
	get_pull_request: (locale) =>
		m.connections_action_get_pull_request({}, { locale }),
	list_pull_request_files: (locale) =>
		m.connections_action_list_pull_request_files({}, { locale }),
	create_pull_request: (locale) =>
		m.connections_action_create_pull_request({}, { locale }),
	update_pull_request: (locale) =>
		m.connections_action_update_pull_request({}, { locale }),
	request_reviewers: (locale) =>
		m.connections_action_request_reviewers({}, { locale }),
	merge_pull_request: (locale) =>
		m.connections_action_merge_pull_request({}, { locale }),
	create_review: (locale) => m.connections_action_create_review({}, { locale }),
	list_review_comments: (locale) =>
		m.connections_action_list_review_comments({}, { locale }),
	reply_review_comment: (locale) =>
		m.connections_action_reply_review_comment({}, { locale }),
	list_checks: (locale) => m.connections_action_list_checks({}, { locale }),
	list_workflow_runs: (locale) =>
		m.connections_action_list_workflow_runs({}, { locale }),
	list_workflow_jobs: (locale) =>
		m.connections_action_list_workflow_jobs({}, { locale }),
	get_job_logs: (locale) => m.connections_action_get_job_logs({}, { locale }),
	rerun_failed_jobs: (locale) =>
		m.connections_action_rerun_failed_jobs({}, { locale }),
	dispatch_workflow: (locale) =>
		m.connections_action_dispatch_workflow({}, { locale }),
	list_artifacts: (locale) =>
		m.connections_action_list_artifacts({}, { locale }),
	download_artifact: (locale) =>
		m.connections_action_download_artifact({}, { locale }),
	list_releases: (locale) => m.connections_action_list_releases({}, { locale }),
	create_release: (locale) =>
		m.connections_action_create_release({}, { locale }),
	send_file: (locale) => m.connections_action_send_file({}, { locale }),
	reply_command: (locale) => m.connections_action_reply_command({}, { locale }),
	reply_command_file: (locale) =>
		m.connections_action_reply_command_file({}, { locale }),
	upload_file: (locale) => m.connections_action_upload_file({}, { locale }),
	download_file: (locale) => m.connections_action_download_file({}, { locale }),
	recall_message: (locale) =>
		m.connections_action_recall_message({}, { locale }),
	update_message: (locale) =>
		m.connections_action_update_message({}, { locale }),
	edit_message: (locale) => m.connections_action_edit_message({}, { locale }),
	delete_message: (locale) =>
		m.connections_action_delete_message({}, { locale }),
	pin_message: (locale) => m.connections_action_pin_message({}, { locale }),
	get_chat_member: (locale) =>
		m.connections_action_get_chat_member({}, { locale }),
	set_reaction: (locale) => m.connections_action_set_reaction({}, { locale }),
	add_reaction: (locale) => m.connections_action_add_reaction({}, { locale }),
	remove_reaction: (locale) =>
		m.connections_action_remove_reaction({}, { locale }),
	list_channels: (locale) => m.connections_action_list_channels({}, { locale }),
	get_thread: (locale) => m.connections_action_get_thread({}, { locale }),
	get_user: (locale) => m.connections_action_get_user({}, { locale }),
	send_message: (locale) => m.connections_action_send_message({}, { locale }),
	reply_message: (locale) => m.connections_action_reply_message({}, { locale }),
	list_chats: (locale) => m.connections_action_list_chats({}, { locale }),
	get_chat: (locale) => m.connections_action_get_chat({}, { locale }),
	list_messages: (locale) => m.connections_action_list_messages({}, { locale }),
};

export const actionLabel = (action: string, locale: Locale) =>
	ACTION_LABELS[action]?.(locale) ?? action;

export function requireMentionText(
	connector: ChannelConnectorId,
	locale: Locale,
) {
	switch (connector) {
		case "discord_bot":
			return m.space_require_discord_mention({}, { locale });
		case "slack_bot":
			return m.space_require_slack_mention({}, { locale });
		case "telegram_bot":
			return m.space_require_telegram_mention({}, { locale });
		default:
			return m.space_require_feishu_mention({}, { locale });
	}
}
