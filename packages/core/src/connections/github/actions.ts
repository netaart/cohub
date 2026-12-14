import * as z from "zod";
import { defineAction, type ConnectorContext } from "../connector.js";
import { download, github, repositories, repository } from "./api.js";

const repo = z.string().trim().regex(/^[\w.-]+\/[\w.-]+$/).refine((name) => !name.split("/").some((part) => part === "." || part === "..")).describe("owner/repository");
const id = z.number().int().positive();
const number = { number: id };
const page = { page: id.default(1), limit: id.max(100).default(30) };
const pagination = (input: { page: number; limit: number }) => `page=${input.page}&per_page=${input.limit}`;
const title = z.string().trim().min(1).max(256);
const text = z.string().min(1).max(65536);
const branch = z.string().trim().min(1).max(255);
const sha = z.string().regex(/^[0-9a-f]{40}$/i);
const labels = z.array(z.string().min(1)).max(100).optional();
const assignees = z.array(z.string().min(1)).max(10).optional();
const state = z.enum(["open", "closed"]).optional();
const issue = { title, body: text.optional(), labels, assignees };
const pr = { title, body: text.optional(), base: branch };
const run = { runId: id };
const reviewComment = z.object({ path: branch, body: text, line: id, side: z.enum(["LEFT", "RIGHT"]).default("RIGHT") });

type Call = {
  get<T = unknown>(path: string): Promise<T>;
  post(path: string, body?: unknown, method?: "PATCH" | "PUT"): Promise<unknown>;
  file(path: string, name: string): ReturnType<typeof download>;
  context: ConnectorContext;
};

function action<S extends z.ZodRawShape>(description: string, effect: "read" | "write", shape: S,
  execute: (api: Call, input: z.output<z.ZodObject<S & { repo: typeof repo }>>) => Promise<unknown>, file?: "download") {
  return defineAction({
    description, effect, scopes: [], file,
    input: z.object({ ...shape, repo }),
    async run(context, input) {
      const name = (input as { repo: string }).repo;
      await repository(context, name);
      const root = `/repos/${name}`;
      return execute({
        context,
        get: (path) => github(context, root + path),
        post: (path, body, method) => github(context, root + path, method ?? "POST", body),
        file: (path, filename) => download(context, root + path, filename),
      }, input);
    },
  });
}

const checks = async (api: Call, ref: string) => {
  const root = `/commits/${encodeURIComponent(ref)}`;
  const [checks, status] = await Promise.all([
    api.get<{ check_runs: Array<{ id: number; name: string; status: string; conclusion: string | null; html_url: string }> }>(`${root}/check-runs?per_page=100`),
    api.get<{ state: string; statuses: Array<{ context: string; state: string; target_url: string }> }>(`${root}/status`),
  ]);
  return {
    checks: checks.check_runs.map(({ id, name, status, conclusion, html_url }) => ({ id, name, status, conclusion, url: html_url })),
    statuses: status.statuses.map(({ context, state, target_url }) => ({ context, state, url: target_url })),
  };
};

export const githubActions = {
  list_repositories: defineAction({
    description: "List repositories available to this installation and user. Continue with nextPage, including after a filtered empty page.",
    effect: "read", scopes: [], input: z.object(page),
    async run(context, input) {
      const result = await repositories(context, input.page, input.limit);
      return { ...result, repositories: result.repositories.map(({ full_name, default_branch, private: restricted, html_url }) => ({ repo: full_name, defaultBranch: default_branch, private: restricted, url: html_url })) };
    },
  }),
  get_repository: defineAction({
    description: "Read repository metadata, default branch and visibility.", effect: "read", scopes: [], input: z.object({ repo }),
    run: (context, input) => repository(context, input.repo),
  }),
  search_issues: action("Search issues and PRs in one repository with GitHub search syntax.", "read", { query: title, ...page }, async ({ context }, input) => {
    const q = encodeURIComponent(`repo:${input.repo} ${input.query}`);
    const result = await github<{ items: Array<{ repository_url: string }> }>(context, `/search/issues?q=${q}&${pagination(input)}`);
    return { items: result.items.filter((item) => item.repository_url.toLowerCase() === `https://api.github.com/repos/${input.repo.toLowerCase()}`) };
  }),
  get_issue: action("Read an issue or PR and one page of conversation comments.", "read", { ...number, ...page }, async (api, input) => {
    const path = `/issues/${input.number}`;
    const [issue, comments] = await Promise.all([api.get(path), api.get(`${path}/comments?${pagination(input)}`)]);
    return { issue, comments };
  }),
  create_issue: action("Open an issue, optionally assigning people and labels.", "write", issue,
    (api, { repo: _, ...body }) => api.post("/issues", body)),
  update_issue: action("Edit or close an issue. Supplied labels and assignees replace existing lists.", "write", { ...number, ...issue, title: title.optional(), state },
    (api, { repo: _, number, ...body }) => api.post(`/issues/${number}`, body, "PATCH")),
  create_comment: action("Comment on an issue or PR.", "write", { ...number, body: text },
    (api, { number, body }) => api.post(`/issues/${number}/comments`, { body })),
  get_pull_request: action("Read a PR with mergeability, reviews and check summaries.", "read", number, async (api, input) => {
    const path = `/pulls/${input.number}`;
    const [pull, reviews] = await Promise.all([api.get<{ head: { sha: string } }>(path), api.get(`${path}/reviews?per_page=100`)]);
    return { pull, reviews, ...await checks(api, pull.head.sha) };
  }),
  list_pull_request_files: action("List changed files with patches where available.", "read", { ...number, ...page },
    (api, input) => api.get(`/pulls/${input.number}/files?${pagination(input)}`)),
  create_pull_request: action("Open a PR from an existing head branch into base.", "write", { ...pr, head: branch, draft: z.boolean().optional() },
    (api, { repo: _, ...body }) => api.post("/pulls", body)),
  update_pull_request: action("Edit a PR title, body, base or state.", "write", { ...number, title: title.optional(), body: text.optional(), base: branch.optional(), state },
    (api, { repo: _, number, ...body }) => api.post(`/pulls/${number}`, body, "PATCH")),
  request_reviewers: action("Request reviews by GitHub login.", "write", { ...number, reviewers: z.array(branch).min(1) },
    (api, { number, reviewers }) => api.post(`/pulls/${number}/requested_reviewers`, { reviewers })),
  merge_pull_request: action("Merge a PR only if its head still matches the reviewed SHA.", "write", { ...number, sha, method: z.enum(["merge", "squash", "rebase"]).default("merge") },
    (api, { number, sha, method }) => api.post(`/pulls/${number}/merge`, { sha, merge_method: method }, "PUT")),
  create_review: action("Submit a PR review with optional inline comments at the reviewed commit.", "write", {
    ...number, event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]), sha, body: text.optional(), comments: z.array(reviewComment).max(100).optional(),
  }, (api, { number, sha, event, body, comments }) => api.post(`/pulls/${number}/reviews`, { commit_id: sha, event, body, comments })),
  list_review_comments: action("List inline review comments for a PR.", "read", { ...number, ...page },
    (api, input) => api.get(`/pulls/${input.number}/comments?${pagination(input)}`)),
  reply_review_comment: action("Reply to an inline review thread by its first comment id.", "write", { ...number, commentId: id, body: text },
    (api, { number, commentId, body }) => api.post(`/pulls/${number}/comments/${commentId}/replies`, { body })),
  list_checks: action("List checks and commit statuses for a ref or PR head SHA.", "read", { ref: branch.refine((ref) => !/^\.{1,2}$/.test(ref)) },
    (api, { ref }) => checks(api, ref)),
  list_workflow_runs: action("List workflow runs, optionally filtered by branch or commit.", "read", { ...page, branch: branch.optional(), sha: sha.optional() },
    (api, input) => api.get(`/actions/runs?${pagination(input)}${input.branch ? `&branch=${encodeURIComponent(input.branch)}` : ""}${input.sha ? `&head_sha=${input.sha}` : ""}`)),
  list_workflow_jobs: action("List jobs and step results to find the failed job id.", "read", { ...run, ...page },
    (api, input) => api.get(`/actions/runs/${input.runId}/jobs?${pagination(input)}`)),
  get_job_logs: action("Download a workflow job's plain text logs.", "read", { jobId: id },
    (api, { jobId }) => api.file(`/actions/jobs/${jobId}/logs`, `job-${jobId}.txt`), "download"),
  rerun_failed_jobs: action("Rerun failed jobs and their dependents.", "write", run,
    (api, { runId }) => api.post(`/actions/runs/${runId}/rerun-failed-jobs`)),
  dispatch_workflow: action("Run a workflow that supports workflow_dispatch on a branch or tag.", "write", {
    workflow: z.string().regex(/^(?:\d+|[\w.-]+\.ya?ml)$/), ref: branch, inputs: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).optional(),
  }, (api, { workflow, ref, inputs }) => api.post(`/actions/workflows/${workflow}/dispatches`, { ref, inputs })),
  list_artifacts: action("List artifacts of a workflow run to find the artifact id.", "read", { ...run, ...page },
    (api, input) => api.get(`/actions/runs/${input.runId}/artifacts?${pagination(input)}`)),
  download_artifact: action("Download a workflow artifact as a ZIP file.", "read", { artifactId: id },
    (api, { artifactId }) => api.file(`/actions/artifacts/${artifactId}/zip`, `artifact-${artifactId}.zip`), "download"),
  list_releases: action("List releases, newest first.", "read", page, (api, input) => api.get(`/releases?${pagination(input)}`)),
  create_release: action("Create a draft release by default. Set draft=false to publish it.", "write", {
    tag: branch, name: title.optional(), body: text.optional(), draft: z.boolean().default(true), generateReleaseNotes: z.boolean().default(false),
  }, (api, { tag, name, body, draft, generateReleaseNotes }) => api.post("/releases", { tag_name: tag, name, body, draft, generate_release_notes: generateReleaseNotes })),
};
