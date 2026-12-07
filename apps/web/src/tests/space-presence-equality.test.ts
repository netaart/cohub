import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpacePresenceUser } from "@neta-art/cohub";
import { arePresenceUsersEqual } from "../lib/features/space/modules/space-presence-equality.ts";

function makeUser(
	overrides: Partial<SpacePresenceUser> = {},
): SpacePresenceUser {
	return {
		userId: "user-1",
		connectionCount: 1,
		lastSeenAt: "2026-07-14T00:00:00.000Z",
		meta: null,
		metas: [],
		profile: {
			userUuid: "user-1",
			displayName: "Ada",
			avatarUrl: null,
			username: null,
		},
		...overrides,
	};
}

test("arePresenceUsersEqual detects profile, meta and metas changes", () => {
	assert.equal(arePresenceUsersEqual([makeUser()], [makeUser()]), true);
	for (const next of [
		makeUser({
			profile: {
				userUuid: "user-1",
				displayName: "Bob",
				avatarUrl: null,
				username: null,
			},
		}),
		makeUser({ metas: [{ panels: [{ kind: "session" }] }] }),
		makeUser({ meta: { panels: [{ kind: "files" }] } }),
	]) {
		assert.equal(arePresenceUsersEqual([makeUser()], [next]), false);
	}
	assert.equal(
		arePresenceUsersEqual(
			[makeUser({ meta: { panels: [{ kind: "session" }] } })],
			[makeUser({ meta: { panels: [{ kind: "files" }] } })],
		),
		false,
	);
});
