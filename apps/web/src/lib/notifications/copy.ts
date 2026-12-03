import { isNotificationKind, type Notice } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	buildSpaceRootRoute,
	buildSpaceSessionRoute,
} from "#lib/space-routes.ts";

export function notificationCopy(notice: Notice, locale: Locale) {
	if (!isNotificationKind(notice.kind)) return null;
	const options = { locale };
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
	}
}

export function notificationHref(
	notice: Pick<Notice, "spaceId" | "sessionId" | "payload">,
) {
	if ("byokProvider" in notice.payload && notice.payload.byokProvider)
		return "/settings/byok";
	if (notice.spaceId && notice.sessionId)
		return buildSpaceSessionRoute(notice.spaceId, notice.sessionId);
	return notice.spaceId ? buildSpaceRootRoute(notice.spaceId) : "/spaces/inbox";
}
