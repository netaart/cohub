import {
	type ChannelConfig,
	type ChannelConnectorId,
	SPACE_CHANNEL_ERROR_CODES as CODES,
	type Connection,
	HttpError,
	isChannelConnectorId,
	type SpaceChannel,
	type SpaceChannelInput,
} from "@neta-art/cohub";

export const SCOPE_MAX_CHATS = 200;
export const SCOPE_ID_MAX_LENGTH = 255;

export type ChannelModel = NonNullable<NonNullable<ChannelConfig>["model"]>;

/** One of the viewer's bot connections a Space can still add; `ready` is false until it is connected again. */
export type ChannelOffer = { connection: Connection; ready: boolean };

export function channelOffers(
	connections: readonly Connection[],
	bound: readonly Pick<SpaceChannel, "connectionId">[],
	includeEvents = false,
): ChannelOffer[] {
	const taken = new Set(bound.map((channel) => channel.connectionId));
	return connections
		.filter(
			(connection) =>
				isChannelConnectorId(connection.connector) &&
				(includeEvents ||
					(connection.connector !== "github" &&
						connection.connector !== "feishu")) &&
				!taken.has(connection.id),
		)
		.map((connection) => ({
			connection,
			ready: connection.status === "active",
		}))
		.sort((a, b) => Number(b.ready) - Number(a.ready));
}

export type ScopeDraft = { every: boolean; chats: string };
export type ScopeProblem = "empty" | "too_many" | "too_long";
export type ScopeResult =
	| { ok: true; scope: string[] | null }
	| { ok: false; problem: ScopeProblem };

export const scopeDraft = (scope: readonly string[] | null): ScopeDraft => ({
	every: scope === null,
	chats: scope?.join("\n") ?? "",
});

export function parseChatIds(text: string): string[] {
	return [...new Set(text.split(/[\s,;，；、]+/u).filter(Boolean))];
}

/** `null` answers every chat; a list must name at least one chat, within what the server stores. */
export function readScope(draft: ScopeDraft): ScopeResult {
	if (draft.every) return { ok: true, scope: null };
	const scope = parseChatIds(draft.chats);
	if (scope.length === 0) return { ok: false, problem: "empty" };
	if (scope.length > SCOPE_MAX_CHATS) return { ok: false, problem: "too_many" };
	if (scope.some((id) => id.length > SCOPE_ID_MAX_LENGTH))
		return { ok: false, problem: "too_long" };
	return { ok: true, scope };
}

export type MentionKey = "requireMentionInGuild" | "requireMentionInGroup";
type MentionConfig = { inbound?: Partial<Record<MentionKey, boolean>> };

export function mentionKey(connector: ChannelConnectorId): MentionKey | null {
	if (connector === "discord_bot") return "requireMentionInGuild";
	if (
		connector === "feishu_bot" ||
		connector === "slack_bot" ||
		connector === "telegram_bot"
	)
		return "requireMentionInGroup";
	return null;
}

export type ChannelDraft = {
	model: ChannelModel | null;
	requireMention: boolean;
	scope: ScopeDraft;
	actions: string[];
};

export function channelDraft(channel: SpaceChannel): ChannelDraft {
	const key = mentionKey(channel.connection.connector);
	const inbound = (channel.config as MentionConfig | null)?.inbound;
	return {
		model: channel.config?.model ?? null,
		requireMention: key ? (inbound?.[key] ?? true) : true,
		scope: scopeDraft(channel.scope),
		actions: [...channel.actions],
	};
}

const sameModel = (a: ChannelModel | null, b: ChannelModel | null) =>
	a?.provider === b?.provider &&
	a?.id === b?.id &&
	(a?.thinkingLevel ?? null) === (b?.thinkingLevel ?? null);

const sameSet = (a: readonly string[] | null, b: readonly string[] | null) =>
	a === null || b === null
		? a === b
		: a.length === b.length && a.every((item) => b.includes(item));

export type ChannelPatchResult =
	| { ok: true; patch: SpaceChannelInput | null }
	| { ok: false; problem: ScopeProblem };

/**
 * What a save sends: only what changed. The scope and the allowed actions go out only for the connection's owner,
 * the one person the server lets change them.
 */
export function channelPatch(
	channel: SpaceChannel,
	draft: ChannelDraft,
	owner: boolean,
): ChannelPatchResult {
	const current = channelDraft(channel);
	const config: Record<string, unknown> = {};
	if (!sameModel(current.model, draft.model)) config.model = draft.model;
	const key = mentionKey(channel.connection.connector);
	if (key && current.requireMention !== draft.requireMention) {
		config.inbound = { [key]: draft.requireMention };
	}
	const patch: SpaceChannelInput = {};
	if (Object.keys(config).length > 0) patch.config = config;
	if (owner) {
		const scope = readScope(draft.scope);
		if (!scope.ok) return scope;
		if (!sameSet(channel.scope, scope.scope)) patch.scope = scope.scope;
		if (!sameSet(channel.actions, draft.actions))
			patch.actions = [...draft.actions];
	}
	return { ok: true, patch: Object.keys(patch).length > 0 ? patch : null };
}

export type ChannelProblem =
	| { kind: "not_owner" }
	| { kind: "forbidden" }
	| { kind: "reconnect" }
	| { kind: "every_chat_taken" }
	| { kind: "chat_taken"; chat: string }
	| { kind: "already_bound" }
	| { kind: "bot_taken" }
	| { kind: "gone" }
	| { kind: "unknown" };

/** Names the refusals the UI has its own words for, by the code the server sends. */
export function channelProblem(error: unknown): ChannelProblem {
	if (!(error instanceof HttpError)) return { kind: "unknown" };
	switch (error.code) {
		case CODES.notOwner:
			return { kind: "not_owner" };
		case CODES.reconnectRequired:
			return { kind: "reconnect" };
		case CODES.everyChatTaken:
			return { kind: "every_chat_taken" };
		case CODES.chatTaken:
			return {
				kind: "chat_taken",
				chat: String((error.body as { chat?: unknown } | null)?.chat ?? ""),
			};
		case CODES.alreadyBound:
			return { kind: "already_bound" };
		case CODES.botTaken:
			return { kind: "bot_taken" };
		case CODES.notBound:
			return { kind: "gone" };
	}
	return { kind: error.status === 403 ? "forbidden" : "unknown" };
}
