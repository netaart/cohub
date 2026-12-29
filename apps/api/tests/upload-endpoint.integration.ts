import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Hono } from "hono";
import { config } from "../src/config.js";

Object.assign(config, {
  publicAssetOssEndpoint: "https://oss-us-west-1-internal.aliyuncs.com",
  publicAssetOssPublicEndpoint: undefined,
  publicAssetOssBucket: "bucket",
  publicAssetOssAccessKeyId: "key",
  publicAssetOssSecretAccessKey: "secret",
  publicAssetCdnBaseUrl: "https://cdn.example.com",
});

let execution: { spaceId: string } | null;
mock.module("../src/lib/middleware.js", { namedExports: {
  getExecutionPrincipal: () => execution,
  useAuth: () => ({ uuid: "user" }),
  requireValidId: () => true,
  authzDenied: () => new Response(null, { status: 403 }),
} });
mock.module("../src/permissions.js", { namedExports: { hasPermission: async () => true } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: { eval: async () => [1, 0] } } });
mock.module("../src/space-sandboxes.js", { namedExports: {
  getSpaceSandboxBySpaceId: async (id: string) => id === "missing" ? null : { provider: id },
} });

const app = new Hono();
app.route("/spaces/:id/public", (await import("../src/routes/spaces/public-files.route.js")).default);
app.route("/assets", (await import("../src/routes/public-assets.route.js")).default);

async function upload(path: string, body: unknown) {
  const response = await app.request(path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  return response.json();
}

test("only cloud executions get internal OSS PUT URLs, regardless of the target space", async () => {
  const file = { mimeType: "image/png", size: 123, filename: "test.png" };
  for (const spaceId of ["local", "missing", "cloud", null]) {
    execution = spaceId ? { spaceId } : null;
    const host = spaceId === "cloud" ? "bucket.oss-us-west-1-internal.aliyuncs.com" : "bucket.oss-us-west-1.aliyuncs.com";
    const plan = await upload("/spaces/cloud/public/uploads", {
      entries: [{ id: "1", relativePath: file.filename, size: file.size, mimeType: file.mimeType }],
    });
    assert.equal(new URL(plan.entries[0].uploadUrl).hostname, host);
    if (!execution) continue;
    const { asset } = await upload("/assets/uploads", { purpose: "session_image", uploadProtocol: "presigned_put_v1", spaceId, file });
    assert.equal(new URL(asset.uploadUrl).hostname, host);
  }
});
