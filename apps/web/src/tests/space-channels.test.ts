import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connection, SpaceChannel } from "@neta-art/cohub";
import { register } from "tsx/esm/api";

register();
const { HttpError } = await import("@neta-art/cohub");
const { channelDraft, channelOffers, channelPatch, channelProblem, readScope } =
	await import("../lib/features/space-settings/space-channels.ts");

const connection = (
	id: string,
	connector: Connection["connector"],
	status: Connection["status"] = "active",
) => ({ id, connector, status, label: id }) as Connection;

function channel(overrides: Partial<SpaceChannel> = {}): SpaceChannel {
	return {
		id: "channel-1",
		spaceId: "space-1",
		connectionId: "bot-1",
		scope: null,
		config: null,
		actions: [],
		createdAt: null,
		connection: {
			id: "bot-1",
			userId: "user-1",
			connector: "discord_bot",
			provider: "discord",
			label: "Helper",
			name: null,
			avatarUrl: null,
			status: "active",
		},
		health: { state: "ready", updatedAt: "2026-01-01T00:00:00.000Z" },
		...overrides,
	};
}

test("offers the bots not yet bound here, the ones that can answer first", () => {
	const offers = channelOffers(
		[
			connection("stale", "wechat", "needs_reauth"),
			connection("bound", "discord_bot"),
			connection("account", "discord"),
			connection("free", "feishu_bot"),
		],
		[{ connectionId: "bound" }],
	);

	assert.deepEqual(
		offers.map((offer) => [offer.connection.id, offer.ready]),
		[
			["free", true],
			["stale", false],
		],
	);
});

test("reads a list of chats however the ids are separated", () => {
	assert.deepEqual(
		readScope({ every: false, chats: " 111, 222\n333；111  444" }),
		{ ok: true, scope: ["111", "222", "333", "444"] },
	);
});

test("every chat is null, whatever is left in the list", () => {
	assert.deepEqual(readScope({ every: true, chats: "111" }), {
		ok: true,
		scope: null,
	});
});

test("a list of chats with no chat in it is not every chat", () => {
	assert.deepEqual(readScope({ every: false, chats: " ,\n" }), {
		ok: false,
		problem: "empty",
	});
});

test("refuses what the server would refuse", () => {
	const many = Array.from({ length: 201 }, (_, index) => `c${index}`).join(" ");
	assert.deepEqual(readScope({ every: false, chats: many }), {
		ok: false,
		problem: "too_many",
	});
	assert.deepEqual(readScope({ every: false, chats: "x".repeat(256) }), {
		ok: false,
		problem: "too_long",
	});
});

test("an untouched channel has nothing to save", () => {
	const bound = channel({ scope: ["111", "222"], actions: ["send_message"] });
	const draft = channelDraft(bound);
	draft.scope.chats = "222 111";

	assert.deepEqual(channelPatch(bound, draft, true), { ok: true, patch: null });
});

test("a mention change sends that option alone, for the server to merge", () => {
	const bound = channel({
		config: { inbound: { chat: false, requireMentionInGuild: false } },
	});
	const draft = { ...channelDraft(bound), requireMention: true };

	assert.deepEqual(channelPatch(bound, draft, true), {
		ok: true,
		patch: {
			config: { inbound: { requireMentionInGuild: true } },
		},
	});
});

test("clearing the model sends null and leaves other config alone", () => {
	const bound = channel({
		config: { model: { provider: "anthropic", id: "claude" } },
	});
	const draft = { ...channelDraft(bound), model: null };

	assert.deepEqual(channelPatch(bound, draft, true), {
		ok: true,
		patch: { config: { model: null } },
	});
});

test("the owner's save carries the chats and the allowed actions", () => {
	const bound = channel();
	const draft = {
		...channelDraft(bound),
		scope: { every: false, chats: "111" },
		actions: ["send_message"],
	};

	assert.deepEqual(channelPatch(bound, draft, true), {
		ok: true,
		patch: { scope: ["111"], actions: ["send_message"] },
	});
});

test("another member's save never carries the chats or the actions", () => {
	const bound = channel({ scope: ["111"] });
	const draft = {
		...channelDraft(bound),
		requireMention: false,
		scope: { every: false, chats: "" },
		actions: ["send_message"],
	};

	assert.deepEqual(channelPatch(bound, draft, false), {
		ok: true,
		patch: { config: { inbound: { requireMentionInGuild: false } } },
	});
});

test("an owner cannot save an empty list of chats", () => {
	const bound = channel({ scope: ["111"] });
	const draft = {
		...channelDraft(bound),
		scope: { every: false, chats: "" },
	};

	assert.deepEqual(channelPatch(bound, draft, true), {
		ok: false,
		problem: "empty",
	});
});

test("names the refusals the server sends", () => {
	const refused = (status: number, code: string, extra: object = {}) =>
		channelProblem(
			new HttpError("refused", status, { message: "refused", code, ...extra }),
		);

	assert.deepEqual(refused(403, "channel_not_owner"), { kind: "not_owner" });
	assert.deepEqual(refused(403, ""), { kind: "forbidden" });
	assert.deepEqual(refused(409, "channel_reconnect_required"), {
		kind: "reconnect",
	});
	assert.deepEqual(refused(409, "channel_every_chat_taken"), {
		kind: "every_chat_taken",
	});
	assert.deepEqual(refused(409, "channel_chat_taken", { chat: "1234567890" }), {
		kind: "chat_taken",
		chat: "1234567890",
	});
	assert.deepEqual(refused(409, "channel_already_bound"), {
		kind: "already_bound",
	});
	assert.deepEqual(refused(409, "channel_bot_taken"), { kind: "bot_taken" });
	assert.deepEqual(refused(404, "channel_not_bound"), { kind: "gone" });
	assert.deepEqual(refused(500, ""), { kind: "unknown" });
	assert.deepEqual(channelProblem(new Error("offline")), { kind: "unknown" });
});
