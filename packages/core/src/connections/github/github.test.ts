import assert from "node:assert/strict";
import test from "node:test";
import type { ConnectorContext } from "../connector.js";
import { ConnectorDownload } from "../connector.js";
import { githubConnector } from "./index.js";

const hash = "a".repeat(40);
const repo = "team/project";
const context = (fetch: typeof globalThis.fetch): ConnectorContext => ({
  accessToken: "example", settings: { owner: "Team", ownerId: "42", installationId: "5" }, fetch, signal: AbortSignal.timeout(3000),
});
function run(name: string, ctx: ConnectorContext, input: unknown) {
  const action = githubConnector.actions[name];
  assert.ok(action);
  return action.run(ctx, action.input.parse(input), null);
}

test("the same scope order applies to repository reads, writes and listings", async () => {
  const entry = { id: 3, full_name: repo, owner: { id: 42 } };
  const ctx = context(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/user/installations/5/repositories") return Response.json({ total_count: 1, repositories: [entry] });
    if (path === `/repos/${repo}`) return Response.json(entry);
    assert.equal(path, `/repos/${repo}/pulls/8/merge`);
    assert.equal(init?.method, "PUT");
    assert.deepEqual(JSON.parse(String(init?.body)), { sha: hash, merge_method: "squash" });
    return Response.json({ merged: true });
  });
  const excluded = { ...ctx, channelScope: ["team"], excludedRepositories: [repo] };
  const input = { repo, number: 8, sha: hash, method: "squash" };
  await assert.rejects(run("merge_pull_request", excluded, input), { status: 403 });
  await assert.rejects(run("get_repository", excluded, input), { status: 403 });
  assert.deepEqual(await run("list_repositories", excluded, {}), { repositories: [], nextPage: null });
  assert.throws(() => run("merge_pull_request", ctx, { repo, number: 8 }));
  assert.deepEqual(await run("merge_pull_request", { ...ctx, channelScope: [repo], excludedRepositories: ["team"] }, input), { merged: true });
});

test("job logs follow a signed download without sending the GitHub authorization header to storage", async () => {
  const ctx = context(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === `/repos/${repo}`) return Response.json({ full_name: repo, owner: { id: 42 } });
    if (path.endsWith("/jobs/17/logs")) return Response.redirect("https://storage.blob.core.windows.net/log");
    assert.equal(path, "/log");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    return new Response("log output");
  });
  const log = await run("get_job_logs", ctx, { repo, jobId: 17 });
  assert.ok(log instanceof ConnectorDownload);
  assert.equal(log.name, "job-17.txt");
});

test("Actions workflows emit CI once while external check suites still reach hooks", () => {
  const event = (type: string, slug: string) => githubConnector.webhook?.receive({
    now: Date.now(), headers: new Headers({ "x-github-event": type, "x-github-delivery": "delivery" }),
    body: new TextEncoder().encode(JSON.stringify({
      action: "completed", installation: { id: 7 }, sender: { id: 5 }, repository: { id: 3, full_name: repo, owner: { login: "team" } },
      [type]: { id: 123, app: { slug }, conclusion: "success" },
    })),
  })?.payload;
  assert.equal(event("check_suite", "github-actions"), null);
  assert.ok(event("workflow_run", "github-actions"));
  assert.ok(event("check_suite", "external-ci"));
});
