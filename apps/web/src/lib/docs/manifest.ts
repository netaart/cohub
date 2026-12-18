import type {
	DocsLocale,
	DocsNavItem,
	DocsSection,
	DocsSectionId,
} from "./types.ts";

/**
 * Product docs navigation.
 * Content slugs are shared across locales; titles are localized via maps below.
 */
const NAV_ITEMS: DocsNavItem[] = [
	{
		slug: "",
		title: "Overview",
		section: "learn",
		file: "index.md",
	},
	{
		slug: "learn/quick-start",
		title: "Quick start",
		section: "learn",
		file: "learn/quick-start.md",
	},
	{
		slug: "learn/core-concepts",
		title: "Core concepts",
		section: "learn",
		file: "learn/core-concepts.md",
	},
	{
		slug: "learn/product-map",
		title: "Product map",
		section: "learn",
		file: "learn/product-map.md",
	},
	{
		slug: "workspace/spaces",
		title: "Spaces",
		section: "workspace",
		file: "workspace/spaces.md",
	},
	{
		slug: "workspace/chats",
		title: "Chats",
		section: "workspace",
		file: "workspace/chats.md",
	},
	{
		slug: "workspace/files-and-sandbox",
		title: "Files & Sandbox",
		section: "workspace",
		file: "workspace/files-and-sandbox.md",
	},
	{
		slug: "workspace/saves",
		title: "Saves",
		section: "workspace",
		file: "workspace/saves.md",
	},
	{
		slug: "workspace/local-runtime",
		title: "Local Runtime",
		section: "workspace",
		file: "workspace/local-runtime.md",
	},
	{
		slug: "workspace/machines",
		title: "Machines",
		section: "workspace",
		file: "workspace/machines.md",
	},
	{
		slug: "workspace/displays",
		title: "Displays & Screens",
		section: "workspace",
		file: "workspace/displays.md",
	},
	{
		slug: "create/apps",
		title: "Apps",
		section: "create",
		file: "create/apps.md",
	},
	{
		slug: "create/boards",
		title: "Boards",
		section: "create",
		file: "create/boards.md",
	},
	{
		slug: "create/media-and-models",
		title: "Models & Generation",
		section: "create",
		file: "create/media-and-models.md",
	},
	{
		slug: "create/public-files",
		title: "Public files",
		section: "create",
		file: "create/public-files.md",
	},
	{
		slug: "collaborate/members-and-access",
		title: "Members, invites & access",
		section: "collaborate",
		file: "collaborate/members-and-access.md",
	},
	{
		slug: "collaborate/channels",
		title: "Channels",
		section: "collaborate",
		file: "collaborate/channels.md",
	},
	{
		slug: "collaborate/rooms",
		title: "Realtime Rooms & RTC",
		section: "collaborate",
		file: "collaborate/rooms.md",
	},
	{
		slug: "extend/mods-skills-and-prompts",
		title: "Mods, Skills & Prompts",
		section: "extend",
		file: "extend/mods-skills-and-prompts.md",
	},
	{
		slug: "extend/tasks-and-schedules",
		title: "Tasks & Scheduled prompts",
		section: "extend",
		file: "extend/tasks-and-schedules.md",
	},
	{
		slug: "extend/hooks-and-webhooks",
		title: "Space Hooks & Webhooks",
		section: "extend",
		file: "extend/hooks-and-webhooks.md",
	},
	{
		slug: "account/byok",
		title: "BYOK",
		section: "account",
		file: "account/byok.md",
	},
	{
		slug: "account/billing-and-wallet",
		title: "Billing, Wallet & Commerce",
		section: "account",
		file: "account/billing-and-wallet.md",
	},
	{
		slug: "account/inbox-and-notifications",
		title: "Inbox & Notifications",
		section: "account",
		file: "account/inbox-and-notifications.md",
	},
	{
		slug: "account/profile-labels-and-referrals",
		title: "Profile, Labels & Referrals",
		section: "account",
		file: "account/profile-labels-and-referrals.md",
	},
	{
		slug: "developers/apps",
		title: "App development",
		section: "developers",
		file: "developers/apps.md",
	},
	{
		slug: "developers/cli",
		title: "CLI",
		section: "developers",
		file: "developers/cli.md",
	},
	{
		slug: "developers/sdk",
		title: "SDK",
		section: "developers",
		file: "developers/sdk.md",
	},
	{
		slug: "developers/self-hosting",
		title: "Self-hosting",
		section: "developers",
		file: "developers/self-hosting.md",
	},
];

const SECTION_TITLES: Record<DocsLocale, Record<DocsSectionId, string>> = {
	en: {
		learn: "Learn",
		workspace: "Workspace",
		create: "Create & Share",
		collaborate: "Collaborate",
		extend: "Extend",
		account: "Account",
		developers: "Developers",
	},
	zh: {
		learn: "入门",
		workspace: "工作区",
		create: "创作与分享",
		collaborate: "协作",
		extend: "扩展",
		account: "账户",
		developers: "开发者",
	},
};

const NAV_TITLES: Record<DocsLocale, Record<string, string>> = {
	en: Object.fromEntries(NAV_ITEMS.map((item) => [item.slug, item.title])),
	zh: {
		"": "概览",
		"learn/quick-start": "快速开始",
		"learn/core-concepts": "核心概念",
		"learn/product-map": "产品地图",
		"workspace/spaces": "Spaces",
		"workspace/chats": "Chats",
		"workspace/files-and-sandbox": "Files 与 Sandbox",
		"workspace/saves": "Saves",
		"workspace/local-runtime": "本地 Runtime",
		"workspace/machines": "机器",
		"workspace/displays": "屏幕与显示",
		"create/apps": "Apps",
		"create/boards": "画板",
		"create/media-and-models": "模型与多模态生成",
		"create/public-files": "公共文件",
		"collaborate/members-and-access": "成员、邀请与权限",
		"collaborate/channels": "外部消息渠道",
		"collaborate/rooms": "实时房间与音视频",
		"extend/mods-skills-and-prompts": "Mods、Skills 与提示模板",
		"extend/tasks-and-schedules": "任务与定时提示",
		"extend/hooks-and-webhooks": "Space Hooks 与 Webhooks",
		"account/byok": "BYOK",
		"account/billing-and-wallet": "计费、Space 钱包与商业化",
		"account/inbox-and-notifications": "收件箱与通知",
		"account/profile-labels-and-referrals": "个人资料、标签与推荐",
		"developers/apps": "App 开发",
		"developers/cli": "CLI",
		"developers/sdk": "SDK",
		"developers/self-hosting": "自部署",
	},
};

const SECTION_ORDER: DocsSectionId[] = [
	"learn",
	"workspace",
	"create",
	"collaborate",
	"extend",
	"account",
	"developers",
];

export const DOCS_LOCALES: DocsLocale[] = ["en", "zh"];
export const DEFAULT_DOCS_LOCALE: DocsLocale = "en";

export function isDocsLocale(
	value: string | null | undefined,
): value is DocsLocale {
	return value === "en" || value === "zh";
}

export function docsHref(slug: string, locale: DocsLocale = "en"): string {
	const normalized = slug.replace(/^\/+|\/+$/g, "");
	if (locale === "en") {
		return normalized ? `/docs/${normalized}` : "/docs";
	}
	return normalized ? `/zh/docs/${normalized}` : "/zh/docs";
}

export function alternateDocsHref(slug: string, locale: DocsLocale): string {
	return docsHref(slug, locale === "en" ? "zh" : "en");
}

export function getDocsNavItems(): DocsNavItem[] {
	return NAV_ITEMS;
}

export function getDocsNavTitle(
	slug: string,
	locale: DocsLocale = "en",
): string {
	return NAV_TITLES[locale][slug] ?? NAV_TITLES.en[slug] ?? (slug || "Docs");
}

export function getDocsSections(locale: DocsLocale = "en"): DocsSection[] {
	return SECTION_ORDER.map((id) => ({
		id,
		title: SECTION_TITLES[locale][id],
		items: NAV_ITEMS.filter((item) => item.section === id).map((item) => ({
			...item,
			title: getDocsNavTitle(item.slug, locale),
			href: docsHref(item.slug, locale),
		})),
	})).filter((section) => section.items.length > 0);
}

export function getDocsSectionTitle(
	id: DocsSectionId,
	locale: DocsLocale = "en",
): string {
	return SECTION_TITLES[locale][id];
}

export function findDocsNavItem(slug: string): DocsNavItem | null {
	const normalized = slug.replace(/^\/+|\/+$/g, "");
	return NAV_ITEMS.find((item) => item.slug === normalized) ?? null;
}

/** Parse locale + content slug from a docs pathname. */
export function parseDocsPath(pathname: string): {
	locale: DocsLocale;
	slug: string;
} {
	const path = pathname.replace(/\/+$/, "") || "/";
	if (path === "/docs" || path === "/docs/") {
		return { locale: "en", slug: "" };
	}
	if (path.startsWith("/docs/")) {
		return { locale: "en", slug: path.slice("/docs/".length) };
	}
	if (path === "/zh/docs" || path === "/zh/docs/") {
		return { locale: "zh", slug: "" };
	}
	if (path.startsWith("/zh/docs/")) {
		return { locale: "zh", slug: path.slice("/zh/docs/".length) };
	}
	return { locale: "en", slug: "" };
}
