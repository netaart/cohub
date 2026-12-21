#!/usr/bin/env tsx
import "dotenv/config";
import { config as loadDotenv } from "dotenv";
loadDotenv({ path: "apps/api/.env", override: false });

import { parseArgs } from "node:util";

async function main() {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
  const { backfillSpaceEnv } = await import("../src/space-env.js");
  const report = await backfillSpaceEnv({ dryRun: values["dry-run"] });
  console.log(JSON.stringify({ dryRun: values["dry-run"], ...report }, null, 2));
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
