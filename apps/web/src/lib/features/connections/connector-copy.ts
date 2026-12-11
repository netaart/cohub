import {
	CONNECTION_ERROR_CODES,
	type Connection,
	type ConnectorId,
	isHttpErrorCode,
} from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export function connectorDescription(connector: ConnectorId, locale: Locale) {
	switch (connector) {
		case "discord":
			return m.connections_connector_discord({}, { locale });
		case "feishu":
			return m.connections_connector_feishu({}, { locale });
		case "feishu_bot":
			return m.connections_connector_feishu_bot({}, { locale });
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
		case "feishu":
			return lark
				? m.connections_name_lark({}, { locale })
				: m.connections_name_feishu({}, { locale });
		case "feishu_bot":
			return lark
				? m.connections_name_lark_bot({}, { locale })
				: m.connections_name_feishu_bot({}, { locale });
	}
}

export const connectionName = (connection: Connection, locale: Locale) =>
	connectorName(connection.connector, locale, connection.settings.brand);

export function brandName(brand: string, locale: Locale) {
	return brand === "lark"
		? m.connections_name_lark({}, { locale })
		: m.connections_name_feishu({}, { locale });
}

const OPEN_PLATFORM: Record<string, string> = {
	feishu: "https://open.feishu.cn/app",
	lark: "https://open.larksuite.com/app",
};

export const openPlatformUrl = (brand: string) =>
	OPEN_PLATFORM[brand] ?? OPEN_PLATFORM.feishu;

const ERROR_COPY: Partial<Record<string, (locale: Locale) => string>> = {
	[CONNECTION_ERROR_CODES.alreadyLinked]: (locale) =>
		m.connections_error_already_linked({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationForbidden]: (locale) =>
		m.connections_error_other_account({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationInvalid]: (locale) =>
		m.connections_error_authorization_invalid({}, { locale }),
	[CONNECTION_ERROR_CODES.connectorUnavailable]: (locale) =>
		m.connections_unavailable({}, { locale }),
	[CONNECTION_ERROR_CODES.credentialsRejected]: (locale) =>
		m.connections_error_credentials_rejected({}, { locale }),
};

export function connectionErrorText(
	caught: unknown,
	fallback: string,
	locale: Locale,
) {
	for (const [code, copy] of Object.entries(ERROR_COPY)) {
		if (copy && isHttpErrorCode(caught, code)) return copy(locale);
	}
	return fallback;
}
