import assert from "node:assert/strict";
import { test } from "node:test";
import { sameSpaceSessionLink } from "#lib/features/space/modules/session-link.ts";
import {
	clearSpaceAddresses,
	rememberSpaceAddress,
} from "#lib/stores/space-address.ts";

const spaceId = "6be28e64-e089-45d2-b848-55fbaf88299c";
const otherSpaceId = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
const base = new URL(`https://cohub.test/spaces/${spaceId}/sessions/a`);

function rememberCurrentAddress() {
	clearSpaceAddresses();
	rememberSpaceAddress({
		id: spaceId,
		slug: "ops",
		ownerProfile: {
			userUuid: "u",
			username: "cool",
			displayName: "cool",
			avatarUrl: null,
		},
	});
}

const link = (href: string) => sameSpaceSessionLink(href, base, spaceId);

test("id address to a session in the current Space", () => {
	assert.deepEqual(link(`https://cohub.test/spaces/${spaceId}/sessions/s1`), {
		sessionId: "s1",
		turn: null,
	});
});

test("friendly address to a session in the current Space", () => {
	rememberCurrentAddress();
	assert.deepEqual(link("/cool/ops/sessions/s1"), {
		sessionId: "s1",
		turn: null,
	});
});

test("Space root opens the Space without a session", () => {
	assert.deepEqual(link(`/spaces/${spaceId}`), { sessionId: null, turn: null });
});

test("turn keeps the sequence and ignores the link's window", () => {
	assert.deepEqual(
		link(`/spaces/${spaceId}/sessions/s1?turn=3&window=app:x&appHash=%23a`),
		{ sessionId: "s1", turn: "3" },
	);
});

test("another Space is not claimed", () => {
	assert.equal(link(`/spaces/${otherSpaceId}/sessions/s1`), null);
});

test("another origin is not claimed", () => {
	assert.equal(link(`https://example.com/spaces/${spaceId}/sessions/s1`), null);
});

test("malformed links are not claimed", () => {
	assert.equal(link(`/spaces/${spaceId}/sessions/%E0%A4%A`), null);
});

test("Space root targeting a window is not claimed", () => {
	assert.equal(link(`/spaces/${spaceId}?window=app:x`), null);
});

test("fragment links are left to the browser", () => {
	assert.equal(link("#details"), null);
});
