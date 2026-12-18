import {
	Activity,
	Bell,
	CreditCard,
	Gift,
	KeyRound,
	Laptop,
	NotebookPen,
	Settings,
} from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import type { SettingsSection } from "#lib/settings-nav.ts";

export const SETTINGS_SECTION_ICONS = {
	general: Settings,
	notifications: Bell,
	activity: Activity,
	referrals: Gift,
	billing: CreditCard,
	rules: NotebookPen,
	byok: KeyRound,
	machines: Laptop,
} as const satisfies Record<SettingsSection, typeof Settings>;

export function settingsSectionLabel(section: SettingsSection, locale: Locale) {
	const options = { locale };
	switch (section) {
		case "general":
			return m.nav_general({}, options);
		case "notifications":
			return m.nav_notifications({}, options);
		case "activity":
			return m.nav_activity({}, options);
		case "referrals":
			return m.nav_referrals({}, options);
		case "billing":
			return m.nav_billing({}, options);
		case "rules":
			return m.nav_user_rules({}, options);
		case "byok":
			return m.nav_byok({}, options);
		case "machines":
			return m.nav_machines({}, options);
	}
}

export function settingsSectionTitle(section: SettingsSection, locale: Locale) {
	const options = { locale };
	switch (section) {
		case "general":
			return m.nav_general({}, options);
		case "notifications":
			return m.page_title_notifications({}, options);
		case "activity":
			return m.page_title_activity({}, options);
		case "referrals":
			return m.page_title_referrals({}, options);
		case "billing":
			return m.page_title_billing({}, options);
		case "rules":
			return m.page_title_rules({}, options);
		case "byok":
			return m.page_title_byok({}, options);
		case "machines":
			return m.page_title_machines({}, options);
	}
}
