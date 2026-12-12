import {
	CONNECTION_ERROR_CODES,
	type Connection,
	type ConnectionEventType,
	type Connector,
	type ConnectorId,
	isHttpErrorCode,
} from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export function connectorDescription(connector: ConnectorId, locale: Locale) {
	switch (connector) {
		case "discord":
			return m.connections_connector_discord({}, { locale });
		case "discord_bot":
			return m.connections_connector_discord_bot({}, { locale });
		case "feishu":
			return m.connections_connector_feishu({}, { locale });
		case "feishu_bot":
			return m.connections_connector_feishu_bot({}, { locale });
		case "qq_bot":
			return m.connections_connector_qq_bot({}, { locale });
		case "wechat":
			return m.connections_connector_wechat({}, { locale });
	}
}

export function connectorName(
	connector: ConnectorId,
	locale: Locale,
	brand?: string,
) {
	const lark = brand === "lark";
	switch (connector) {
		case "discord":
			return "Discord";
		case "discord_bot":
			return "Discord Bot";
		case "feishu":
			return lark
				? m.connections_name_lark({}, { locale })
				: m.connections_name_feishu({}, { locale });
		case "feishu_bot":
			return lark
				? m.connections_name_lark_bot({}, { locale })
				: m.connections_name_feishu_bot({}, { locale });
		case "qq_bot":
			return "QQ Bot";
		case "wechat":
			return m.connections_name_wechat({}, { locale });
	}
}

export const connectionName = (connection: Connection, locale: Locale) =>
	connectorName(connection.connector, locale, connection.settings.brand);

export const connectionService = (connection: Connection, locale: Locale) =>
	connection.connector === "feishu" || connection.connector === "feishu_bot"
		? brandName(connection.settings.brand ?? "feishu", locale)
		: connectionName(connection, locale);

export function connectionCaption(connection: Connection, locale: Locale) {
	const service = connectionName(connection, locale);
	return connection.name && connection.name !== connection.label
		? `${service} · ${connection.label}`
		: service;
}

export type ConnectorKind = "bot" | "account";

export const connectorKind = (
	connector: Pick<Connector, "channel">,
): ConnectorKind => (connector.channel ? "bot" : "account");

export const connectorKindLabel = (kind: ConnectorKind, locale: Locale) =>
	kind === "bot"
		? m.connections_group_bots({}, { locale })
		: m.connections_group_accounts({}, { locale });

export function brandName(brand: string, locale: Locale) {
	return brand === "lark"
		? m.connections_brand_lark({}, { locale })
		: m.connections_brand_feishu({}, { locale });
}

const EVENT_LABELS: Record<ConnectionEventType, (locale: Locale) => string> = {
	message: (locale) => m.connections_event_message({}, { locale }),
	"message.deleted": (locale) =>
		m.connections_event_message_deleted({}, { locale }),
	"reaction.added": (locale) =>
		m.connections_event_reaction_added({}, { locale }),
	"reaction.removed": (locale) =>
		m.connections_event_reaction_removed({}, { locale }),
	interaction: (locale) => m.connections_event_interaction({}, { locale }),
	"bot.added": (locale) => m.connections_event_bot_added({}, { locale }),
	"bot.removed": (locale) => m.connections_event_bot_removed({}, { locale }),
	"member.joined": (locale) =>
		m.connections_event_member_joined({}, { locale }),
	"member.left": (locale) => m.connections_event_member_left({}, { locale }),
	"direct.opened": (locale) =>
		m.connections_event_direct_opened({}, { locale }),
	"document.edited": (locale) =>
		m.connections_event_document_edited({}, { locale }),
	"base.records_changed": (locale) =>
		m.connections_event_base_records_changed({}, { locale }),
	"calendar.changed": (locale) =>
		m.connections_event_calendar_changed({}, { locale }),
};

export const eventLabel = (type: string, locale: Locale) =>
	Object.hasOwn(EVENT_LABELS, type)
		? EVENT_LABELS[type as ConnectionEventType](locale)
		: type;

/** Where a connector's fields come from, for connectors whose setup is one step. */
export function connectorSetup(connector: ConnectorId, locale: Locale) {
	switch (connector) {
		case "discord_bot":
			return {
				text: m.connections_setup_discord_bot({}, { locale }),
				link: "Discord Developer Portal",
				href: "https://discord.com/developers/applications",
			};
		case "qq_bot":
			return {
				text: m.connections_setup_qq_bot({}, { locale }),
				link: `QQ ${m.connections_setup_open_platform({}, { locale })}`,
				href: "https://q.qq.com/",
			};
		default:
			return null;
	}
}

export function createFailedText(connector: ConnectorId, locale: Locale) {
	return connector === "feishu_bot"
		? m.connections_create_failed({}, { locale })
		: m.connections_create_failed_fields({}, { locale });
}

export function scanFailedText(reason: string, locale: Locale) {
	switch (reason) {
		case "expired":
			return m.connections_qr_expired({}, { locale });
		case "code_blocked":
			return m.connections_qr_code_blocked({}, { locale });
		case CONNECTION_ERROR_CODES.alreadyLinked:
			return m.connections_error_already_linked({}, { locale });
		case CONNECTION_ERROR_CODES.accountMismatch:
			return m.connections_error_account_mismatch({}, { locale });
		default:
			return m.connections_qr_failed({}, { locale });
	}
}

const ERROR_COPY: Partial<
	Record<string, (locale: Locale, connector?: ConnectorId) => string>
> = {
	[CONNECTION_ERROR_CODES.alreadyLinked]: (locale) =>
		m.connections_error_already_linked({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationForbidden]: (locale) =>
		m.connections_error_other_account({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationInvalid]: (locale) =>
		m.connections_error_authorization_invalid({}, { locale }),
	[CONNECTION_ERROR_CODES.connectorUnavailable]: (locale) =>
		m.connections_unavailable({}, { locale }),
	[CONNECTION_ERROR_CODES.accountMismatch]: (locale) =>
		m.connections_error_account_mismatch({}, { locale }),
	[CONNECTION_ERROR_CODES.inUse]: (locale) =>
		m.connections_error_in_use({}, { locale }),
	[CONNECTION_ERROR_CODES.credentialsRejected]: (locale, connector) =>
		connector === "discord_bot"
			? m.connections_error_token_rejected({}, { locale })
			: m.connections_error_credentials_rejected({}, { locale }),
};

export function connectionErrorText(
	caught: unknown,
	fallback: string,
	locale: Locale,
	connector?: ConnectorId,
) {
	for (const [code, copy] of Object.entries(ERROR_COPY)) {
		if (copy && isHttpErrorCode(caught, code)) return copy(locale, connector);
	}
	return fallback;
}
