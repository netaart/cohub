import type { ByokUser } from "@neta-art/cohub";

export const byokUserLabel = (user: ByokUser) =>
	user.username ? `@${user.username}` : user.displayName;
