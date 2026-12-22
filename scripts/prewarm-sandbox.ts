import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

type Settings = Record<string, string>;
type Pool = { name: string; nodeSelector?: Settings; tolerations?: object[] };
type Target = Required<Pool>;
type Container = {
  envFrom?: { configMapRef?: { name: string }; prefix?: string }[];
  env?: { name: string; value?: string; valueFrom?: object }[];
};
type DaemonSet = {
  metadata: { generation: number };
  status?: { observedGeneration?: number; desiredNumberScheduled?: number; updatedNumberScheduled?: number;
    numberReady?: number; numberUnavailable?: number };
};

function kubectl(namespace: string, args: string[], manifest?: object) {
  return execFileSync(process.env.KUBECTL || "kubectl", ["--request-timeout=30s", "-n", namespace, ...args], {
    input: manifest && JSON.stringify(manifest), encoding: "utf8", timeout: 150_000,
    maxBuffer: 8 * 1024 * 1024, stdio: ["pipe", "pipe", "inherit"],
  }).trim();
}

function get<T>(namespace: string, kind: string, name: string): T {
  return JSON.parse(kubectl(namespace, ["get", kind, name, "-o", "json"]));
}

function summary(line: string) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

function loadSettings(ns: string, deployment: string) {
  const keys = new Set(["SANDBOX_NODE_SELECTOR", "SANDBOX_TOLERATIONS", "SANDBOX_IMAGE_PULL_SECRET"]);
  const api = get<{ spec: { template: { spec: { containers: Container[] } } } }>(ns, "deployment", deployment);
  const containers = api.spec.template.spec.containers;
  if (containers.length !== 1) throw new Error("Expected one API container");
  const settings: Settings = {};
  for (const source of containers[0].envFrom ?? []) {
    if (!source.configMapRef) continue;
    const config = get<{ data: Settings }>(ns, "configmap", source.configMapRef.name);
    for (const [key, value] of Object.entries(config.data ?? {})) {
      const fullKey = (source.prefix ?? "") + key;
      if (keys.has(fullKey)) settings[fullKey] = value;
    }
  }
  for (const entry of containers[0].env ?? []) {
    if (!keys.has(entry.name)) continue;
    if (entry.valueFrom) throw new Error(`${entry.name} must be a literal API environment value`);
    settings[entry.name] = entry.value ?? "";
  }
  return settings;
}

function loadPools(ns: string): Pool[] {
  const config = get<{ data: Settings }>(ns, "configmap", "sandbox-prewarm-targets");
  const pools: Pool[] = JSON.parse(config.data["pools.json"]);
  if (!Array.isArray(pools)) throw new Error("Expected an array in pools.json");
  for (const pool of pools) {
    if (typeof pool?.name !== "string" || !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(pool.name)) {
      throw new Error("Invalid prewarm pool name");
    }
    const selector = pool.nodeSelector;
    if (selector !== undefined && (!selector || typeof selector !== "object" || Array.isArray(selector) ||
      !Object.keys(selector).length || Object.values(selector).some(value => typeof value !== "string"))) {
      throw new Error("Invalid prewarm nodeSelector");
    }
    if (pool.tolerations !== undefined && !Array.isArray(pool.tolerations)) throw new Error("Invalid tolerations");
  }
  return pools;
}

function entries(raw = "") {
  return raw.split(",").map(item => item.trim()).filter(Boolean);
}

function pair(raw: string) {
  const equal = raw.indexOf("=");
  const key = raw.slice(0, equal).trim();
  const value = raw.slice(equal + 1).trim();
  if (equal <= 0 || !key || !value) throw new Error("Expected key=value");
  return [key, value];
}

export function schedulingTargets(settings: Settings, pools: Pool[]): Target[] {
  const selector = Object.fromEntries(entries(settings.SANDBOX_NODE_SELECTOR).map(pair));
  const tolerations = entries(settings.SANDBOX_TOLERATIONS).map(entry => {
    const colon = entry.lastIndexOf(":");
    const effect = colon < 0 ? "NoSchedule" : entry.slice(colon + 1);
    if (!["NoSchedule", "PreferNoSchedule", "NoExecute"].includes(effect)) throw new Error(`Invalid toleration effect: ${effect}`);
    const [key, value] = pair(colon < 0 ? entry : entry.slice(0, colon));
    return { key, operator: "Equal", value, effect };
  });
  const byName = new Map<string, Pool>([["default", { name: "default" }]]);
  for (const pool of pools) byName.set(pool.name, pool);
  const targets: Target[] = [];
  for (const pool of byName.values()) {
    const nodeSelector = pool.nodeSelector ?? selector;
    if (!Object.keys(nodeSelector).length) throw new Error(`No selector for pool ${pool.name}; refusing cluster-wide prewarm`);
    const rules = pool.tolerations ?? tolerations;
    if (!targets.some(t => isDeepStrictEqual(t.nodeSelector, nodeSelector) && isDeepStrictEqual(t.tolerations, rules))) {
      targets.push({ name: pool.name, nodeSelector, tolerations: rules });
    }
  }
  return targets;
}

function manifest(name: string, namespace: string, settings: Settings, images: string[], target: Target) {
  const labels = { "app.kubernetes.io/name": "sandbox-image-prewarm", "cohub.run/prewarm": name };
  const secret = (settings.SANDBOX_IMAGE_PULL_SECRET ?? "gitea-registry").trim();
  const containers = [...new Set(images)].map((image, index) => ({
    name: `image-${index}`, image, imagePullPolicy: "IfNotPresent", command: ["/bin/sleep", "infinity"],
    resources: { requests: { cpu: "1m", memory: "8Mi" }, limits: { memory: "32Mi" } },
    securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } },
  }));
  const pod = {
    nodeSelector: target.nodeSelector, tolerations: target.tolerations, automountServiceAccountToken: false,
    enableServiceLinks: false, terminationGracePeriodSeconds: 1,
    securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: "RuntimeDefault" } },
    containers, imagePullSecrets: secret ? [{ name: secret }] : undefined,
  };
  return { apiVersion: "apps/v1", kind: "DaemonSet", metadata: { name, namespace, labels },
    spec: { selector: { matchLabels: labels }, template: { metadata: { labels }, spec: pod } } };
}

export function readiness(resource: DaemonSet, pool: string) {
  const status = resource.status ?? {};
  if ((status.observedGeneration ?? 0) < (resource.metadata.generation ?? 1)) return;
  const desired = status.desiredNumberScheduled ?? 0;
  if (!desired) return pool === "default" ? undefined : "Skipped (empty)";
  if (status.updatedNumberScheduled === desired && status.numberReady === desired && !status.numberUnavailable) return "Ready";
}

async function main() {
  const { values } = parseArgs({ options: {
    env: { type: "string" }, image: { type: "string", multiple: true },
    timeout: { type: "string", default: "600" }, "dry-run": { type: "boolean" },
  } });
  const timeout = Number(values.timeout);
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new Error("Expected positive timeout in seconds");
  if (values.env !== "dev" && values.env !== "prod") throw new Error("Use --env dev or --env prod");
  const images = values.image;
  if (!images?.length) throw new Error("At least one --image is required");
  const suffix = values.env === "dev" ? "-dev" : "";
  const ns = `cohub${suffix}`;
  const sessions = `cohub-sessions${suffix}`;
  const settings = loadSettings(ns, `cohub-api${suffix}`);
  let pools: Pool[] = [];
  try {
    pools = loadPools(ns);
  } catch {
    console.warn("::warning::Cannot read sandbox-prewarm-targets; warming API defaults only");
    summary("**Degraded: only API defaults were selected.**");
  }
  const prefix = `sandbox-prewarm-${randomUUID().slice(0, 12)}`;
  const jobs = schedulingTargets(settings, pools).map((target, index) => ({
    pool: target.name, spec: manifest(index ? `${prefix}-p${index}` : prefix, sessions, settings, images, target),
  }));
  if (values["dry-run"]) return console.log(JSON.stringify(jobs.map(job => job.spec), null, 2));

  const created: string[] = [];
  const pending = new Map<string, string>();
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  process.once("SIGINT", () => controller.abort());
  const started = Date.now();
  summary("| Pool | Ready nodes | Elapsed | Status |\n|---|---:|---:|---|");
  try {
    for (const { pool, spec } of jobs) {
      console.log(kubectl(sessions, ["create", "-f", "-"], spec));
      created.push(spec.metadata.name);
      pending.set(spec.metadata.name, pool);
    }
    const deadline = Date.now() + timeout * 1000;
    while (pending.size && Date.now() < deadline) {
      for (const [name, pool] of pending) {
        const ds = get<DaemonSet>(sessions, "daemonset", name);
        const count = `${ds.status?.numberReady ?? 0}/${ds.status?.desiredNumberScheduled ?? 0}`;
        console.log(`${name} (${pool}): ${count} nodes ready`);
        const result = readiness(ds, pool);
        if (!result) continue;
        summary(`| ${pool} | ${count} | ${Math.round((Date.now() - started) / 1000)}s | ${result} |`);
        pending.delete(name);
      }
      if (pending.size) await sleep(5000, undefined, { signal: controller.signal });
    }
    if (pending.size) throw new Error(`Prewarming timed out: ${[...pending.values()].join(", ")}`);
  } finally {
    for (const pool of pending.values()) summary(`| ${pool} | - | - | Incomplete |`);
    for (const name of created) {
      try {
        console.log(kubectl(sessions, ["delete", "daemonset", name, "--ignore-not-found", "--cascade=foreground", "--wait=true", "--timeout=120s"]));
      } catch {
        console.error(`Unable to clean up ${sessions}/${name}`);
        process.exitCode = 1;
      }
    }
  }
}

if (import.meta.main) await main();
