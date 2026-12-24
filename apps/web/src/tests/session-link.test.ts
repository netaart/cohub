import assert from "node:assert/strict";
import { test } from "node:test";
import { sameSpaceSessionLink } from "#lib/features/space/modules/session-link.ts";
import { rememberSpaceAddress } from "#lib/stores/space-address.ts";

const spaceId = "6be28e64-e089-45d2-b848-55fbaf88299c";
const base = new URL(`https://cohub.test/spaces/${spaceId}/sessions/a`);
const link = (href: string) => sameSpaceSessionLink(href, base, spaceId);

test("id address", () => {
	assert.equal(link(`/spaces/${spaceId}/sessions/s1`)?.sessionId, "s1");
});

test("friendly address", () => {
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
	assert.equal(link("/cool/ops/sessions/s1")?.sessionId, "s1");
});

test("turn is kept verbatim", () => {
	assert.equal(link(`/spaces/${spaceId}/sessions/s1?turn=3`)?.turn, "3");
});

test("another Space is not claimed", () => {
	assert.equal(
		link("/spaces/0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0/sessions/s1"),
		null,
	);
});

test("another origin is not claimed", () => {
	assert.equal(link(`https://example.com/spaces/${spaceId}/sessions/s1`), null);
});

test("malformed link is not claimed", () => {
	assert.equal(link(`/spaces/${spaceId}/sessions/%E0%A4%A`), null);
});
