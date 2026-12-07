import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSpaceInvitePath, buildSpacePath } from "../src/apis/invitations.js";

test("space and invite paths prefer owner and slug, encode, and require stable identifiers", () => {
  assert.equal(
    buildSpacePath({ spaceId: "space-id", ownerUsername: "alice", spaceSlug: "product team" }),
    "/alice/product%20team",
  );
  assert.equal(
    buildSpacePath({ spaceId: "space/id", ownerUsername: "alice", spaceSlug: null }),
    "/spaces/space%2Fid",
  );
  assert.equal(
    buildSpaceInvitePath({
      spaceId: "space-id",
      ownerUsername: "alice",
      spaceSlug: "research",
      inviteCode: "inv_a/b",
    }),
    "/alice/research/join/inv_a%2Fb",
  );
  assert.throws(() => buildSpacePath({ spaceId: " " }), /spaceId is required/);
  assert.throws(
    () => buildSpaceInvitePath({ spaceId: "space-id", inviteCode: "" }),
    /inviteCode is required/,
  );
});
