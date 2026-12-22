import type { Machine, MachineUser, SharedMachine } from "@neta-art/cohub";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export const machineUserLabel = (user: MachineUser) =>
	user.username ? `@${user.username}` : user.displayName;

/** When an offline machine was last connected; null while it is online. */
export function machinePresence(
	machine: Machine | SharedMachine,
	locale: Locale,
) {
	if (machine.online) return null;
	return machine.lastSeenAt
		? m.machines_last_seen(
				{ time: formatTimeAgo(machine.lastSeenAt, locale) },
				{ locale },
			)
		: m.machines_never_connected({}, { locale });
}

const OS_NAMES: Record<string, string> = {
	darwin: "macOS",
	linux: "Linux",
	windows: "Windows",
};

export const machinePlatform = ({ os, arch }: Pick<Machine, "os" | "arch">) =>
	`${OS_NAMES[os] ?? os} ${arch}`;
