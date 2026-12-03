import type { ByokUser } from "@neta-art/cohub";
import { toIntlTag } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export const byokUserLabel = (user: ByokUser) =>
	user.username ? `@${user.username}` : user.displayName;

/** When a usage limit resets: the time today, or date and time when it's further out. */
export function formatResetTime(iso: string, locale: Locale) {
	const at = new Date(iso);
	const options: Intl.DateTimeFormatOptions =
		at.getTime() - Date.now() < DAY_MS
			? { hour: "2-digit", minute: "2-digit" }
			: { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
	return at.toLocaleString(toIntlTag(locale), options);
}
