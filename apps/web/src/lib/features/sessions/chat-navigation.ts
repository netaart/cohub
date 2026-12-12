import type { UserSessionListItem } from "@neta-art/cohub";
import { chatsWorkspaceScope } from "#lib/features/sessions/chats-workspace-scope.ts";
import { withSidebarMainWindow } from "#lib/features/space/modules/window-route.ts";
import {
	buildSpaceSessionRoute,
	buildUserSessionRoute,
} from "#lib/space-routes.ts";
import { goto } from "$app/navigation";

export type ChatsVariant = "page" | "sidebar";

export function chatHref(
	session: Pick<UserSessionListItem, "id" | "spaceId">,
	variant: ChatsVariant,
) {
	return variant === "page"
		? buildSpaceSessionRoute(session.spaceId, session.id)
		: buildUserSessionRoute(session.id);
}

export function openChat(
	session: Pick<UserSessionListItem, "id" | "spaceId">,
	variant: ChatsVariant,
	isMobile: boolean,
) {
	const href = chatHref(session, variant);
	if (variant === "page") return goto(href);
	const sameSpace =
		chatsWorkspaceScope.spaceAt(new URL(window.location.href)) ===
		session.spaceId;
	return goto(sameSpace ? withSidebarMainWindow(href, { isMobile }) : href, {
		reset: false,
	});
}
