import { type Connection, isChannelConnectorId } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { libraryHref } from "#lib/library-routes.ts";
import { m } from "#lib/paraglide/messages.js";

export type ConnectionTone = "ok" | "pending" | "warning" | "error" | "idle";

export function connectionStatus(
	connection: Connection,
	locale: Locale,
): { tone: ConnectionTone; label: string } {
	if (connection.status !== "active")
		return {
			tone: "warning",
			label: m.connections_status_needs_reauth({}, { locale }),
		};
	if (
		!isChannelConnectorId(connection.connector) ||
		(connection.connector === "feishu" && !connection.channels.length)
	)
		return { tone: "ok", label: m.connections_status_active({}, { locale }) };
	if (connection.channels.length === 0)
		return { tone: "idle", label: m.connections_status_unused({}, { locale }) };
	const health = connection.health;
	switch (health?.state) {
		case "error":
			return { tone: "error", label: m.channel_health_error({}, { locale }) };
		case "degraded":
			return {
				tone: "warning",
				label: m.channel_health_degraded({}, { locale }),
			};
		case "ready":
			return health.lastInboundAt
				? { tone: "ok", label: m.channel_health_ready({}, { locale }) }
				: {
						tone: "pending",
						label:
							connection.connector === "github" ||
							connection.connector === "feishu"
								? m.connections_waiting_event({}, { locale })
								: m.connections_status_waiting({}, { locale }),
					};
		default:
			return {
				tone: "pending",
				label: m.channel_health_connecting({}, { locale }),
			};
	}
}

export const TONE_DOT: Record<ConnectionTone, string> = {
	ok: "bg-success",
	pending: "bg-warning",
	warning: "bg-warning",
	error: "bg-error",
	idle: "bg-text-placeholder",
};

export const CONNECTIONS_HREF = libraryHref("connections");

export const connectionHref = (id: string) =>
	`${CONNECTIONS_HREF}?connection=${encodeURIComponent(id)}`;

export const ADD_CONNECTION_HREF = `${CONNECTIONS_HREF}?add=1`;
