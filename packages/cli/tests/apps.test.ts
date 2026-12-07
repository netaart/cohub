import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, type AppViewStatsResponse, type CohubHttpClient } from "@neta-art/cohub";
import { Command } from "commander";
import { parseAppRef } from "../src/app-ref.js";
import { checkAppTarget } from "../src/app-target.js";
import { registerApps, getAppStatsByRef } from "../src/commands/apps.js";

const stats: AppViewStatsResponse = {
  summary: { totalViews: 42, views24h: 8, views7d: 21, views30d: 42 },
  daily: [],
  sources: [
    { source: "web", views: 30 },
    { source: "cli", views: 8 },
    { source: "api", views: 4 },
  ],
};
const id = "123e4567-e89b-42d3-a456-426614174000";

test("parseAppRef accepts ids, management URLs and public references with launch state", () => {
  assert.deepEqual(parseAppRef(id), { id });
  assert.deepEqual(parseAppRef(`https://cohub.run/spaces/${id}/works/${id}`), { id });
  const expected = { username: "alice", spaceSlug: "studio", appSlug: "launch" };
  for (const ref of ["alice/studio/launch", "cohub://apps/alice/studio/launch", "cohub://works/alice/studio/launch", "app://alice/studio/launch", "work://alice/studio/launch"]) {
    assert.deepEqual(parseAppRef(ref), expected, ref);
  }
  assert.deepEqual(parseAppRef("https://cohub.run/alice/studio/w/launch?view=one"), { ...expected, search: "?view=one" });
  assert.deepEqual(parseAppRef("cohub://works/alice/studio/launch?tab=a#today"), { ...expected, search: "?tab=a", hash: "#today" });
});

test("parseAppRef rejects ambiguous or invalid references", () => {
  for (const ref of ["launch", "alice/studio/bad.slug", "cohub://works/-alice/studio/launch", "cohub://works/alice--dev/studio/launch", "https://cohub.run/alice/studio/w/launch/extra"]) {
    assert.throws(() => parseAppRef(ref), /App must be/, ref);
  }
});

test("incremental authorization is opt-in", () => {
  const program = new Command("cohub");
  registerApps(program);
  const authorize = program.commands.find((command) => command.name() === "apps")?.commands.find((command) => command.name() === "authorize");
  assert.ok(authorize);
  assert.equal(authorize.opts().extend, undefined);
  authorize.parseOptions(["--scope", "file.view", "--extend"]);
  assert.equal(authorize.opts().extend, true);
});

test("getAppStatsByRef resolves public references and requests stats directly for ids", async () => {
  const calls: string[] = [];
  const client = {
    apps: {
      get: async () => {
        throw new Error("work details should not be requested");
      },
      getBySlug: async (username: string, spaceSlug: string, appSlug: string) => {
        calls.push(`resolve:${username}/${spaceSlug}/${appSlug}`);
        return { app: { id: "app-1" } };
      },
      getStats: async (appId: string) => {
        calls.push(`stats:${appId}`);
        return stats;
      },
    },
  } as unknown as CohubHttpClient;

  assert.equal(await getAppStatsByRef(client, "alice/studio/launch"), stats);
  assert.equal(await getAppStatsByRef(client, id), stats);
  assert.deepEqual(calls, ["resolve:alice/studio/launch", "stats:app-1", `stats:${id}`]);
});

function clientWithFiles(list: () => Promise<unknown>): CohubHttpClient {
  return { space: () => ({ files: { list } }) } as unknown as CohubHttpClient;
}

function clientWithTree(entries: Array<{ path: string; type: "file" | "dir" | "symlink" }>): CohubHttpClient {
  return clientWithFiles(async () => ({ path: "", entries }));
}

test("checkAppTarget accepts existing, normalized and workspace-root targets", async () => {
  const client = clientWithTree([
    { path: "index.html", type: "file" },
    { path: "dist", type: "dir" },
  ]);
  for (const target of [
    { targetType: "file", targetRef: "index.html" },
    { targetType: "directory", targetRef: "dist" },
    { targetType: "directory", targetRef: "./dist/" },
    { targetType: "directory", targetRef: "" },
  ] as const) {
    assert.equal(await checkAppTarget(client, "space-1", target), null, target.targetRef);
  }
});

test("checkAppTarget reports missing targets and node type mismatches", async () => {
  assert.deepEqual(await checkAppTarget(clientWithTree([]), "space-1", { targetType: "directory", targetRef: "dist" }), {
    status: 404,
    code: "path_not_found",
    message: '"dist" does not exist in the Space workspace',
  });
  assert.deepEqual(
    await checkAppTarget(clientWithTree([{ path: "dist", type: "file" }]), "space-1", { targetType: "directory", targetRef: "dist" }),
    { status: 400, code: "not_a_directory", message: '"dist" is a file, but the publish target must be a directory' },
  );
  assert.deepEqual(
    await checkAppTarget(clientWithTree([{ path: "page.html", type: "dir" }]), "space-1", { targetType: "file", targetRef: "page.html" }),
    { status: 400, code: "not_a_file", message: '"page.html" is a directory, but the publish target must be a file' },
  );
  const missingParent = clientWithFiles(async () => {
    throw new HttpError("path_not_found", 404, { code: "path_not_found" });
  });
  assert.equal((await checkAppTarget(missingParent, "space-1", { targetType: "directory", targetRef: "apps/world-stage/dist" }))?.code, "path_not_found");
});

test("checkAppTarget stays silent on preflight failures other than a missing parent", async () => {
  const client = clientWithFiles(async () => {
    throw new Error("network down");
  });
  assert.equal(await checkAppTarget(client, "space-1", { targetType: "directory", targetRef: "dist" }), null);
});
