import assert from "node:assert/strict";
import { it } from "node:test";
import { ALL_PERMISSIONS, ROLE_PERMISSIONS, hasPermission, isUserLevelPermission, type PermissionStore } from "./index.js";

it("space.create is account-level, never a role permission", () => {
  assert.ok(isUserLevelPermission("space.create"));
  for (const role of Object.keys(ROLE_PERMISSIONS) as Array<keyof typeof ROLE_PERMISSIONS>) {
    assert.ok(!ROLE_PERMISSIONS[role].has("space.create"));
  }
});

// App management is a builder capability: hosts and builders may create and
// manage Apps, guests may not.
it("app management is a host and builder capability", () => {
  assert.ok(ROLE_PERMISSIONS.host.has("app.manage"));
  assert.ok(ROLE_PERMISSIONS.builder.has("app.manage"));
  assert.ok(!ROLE_PERMISSIONS.guest.has("app.manage"));
  assert.ok(!(ALL_PERMISSIONS as readonly string[]).includes("app.publish"));
});

// Session sharing is gated on the dedicated `session.access.manage` permission:
// builders and hosts may share a session, while member management stays host-only.
it("session sharing is a builder capability, member management is not", () => {
  assert.ok(ROLE_PERMISSIONS.builder.has("session.access.manage"));
  assert.ok(ROLE_PERMISSIONS.builder.has("session.view"));
  assert.ok(!ROLE_PERMISSIONS.builder.has("member.manage"));
  assert.ok(ROLE_PERMISSIONS.host.has("session.access.manage"));
  assert.ok(ROLE_PERMISSIONS.host.has("member.manage"));
  assert.ok(!ROLE_PERMISSIONS.guest.has("session.access.manage"));
});

it("a shared session stays read-only for non-members, even on older builder rows", async () => {
  const store: PermissionStore = {
    getSpaceMemberRole: async () => null,
    getAccessPolicy: async (type) => type === "session"
      ? { signedInUserRole: "builder", anonymousUserRole: "guest" }
      : { signedInUserRole: "builder", anonymousUserRole: null },
    getSessionSpaceId: async () => "space",
  };
  const check = (permission: "session.view" | "session.prompt.readonly", sessionId?: string) =>
    hasPermission({ store, user: { uuid: "visitor" }, permission, context: { spaceId: "space", sessionId } });
  assert.ok(await check("session.view", "session"));
  assert.ok(!(await check("session.prompt.readonly", "session")));
  assert.ok(await check("session.prompt.readonly"));
});
