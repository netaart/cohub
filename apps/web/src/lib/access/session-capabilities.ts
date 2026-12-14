import type { Permission } from "@neta-art/cohub";

export type SessionCapabilities = {
	prompt: boolean;
	edit: boolean;
	label: boolean;
};

export function resolveSessionCapabilities(
	space: readonly Permission[] | undefined,
	session: readonly Permission[] | undefined,
	assumed: boolean,
): SessionCapabilities {
	if (!space) return { prompt: assumed, edit: assumed, label: assumed };
	const scoped = session ?? space;
	return {
		prompt:
			space.includes("session.prompt.readonly") &&
			scoped.includes("session.prompt.readonly"),
		edit: scoped.includes("session.edit"),
		label: space.includes("space.label.assign"),
	};
}
