import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const repository = "https://git.talesofai.com/talesofai/cohub-deploy";
const api = "https://git.talesofai.com/api/v1/repos/talesofai/cohub-deploy/actions";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} for cohub-deploy`);
  return value;
}

function releaseInputs() {
  const env = process.env;
  const inputs = {
    service: required("SERVICE"), target: required("TARGET"), mode: required("RELEASE_MODE"),
    build: required("GITHUB_RUN_NUMBER"), commit: env.SOURCE_COMMIT || required("GITHUB_SHA"),
    digest: env.IMAGE_DIGEST ?? "", tag: env.SANDBOX_TAG ?? "",
    pr: env.PREVIEW_PR ?? "", apps: env.PREVIEW_APPS ?? "",
  };
  if (inputs.service === "preview") {
    if (inputs.target !== "dev") throw new Error("Preview is Dev only");
    if (inputs.mode !== "preflight" && !/^[1-9]\d{0,8}$/.test(inputs.pr)) throw new Error("Invalid preview PR");
  } else if (!/^refs\/(heads\/main|tags\/v\d+\.\d+\.\d+)$/.test(required("GITHUB_REF"))) {
    throw new Error("Deploy from main or a stable release tag");
  }
  if (inputs.mode !== "preflight" && ["gateway", "worker", "api", "agent"].includes(inputs.service)) {
    if (!/^sha256:[a-f0-9]{64}$/.test(inputs.digest)) throw new Error("Buildx did not provide a valid digest");
  }
  return inputs;
}

async function request(path: string, body?: object) {
  const response = await fetch(api + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `token ${required("DEPLOY_TOKEN")}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!body && [429, 500, 502, 503, 504].includes(response.status)) return null;
  if (!response.ok) {
    const hint = [401, 403, 404].includes(response.status)
      ? ": check DEPLOY_TOKEN (write:repository, private cohub-deploy access and Actions write permission)"
      : "";
    throw new Error(`Gitea HTTP ${response.status}${hint}`);
  }
  return response.json();
}

async function main() {
  const inputs = releaseInputs();
  const details = await request("/workflows/deploy.yml/dispatches?return_run_details=true", { ref: "main", inputs });
  const run = details?.workflow_run_id;
  if (!Number.isSafeInteger(run) || run < 1) throw new Error("Gitea did not return a run ID");
  const url = `${repository}/actions/runs/${run}`;
  console.log(`Gitea: ${url}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `[${inputs.service} ${inputs.target} ${inputs.mode} · run ${run}](${url})\n`);
  }
  const deadline = Date.now() + 32 * 60_000;
  while (Date.now() < deadline) {
    const state = await request(`/runs/${run}`).catch((error) => {
      if (error instanceof TypeError || error.name === "TimeoutError") return null;
      throw error;
    });
    if (state && state.id !== run) throw new Error("Unexpected Gitea run ID");
    if (state?.status === "completed") {
      if (state.conclusion !== "success") throw new Error(`Gitea run ${run}: ${state.conclusion}`);
      console.log(`Gitea run ${run} succeeded`);
      return;
    }
    await sleep(5000);
  }
  throw new Error(`Gitea run ${run} did not finish in 32 minutes; check it before retrying`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
