import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { globSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseShard, planShards, readTimings } from "./shards.mjs";

const input = process.argv.slice(2);
const files = [];
const nodeOptions = [];
const imports = [new URL("./no-network.mjs", import.meta.url).href];
let nativeTypes = false;
let reporter = "dot";
let hasReporter = false;

for (let index = 0; index < input.length; index += 1) {
  const argument = input[index];
  if (argument === "--") {
    continue;
  }
  if (argument === "--native-types") {
    nativeTypes = true;
  } else if (argument === "--import") {
    const module = input[index + 1];
    if (!module) throw new Error("--import requires a module");
    imports.push(module);
    index += 1;
  } else if (argument === "--test-reporter") {
    const value = input[index + 1];
    if (!value) throw new Error("--test-reporter requires a value");
    reporter = value;
    hasReporter = true;
    nodeOptions.push(`--test-reporter=${value}`);
    index += 1;
  } else if (argument.startsWith("--test-reporter=")) {
    reporter = argument.slice("--test-reporter=".length);
    hasReporter = true;
    nodeOptions.push(argument);
  } else if (argument.startsWith("--")) {
    nodeOptions.push(argument);
  } else {
    files.push(argument);
  }
}

if (!hasReporter) nodeOptions.push("--test-reporter=dot");
if (reporter === "dot") {
  nodeOptions.push(
    `--test-reporter=${new URL("./summary-reporter.mjs", import.meta.url).href}`,
    "--test-reporter-destination=stdout",
    "--test-reporter-destination=stderr",
  );
}

const nodeArguments = [];
if (nativeTypes) {
  nodeArguments.push("--experimental-strip-types");
} else {
  nodeArguments.push("--import", import.meta.resolve("tsx"));
}
// A --test-isolation=none group shares one process and one module graph, so it
// is timed and sharded as a whole; otherwise every file is its own unit.
const root = fileURLToPath(new URL("../../", import.meta.url));
const isolated = !nodeOptions.includes("--test-isolation=none");
const groupUnit = `${relative(root, process.cwd())}#${files.join(" ")}`;
const fileUnit = (file) => relative(root, resolve(file));

let testFiles = files;
if (process.env.COHUB_TEST_SHARD) {
  const { index, total } = parseShard(process.env.COHUB_TEST_SHARD);
  const shardOf = planShards(readTimings(), total);
  if (isolated) {
    const expanded = new Set(files.flatMap((pattern) => globSync(pattern)));
    testFiles = [...expanded]
      .sort()
      .filter((file) => shardOf(fileUnit(file)) === index);
  } else if (shardOf(groupUnit) !== index) {
    testFiles = [];
  }
  if (testFiles.length === 0) process.exit(0);
}

for (const module of imports) nodeArguments.push("--import", module);
// A stuck test fails by name instead of running until CI cancels the job, which prints nothing.
nodeArguments.push("--test", "--test-timeout=300000", "--test-force-exit", ...nodeOptions, ...testFiles);

const startedAt = performance.now();
const child = spawn(process.execPath, nodeArguments, {
  cwd: process.cwd(),
  env: process.env,
  stdio: ["inherit", "pipe", "pipe"],
});
const stdout = [];
const stderr = [];
child.stdout.on("data", (chunk) => stdout.push(chunk));
child.stderr.on("data", (chunk) => stderr.push(chunk));

// `close` (not `exit`) is what guarantees the piped stdio has been fully
// drained, so a large run cannot lose its trailing summary line.
const exitCode = await new Promise((resolve) => {
  child.once("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  child.once("error", (error) => {
    stderr.push(Buffer.from(`${error.stack ?? error.message}\n`));
    resolve(1);
  });
});

const output = Buffer.concat(stdout).toString("utf8");
const errors = Buffer.concat(stderr).toString("utf8");
const summaryMatches = [
  ...errors.matchAll(/^COHUB_TEST_SUMMARY (.+)$/gm),
];
const summaryJson = summaryMatches.at(-1)?.[1];
const counts = summaryJson ? JSON.parse(summaryJson) : null;
const fileSeconds = [...errors.matchAll(/^COHUB_TEST_FILE (.+)$/gm)].map(
  (match) => JSON.parse(match[1]),
);
const visibleErrors = errors.replace(/^COHUB_TEST_(SUMMARY|FILE) .+\n?/gm, "");
const packageName = process.env.npm_package_name ?? basename(process.cwd());
const duration = ((performance.now() - startedAt) / 1000).toFixed(1);
let finalExitCode = exitCode;

if (exitCode !== 0) {
  process.stderr.write(`${packageName} failed ${duration}s\n`);
  process.stderr.write(output);
  process.stderr.write(visibleErrors);
} else if (reporter !== "dot") {
  process.stdout.write(output);
  process.stderr.write(visibleErrors);
} else {
  const unexpectedOutput = output
    .split("\n")
    .filter((line) => line && !/^\.+$/.test(line))
    .join("\n");
  if (unexpectedOutput) process.stdout.write(`${unexpectedOutput}\n`);
  if (visibleErrors) process.stderr.write(visibleErrors);
  if (!counts || !Number.isInteger(counts.tests)) {
    process.stderr.write(`${packageName} failed: test summary was not reported\n`);
    finalExitCode = 1;
  } else {
    process.stdout.write(
      `${packageName} ok ${counts.tests} tests ${duration}s\n`,
    );
  }
}

const timingsDirectory = process.env.COHUB_TEST_TIMINGS_DIR;
if (timingsDirectory && finalExitCode === 0) {
  const timings = isolated
    ? Object.fromEntries(
        fileSeconds.map(({ file, seconds }) => [fileUnit(file), seconds]),
      )
    : { [groupUnit]: Number(duration) };
  mkdirSync(timingsDirectory, { recursive: true });
  writeFileSync(
    join(timingsDirectory, `${randomUUID()}.json`),
    JSON.stringify(timings),
  );
}

process.exitCode = finalExitCode;
