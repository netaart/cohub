import { sessionAwaitingInput } from "@cohub/protocol/model";
import type { SessionRecord } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export type SessionRowStatusKind =
	| "approval"
	| "ask"
	| "running"
	| "queued"
	| "stopping"
	| "failed"
	| "lost"
	| "unread"
	| "idle";

export type SessionRowStatus = {
	kind: SessionRowStatusKind;
	label: string;
	errorMessage: string | null;
	startedAt: string | null;
};

export function getSessionStoppedLabel(
	session: Pick<SessionRecord, "activeTurn" | "lastTurnIssue">,
	locale: Locale,
): string | null {
	const issue = session.lastTurnIssue;
	if (session.activeTurn || issue?.status !== "interrupted") return null;
	if (issue.reason === "billing")
		return m.session_activity_billing_stopped({}, { locale });
	return issue.reason === "abort"
		? m.session_activity_stopped({}, { locale })
		: null;
}

export function getSessionRowStatus(
	session: Pick<
		SessionRecord,
		"activeTurn" | "lastTurnIssue" | "awaitingInput"
	>,
	unread: boolean,
	locale: Locale,
	now?: number,
): SessionRowStatus {
	const turn = session.activeTurn;
	const awaiting =
		sessionAwaitingInput(session, now) ??
		(turn?.status === "suspended" ? "ask" : null);
	if (awaiting) {
		return {
			kind: awaiting,
			label: (awaiting === "approval"
				? m.session_activity_awaiting_approval
				: m.session_activity_awaiting_answer)({}, { locale }),
			errorMessage: null,
			startedAt: null,
		};
	}
	if (turn) {
		const kind =
			turn.status === "queued"
				? "queued"
				: turn.status === "abort_requested"
					? "stopping"
					: "running";
		const label =
			kind === "queued"
				? m.session_activity_queued({}, { locale })
				: kind === "stopping"
					? m.session_activity_stopping({}, { locale })
					: m.session_activity_running({}, { locale });
		return {
			kind,
			label,
			errorMessage: null,
			startedAt: kind === "running" ? (turn.startedAt ?? null) : null,
		};
	}
	const issue = session.lastTurnIssue;
	// Stops, steers, and local CLI interruptions are the user's own, not issues.
	const issueKind =
		issue?.status === "failed"
			? "failed"
			: issue?.reason === "stale_active_recovered"
				? "lost"
				: null;
	if (issue && issueKind) {
		return {
			kind: issueKind,
			label:
				issueKind === "failed"
					? m.session_activity_failed({}, { locale })
					: m.session_activity_run_lost({}, { locale }),
			errorMessage: issue.errorMessage?.replace(/\s+/g, " ").trim() || null,
			startedAt: null,
		};
	}
	if (unread) {
		return {
			kind: "unread",
			label: m.sidebar_unread({}, { locale }),
			errorMessage: null,
			startedAt: null,
		};
	}
	return {
		kind: "idle",
		label: "",
		errorMessage: null,
		startedAt: null,
	};
}
