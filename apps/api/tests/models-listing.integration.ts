import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, mock, test } from "node:test";

process.env.LOG_LEVEL = "silent";

const SECRET = "upstream-secret";
const connection = { baseUrl: `https://${SECRET}.test`, headers: { "x-upstream": SECRET } };
const provider = (models: unknown[]) => ({ providers: { cohub: { apiKey: SECRET, ...connection, models } } });
const generation = (model: string, hidden: boolean) => ({
  schema: "neta.generation.model.v1",
  model,
  hidden,
  adapter: { type: "openai.images", model: SECRET },
  content: { input: [{ type: "text" }] },
  internalNote: SECRET,
});

const root = await mkdtemp(join(tmpdir(), "models-listing-"));
after(() => rm(root, { recursive: true, force: true }));
for (const [path, content] of Object.entries({
  "models.json": provider([{ id: "draft", hidden: true }, { id: "chat", internalNote: SECRET, ...connection }]),
  "decisions.json": provider([{ id: "draft", hidden: true }, { id: "luna" }]),
  "generations/draft.json": generation("draft", true),
  "generations/image.json": generation("image", false),
})) {
  const file = join(root, "platform/.cohub", path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(content));
}

let user: { uuid: string } | null = null;
const userReads: string[] = [];
mock.module("../src/config.js", { namedExports: { config: { platformConfigRoot: root, checkpointCacheRoot: root } } });
mock.module("../src/lib/middleware.js", { namedExports: {
  getOptionalAuth: () => user,
  authzDenied: (c: { json: (body: unknown, status: number) => Response }) => c.json({}, user ? 403 : 401),
} });
mock.module("../src/permissions.js", { namedExports: { hasPermission: async () => false } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: {
  get: async (key: string) => {
    if (key.includes(":user:")) userReads.push(key);
    return null;
  },
  set: async () => "OK",
} } });
mock.module("../src/db/index.js", { namedExports: { db: {} } });
mock.module("../src/byok.js", { namedExports: { byokVault: null } });
mock.module("@cohub/core/byok", { namedExports: { listByokRuntimeProviders: async (_db: unknown, userId: string) => {
  userReads.push(userId);
  return [];
} } });
mock.module("@cohub/core/space-mods", { namedExports: { loadSpaceModModelLayers: async () => [] } });
mock.module("../src/model-offers.js", { namedExports: {
  priceModelListing: async (_userId: string | null, items: unknown[], subjectOf: (item: unknown) => { model: string }) =>
    items.map((item) => ({ offer: { ruleKey: subjectOf(item).model }, quota: null })),
} });

const { default: router } = await import("../src/routes/models.route.js");

async function listAll() {
  const bodies = await Promise.all(["/", "/?modelType=multimodal", "/?modelType=decision"].map(async (path) => {
    const text = await (await router.request(path)).text();
    assert.ok(!text.includes(SECRET));
    return JSON.parse(text);
  }));
  return [bodies[0].cohub, bodies[1].models, bodies[2].models].map((models) =>
    models.map((item: { id?: string; model: string; offer: { ruleKey: string } }) => {
      assert.equal(item.offer.ruleKey, item.id ?? item.model);
      return item.id ?? item.model;
    }));
}

test("signed-out callers list only public platform models, and nobody sees connection fields", async () => {
  assert.deepEqual(await listAll(), [["chat"], ["image"], ["luna"]]);
  assert.equal((await router.request("/?spaceId=private")).status, 401);
  assert.deepEqual(userReads, []);

  user = { uuid: "user-1" };
  assert.deepEqual(await listAll(), [["draft", "chat"], ["draft", "image"], ["draft", "luna"]]);
});
