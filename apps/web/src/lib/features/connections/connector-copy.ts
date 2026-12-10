import {
	CONNECTION_ERROR_CODES,
	type ConnectorId,
	isHttpErrorCode,
} from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export function connectorDescription(connector: ConnectorId, locale: Locale) {
	switch (connector) {
		case "discord":
			return m.connections_connector_discord({}, { locale });
	}
}

const ERROR_COPY: Partial<Record<string, (locale: Locale) => string>> = {
	[CONNECTION_ERROR_CODES.alreadyLinked]: (locale) =>
		m.connections_error_already_linked({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationForbidden]: (locale) =>
		m.connections_error_other_account({}, { locale }),
	[CONNECTION_ERROR_CODES.authorizationInvalid]: (locale) =>
		m.connections_expired({}, { locale }),
	[CONNECTION_ERROR_CODES.connectorUnavailable]: (locale) =>
		m.connections_unavailable({}, { locale }),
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
