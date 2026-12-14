import {
	buildConnectionMentionMarkdown,
	CONNECTION_MENTION_URI_PREFIX,
} from "@cohub/protocol";
import type { Connection, ConnectorId } from "@neta-art/cohub";

export type ConnectionMentionSuggestion = {
	type: "connection";
	id: string;
	connectionId: string;
	connector: ConnectorId;
	name: string;
	service: string;
	avatarUrl: string | null;
};

const MAX_CONNECTIONS = 50;

export function matchConnectionMentions(
	connections: readonly Connection[],
	query: string,
	serviceOf: (connection: Connection) => string,
): ConnectionMentionSuggestion[] {
	const q = query.trim().toLowerCase();
	return connections
		.filter((connection) => connection.status === "active")
		.map((connection) => {
			const name = connection.name || connection.label;
			const service = serviceOf(connection);
			const haystacks = [name, connection.label, service].map((text) =>
				text.toLowerCase(),
			);
			const rank = !q
				? 1
				: haystacks.some((text) => text.startsWith(q))
					? 0
					: haystacks.some((text) => text.includes(q))
						? 1
						: -1;
			return {
				rank,
				item: {
					type: "connection" as const,
					id: `connection:${connection.id}`,
					connectionId: connection.id,
					connector: connection.connector,
					name,
					service,
					avatarUrl: connection.avatarUrl,
				},
			};
		})
		.filter(({ rank }) => rank >= 0)
		.sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
		.slice(0, MAX_CONNECTIONS)
		.map(({ item }) => item);
}

export const buildConnectionMentionSnippet = (
	item: ConnectionMentionSuggestion,
) =>
	`${buildConnectionMentionMarkdown({ connectionId: item.connectionId, label: `${item.service} · ${item.name}` })} `;

export function parseConnectionMentionUri(uri: string): string | null {
	if (!uri.startsWith(CONNECTION_MENTION_URI_PREFIX)) return null;
	const id = uri.slice(CONNECTION_MENTION_URI_PREFIX.length);
	return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}
