import type { Connection } from "@neta-art/cohub";

const FEISHU_APP_ID = /^cli_[A-Za-z0-9]{4,60}$/;
const FEISHU_HOSTS: Record<string, string> = {
	feishu: "https://open.feishu.cn",
	lark: "https://open.larksuite.com",
};

const DISCORD_BOT_PERMISSIONS = "274878024768";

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
		grant: (scopes: readonly string[], identity: "tenant" | "user") =>
			appId && scopes.length > 0
				? `${app}/auth?${new URLSearchParams({ q: scopes.join(","), op_from: "openapi", token_type: identity })}`
				: null,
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
