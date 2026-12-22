import type { UserAppFilter, UserCronJobFilter } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import type { LibraryEntity } from "#lib/library-routes.ts";
import { m } from "#lib/paraglide/messages.js";

export function libraryEntityLabel(entity: LibraryEntity, locale: Locale) {
	switch (entity) {
		case "spaces":
			return m.library_spaces({}, { locale });
		case "apps":
			return m.library_apps({}, { locale });
		case "scheduled":
			return m.library_scheduled({}, { locale });
		case "inbox":
			return m.inbox_title({}, { locale });
		case "connections":
			return m.library_connections({}, { locale });
		case "machines":
			return m.library_machines({}, { locale });
	}
}

export function appFilterLabel(filter: UserAppFilter, locale: Locale) {
	switch (filter) {
		case "mine":
			return m.library_apps_filter_mine({}, { locale });
		case "all":
			return m.library_apps_filter_all({}, { locale });
		case "disabled":
			return m.library_apps_filter_disabled({}, { locale });
	}
}

export function cronJobFilterLabel(filter: UserCronJobFilter, locale: Locale) {
	switch (filter) {
		case "mine":
			return m.library_cron_filter_mine({}, { locale });
		case "all":
			return m.library_cron_filter_all({}, { locale });
		case "paused":
			return m.library_cron_filter_paused({}, { locale });
		case "attention":
			return m.library_cron_filter_attention({}, { locale });
	}
}
