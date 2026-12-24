#!/usr/bin/env tsx
import "dotenv/config";
import { config as loadDotenv } from "dotenv";
loadDotenv({ path: "apps/api/.env", override: false });

import { parseArgs } from "node:util";
import { eq, or, sql } from "drizzle-orm";
import { configureBillingRuntime } from "@cohub/billing";
import { userProfiles } from "@cohub/db";

const usage = "Usage: pnpm tsx scripts/deactivate-account.ts --user <user-uuid|username> --reason <text> --operator <name> [--dry-run]";

async function main() {
  const { values } = parseArgs({
    options: {
      user: { type: "string" },
      reason: { type: "string" },
      operator: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  if (!values.user || !values.reason || !values.operator) {
    console.error(usage);
    return 2;
  }

  const { config } = await import("../src/config.js");
  configureBillingRuntime({ config });
  const { db } = await import("../src/db/index.js");
  const { deactivateAccount } = await import("../src/account-deactivation.js");

  const matches = await db.select({ userUuid: userProfiles.userUuid, username: userProfiles.username, displayName: userProfiles.displayName })
    .from(userProfiles)
    .where(or(
      eq(userProfiles.userUuid, values.user),
      eq(userProfiles.username, values.user),
      sql`${userProfiles.deactivation}->'profile'->>'username' = ${values.user}`,
    ));
  const [target] = matches;
  if (!target || matches.length > 1) {
    console.error(target ? `"${values.user}" matches ${matches.length} profiles; pass the user uuid` : `No Cohub profile matches "${values.user}"`);
    return 1;
  }
  console.log(`[deactivate-account] ${target.userUuid} (${target.username ?? "no username"}, ${target.displayName})`);

  const result = await deactivateAccount({
    userUuid: target.userUuid,
    reason: values.reason,
    operator: values.operator,
    dryRun: values["dry-run"],
  });
  const { changes } = result;
  console.log(JSON.stringify({
    dryRun: result.dryRun,
    resumed: result.resumed,
    privatized: changes.accessPolicies.length,
    appsHidden: changes.apps.length,
    cronJobsDisabled: changes.cronJobs.length,
    connectionsStopped: changes.connections.length,
    byokProvidersStopped: changes.byokProviders.length,
    pushTargetsDisabled: changes.pushTargets.length,
    invitationsRevoked: changes.spaceInvitations.length,
    sandboxesReturnedToIdle: changes.neverSandboxSpaceIds?.length ?? 0,
    spaceEnvErased: changes.spaceEnv?.length ?? 0,
    subscriptions: result.subscriptions,
    cancelledTurns: result.cancelledTurns,
    abortedTurns: result.abortedTurns,
    logto: result.logto,
  }, null, 2));
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
