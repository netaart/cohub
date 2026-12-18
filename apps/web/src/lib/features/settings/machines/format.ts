import type { MachineUser } from "@neta-art/cohub";

export const machineUserLabel = (user: MachineUser) =>
	user.username ? `@${user.username}` : user.displayName;
