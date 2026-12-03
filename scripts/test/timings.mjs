// Rewrites timings.json from the test times a CI run recorded.
//   pnpm test:timings             latest successful CI run
//   pnpm test:timings <run-id>    a specific CI run
//   pnpm test:timings <directory> files written with COHUB_TEST_TIMINGS_DIR
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = process.argv.slice(2).find((argument) => argument !== "--");
let directory = source;
let downloaded = false;
if (!source || !existsSync(source)) {
  const runId =
    source ??
    execFileSync(
      "gh",
      ["run", "list", "--workflow", "ci.yml", "--status", "success", "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId"],
      { encoding: "utf8" },
    ).trim();
  if (!runId) throw new Error("No successful CI run found; pass a run id.");
  directory = mkdtempSync(join(tmpdir(), "cohub-test-timings-"));
  downloaded = true;
  execFileSync("gh", ["run", "download", runId, "--pattern", "test-timings-*", "--dir", directory], {
    stdio: "inherit",
  });
}

const timings = {};
for (const file of readdirSync(directory, { recursive: true })) {
  if (!file.endsWith(".json")) continue;
  Object.assign(timings, JSON.parse(readFileSync(join(directory, file), "utf8")));
}
if (downloaded) rmSync(directory, { recursive: true, force: true });

const units = Object.keys(timings).sort();
if (units.length === 0) throw new Error(`No test timings found in ${source ?? "the latest CI run"}.`);
const rounded = Object.fromEntries(
  units.map((unit) => [unit, Math.max(0.1, Math.round(timings[unit] * 10) / 10)]),
);
writeFileSync(new URL("./timings.json", import.meta.url), `${JSON.stringify(rounded, null, 2)}\n`);
const total = Object.values(rounded).reduce((sum, seconds) => sum + seconds, 0);
console.log(`Recorded ${units.length} test units, ${total.toFixed(0)}s in total.`);
