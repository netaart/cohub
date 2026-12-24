import type { Connection } from "@neta-art/cohub";

const FEISHU_APP_ID = /^cli_[A-Za-z0-9]{4,60}$/;
const FEISHU_HOSTS: Record<string, string> = {
	feishu: "https://open.feishu.cn",
	lark: "https://open.larksuite.com",
};

const DISCORD_BOT_PERMISSIONS = "274878024768";
export const DINGTALK_CONSOLE = "https://open-dev.dingtalk.com/fe/app";

export const isFeishuAppId = (value: string | undefined) =>
	Boolean(value && FEISHU_APP_ID.test(value));

export function feishuConsole(settings: Record<string, string | undefined>) {
	const host = FEISHU_HOSTS[settings.brand ?? "feishu"] ?? FEISHU_HOSTS.feishu;
	const appId = isFeishuAppId(settings.appId) ? settings.appId : null;
	const app = appId ? `${host}/app/${appId}` : `${host}/app`;
	return {
		app,
		appId,
		security: appId ? `${app}/safe` : null,
		events: appId ? `${app}/event` : null,
		scopes: appId ? `${app}/auth` : null,
	};
}

export function discordBotLinks(connection: Pick<Connection, "settings">) {
	const id = connection.settings.applicationId;
	if (!id) return null;
	return {
		invite: `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: id, scope: "bot", permissions: DISCORD_BOT_PERMISSIONS })}`,
		portal: `https://discord.com/developers/applications/${id}/bot`,
	};
}

export function slackWorkspaceLink(connection: Pick<Connection, "settings">) {
	const url = connection.settings.teamUrl;
	return url && /^https:\/\/[a-z0-9-]+\.(enterprise\.)?slack\.com\/$/.test(url)
		? url
		: null;
}

const TELEGRAM_USERNAME = /^\w{5,32}$/;

export function telegramBotLink(connection: Pick<Connection, "settings">) {
	const username = connection.settings.username;
	return username && TELEGRAM_USERNAME.test(username)
		? `https://t.me/${username}`
		: null;
}
