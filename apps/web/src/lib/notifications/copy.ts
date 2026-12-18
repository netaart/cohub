import {
	isNotificationKind,
	type Notice,
	notificationPath,
} from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	buildSpaceRootRoute,
	buildSpaceSessionRoute,
} from "#lib/space-routes.ts";

export function notificationCopy(notice: Notice, locale: Locale) {
	if (!isNotificationKind(notice.kind)) return null;
	const options = { locale };
	if (notice.kind === "gift") {
		const actor = notice.actors[0]?.displayName ?? m.notif_someone({}, options);
		const amount = `$${notice.payload.amountUsd}`;
		const titles = {
			received: () => m.notif_gift_received({ actor, amount }, options),
			claimed: () => m.notif_gift_claimed({ actor, amount }, options),
			delivered: () => m.notif_gift_delivered({ actor, amount }, options),
			refunded: () => m.notif_gift_refunded({ amount }, options),
		};
		return {
			title: titles[notice.payload.event](),
			body: notice.payload.message ?? "",
			failed: false,
		};
	}
	const where = notice.payload.sessionTitle || notice.payload.spaceTitle;
	switch (notice.kind) {
		case "mention": {
			const actor =
				notice.actors[0]?.displayName ?? m.notif_someone({}, options);
			const provider = notice.payload.byokProvider;
			if (provider)
				return {
					title: m.notif_byok_shared({ actor, provider }, options),
					body: "",
					failed: false,
				};
			const machine = notice.payload.machine;
			if (machine)
				return {
					title: m.notif_machine_shared({ actor, machine }, options),
					body: "",
					failed: false,
				};
			return {
				title: where
					? m.notif_mentioned_you_in({ actor, where }, options)
					: m.notif_mentioned_you({ actor }, options),
				body: notice.payload.preview ?? "",
				failed: false,
			};
		}
		case "turn.finished": {
			const subject = where || m.notif_your_task({}, options);
			const failed = notice.payload.status === "failed";
			return {
				title: failed
					? m.notif_turn_failed({ subject }, options)
					: m.notif_turn_finished({ subject }, options),
				body: notice.payload.preview ?? "",
				failed,
			};
		}
		case "input.requested": {
			const subject = where || m.notif_your_task({}, options);
			return {
				title: notice.payload.held
					? m.notif_input_confirm({ subject }, options)
					: m.notif_input_requested({ subject }, options),
				body: notice.payload.title ?? "",
				failed: false,
			};
		}
	}
}

export function notificationHref(
	notice: Pick<Notice, "spaceId" | "sessionId" | "payload">,
) {
	if ("amountUsd" in notice.payload) return notificationPath(notice);
	if ("byokProvider" in notice.payload && notice.payload.byokProvider)
		return "/settings/byok";
	if ("machine" in notice.payload && notice.payload.machine)
		return "/settings/machines";
	if (notice.spaceId && notice.sessionId)
		return buildSpaceSessionRoute(notice.spaceId, notice.sessionId);
	return notice.spaceId ? buildSpaceRootRoute(notice.spaceId) : "/spaces/inbox";
}
