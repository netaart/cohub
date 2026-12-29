import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { preserveCronPayloadServerFields } from "./cron-jobs-payload.js";

const serverAuth = {
  type: "delegated_prompt",
  source: "app_session",
  actorUserId: "user-1",
  appId: "app-1",
  spaceId: "space-1",
  scopes: ["session.prompt.fullaccess"],
  appScopes: [],
  viewerScopes: ["session.prompt.fullaccess"],
  delegatedAt: "2026-01-01T00:00:00.000Z",
  exp: 1900000000,
  appViewerGrantId: "grant-1",
};

describe("preserveCronPayloadServerFields", () => {
  it("drops a client-injected auth, even null, when the original payload has none", () => {
    const forged = preserveCronPayloadServerFields(
      { content: [{ type: "text", text: "hi" }], auth: { ...serverAuth, appId: "victim-app" } },
      { content: [{ type: "text", text: "old" }] },
    );
    assert.equal("auth" in forged, false);
    assert.deepEqual(forged.content, [{ type: "text", text: "hi" }]);
    const nulled = preserveCronPayloadServerFields({ content: [], auth: null }, { content: [] });
    assert.equal("auth" in nulled, false);
  });

  it("keeps the original server auth verbatim when a client tries to replace or delete it", () => {
    const replaced = preserveCronPayloadServerFields(
      { content: [], auth: { ...serverAuth, appId: "attacker-app", scopes: ["member.manage"] } },
      { content: [], auth: serverAuth },
    );
    assert.deepEqual(replaced.auth, serverAuth);
    const deleted = preserveCronPayloadServerFields({ content: [] }, { content: [], auth: serverAuth });
    assert.deepEqual(deleted.auth, serverAuth);
  });

  it("keeps creation provenance when changing a cron prompt and strips legacy top-level oauthClientId", () => {
    const origin = { kind: "scheduled_prompt", turnId: "creator-turn" };
    const requestSource = { turnId: "creator-turn", via: "cli", oauthClientId: "studio-oauth-client" };
    const original = { origin, requestSource, auth: serverAuth };
    const updated = preserveCronPayloadServerFields(
      { content: ["new"], origin: null, oauthClientId: "forged-client", requestSource: { turnId: "editor-turn", oauthClientId: "forged-client" } },
      { ...original, oauthClientId: "legacy-unverified-client" },
    );
    assert.deepEqual(updated, { content: ["new"], ...original });
    assert.equal("oauthClientId" in updated, false);
    assert.deepEqual(preserveCronPayloadServerFields({ origin, requestSource, oauthClientId: "forged" }, {}), {});
  });
});
