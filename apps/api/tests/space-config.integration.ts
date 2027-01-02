import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";

const client = await createTestDatabase();
after(() => client.close());
const scheduled: unknown[] = [];
const user = () => ({ uuid: "owner" });
mock.module("../src/db/index.js", { exports: { db: drizzle(client) } });
mock.module("../src/lib/middleware.js", { exports: { useAuth: user, getOptionalAuth: user, requireValidId: () => true, authzDenied: assert.fail } });
mock.module("../src/permissions.js", { exports: { hasPermission: async () => true } });
mock.module("../src/space-list-events.js", { exports: { dispatchSpaceListChanged: async () => {} } });
mock.module("../src/routes/spaces/space-response.js", { exports: { serializeSpaceForResponse: (row: unknown) => row } });
mock.module("../src/space-sandboxes.js", { exports: { getSpaceSandboxBySpaceId: async () => null, markSandboxSpecPendingRestart: assert.fail, resizeSpaceSandboxToSpec: assert.fail } });
mock.module("../src/sandbox-idle-scheduler.js", { exports: { scheduleSandboxAutoDestroy: async ({ policy }: { policy: unknown }) => scheduled.push(policy) } });
mock.module("../src/space-sandbox-preferences.js", { exports: {
  getSandboxImageCatalog: () => ({ default: "test" }),
  resolveSpaceSandboxPreferences: async () => ({ effective: { spec: "standard", image: "default" }, allowedSpec: "standard", imageRef: "test" }),
} });

const { default: router } = await import("../src/routes/spaces/config.route.js");

test("concurrent settings changes preserve never until an idle timeout replaces it", async () => {
  const legacy = { mode: "never" };
  const idle = { mode: "idle", ttlSeconds: 7201 };
  const meta = { config: { sandbox: { autoDestroy: legacy } } };
  const { rows } = await client.query<{ id: string }>("INSERT INTO v2.spaces (user_uuid, name, meta) VALUES ('owner', 'Legacy', $1) RETURNING id", [meta]);
  const path = `/${rows[0]?.id}/config`;
  const patch = async (sandbox: object) => (await router.request(path, { method: "PATCH", body: JSON.stringify({ sandbox }) })).status;
  const policy = async () => ((await (await router.request(path)).json()) as { config: { sandbox: { autoDestroy: unknown } } }).config.sandbox.autoDestroy;

  assert.equal(await patch({ image: "default" }), 200);
  assert.deepEqual(await policy(), legacy);
  assert.deepEqual(await Promise.all([patch({ autoDestroy: idle }), patch({ image: null })]), [200, 200]);
  assert.equal(await patch({ autoDestroy: legacy }), 400);
  assert.deepEqual(await policy(), idle);
  assert.deepEqual(scheduled, [idle]);
});
