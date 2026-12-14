import assert from "node:assert/strict";
import test from "node:test";
import { CONNECTION_ERROR_CODES, capabilityScopes } from "@cohub/protocol";
import type { ConnectorDefinition } from "./connector.js";
import { ConnectionError } from "./errors.js";
import { feishuBotConnector } from "./feishu/bot.js";
import { feishuConnector } from "./feishu/user.js";
import { createConnections } from "./service.js";

const FEISHU: ConnectorDefinition[] = [feishuConnector, feishuBotConnector];

test("every scope a Feishu action or event needs belongs to a capability", () => {
  for (const connector of FEISHU) {
    const covered = new Set((connector.capabilities ?? []).flatMap((capability) => capabilityScopes(capability, "write")));
    const needed = [...Object.values(connector.actions), ...Object.values(connector.events ?? {})].flatMap((item) => item.scopes);
    assert.deepEqual(needed.filter((scope) => !covered.has(scope)), [], connector.id);
    assert.deepEqual(new Set(connector.scopes.supported), new Set([...connector.scopes.required, ...covered]), connector.id);
  }
});

const APP = { brand: "feishu", appId: "cli_a1b2c3d4e5f6", appSecret: "secret123456" };

function feishuApp(scopes: Array<{ scope: string; token_types: string[] }>): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.endsWith("/auth/v3/tenant_access_token/internal")) return Response.json({ code: 0, tenant_access_token: "t-1", expire: 7200 });
    if (url.includes(`/application/v6/applications/${APP.appId}`)) return Response.json({ code: 0, data: { app: { scopes } } });
    throw new Error(`unexpected request ${url}`);
  };
}

const authorize = (fetcher: typeof fetch, scopes: string[]) =>
  createConnections({ db: {} as never, box: {} as never, clients: {}, fetch: fetcher }).authorize({
    userId: "u1",
    connector: "feishu",
    fields: APP,
    scopes,
    state: "s1",
    redirectUri: "https://cohub.test/api/connections/oauth/callback",
  });

test("authorizing names the scopes the app has not turned on for users instead of opening Feishu's error page", async () => {
  const fetcher = feishuApp([
    { scope: "calendar:calendar:read", token_types: ["user"] },
    { scope: "calendar:calendar.event:read", token_types: ["tenant"] },
  ]);
  await assert.rejects(authorize(fetcher, ["calendar:calendar:read", "calendar:calendar.event:read"]), (error: unknown) => {
    assert.ok(error instanceof ConnectionError);
    assert.equal(error.code, CONNECTION_ERROR_CODES.scopesNotEnabled);
    assert.deepEqual(error.scopes, ["calendar:calendar.event:read"]);
    return true;
  });
});
