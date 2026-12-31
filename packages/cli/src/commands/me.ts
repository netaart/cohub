import { type BillingBalanceActivity, type BillingBalanceActivityFilter, isSessionInitiator, isSessionSourceKey, SESSION_INITIATORS, SESSION_SOURCE_KEYS } from "@neta-art/cohub";
import type { Command } from "commander";
import { registerContributions } from "./contributions.js";
import { createClient } from "../client.js";
import { activityDetail, ATTRIBUTION_COLUMN, printAttributionRankings } from "../model-usage.js";
import { formatLocalDateTime, handleHttp, json as outJson, jsonRequested, table } from "../output.js";
import { SESSION_INITIATOR_COLUMN, SESSION_STATUS_COLUMN, sessionArchiveFilter } from "../session-status.js";

function parseInteger(value: string, name: string, min: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min) {
    process.stderr.write(`\n  ✗ Invalid ${name}\n    ${name} must be an integer ≥ ${min}\n\n`);
    process.exit(1);
  }
  return parsed;
}

function parseKinds<K extends string>(value: string | undefined, name: string, known: readonly K[], isKind: (kind: string) => kind is K): K[] | null {
  if (!value) return null;
  const kinds = value.split(",").map((kind) => kind.trim().toLowerCase()).filter(Boolean);
  const unknown = kinds.filter((kind) => !isKind(kind));
  if (unknown.length > 0) {
    process.stderr.write(`\n  ✗ Unknown ${name}: ${unknown.join(", ")}\n    Use one of: ${known.join(", ")}\n\n`);
    process.exit(1);
  }
  return kinds as K[];
}

const usd = (value: number) => `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;

export function registerMe(program: Command): void {
  const meCmd = program.command("me").description("Account-level data across your spaces");
  registerContributions(meCmd);

  meCmd
    .command("sessions")
    .alias("list-sessions")
    .description("List sessions you created across all spaces (archived sessions are hidden by default)")
    .option("--limit <n>", "Maximum number of sessions (default 20)")
    .option("--cursor <cursor>", "Pagination cursor from a previous result")
    .option("--initiator <kinds>", `Only sessions of these initiators, comma-separated (a session a human joined is human): ${SESSION_INITIATORS.join(", ")}`)
    .option("--source <kinds>", "Only sessions from these sources, comma-separated, e.g. web,desktop,cli")
    .option("--archived", "List only archived sessions")
    .option("--all", "Include archived sessions")
    .option("--pinned", "List only your pinned sessions, in pin order")
    .option("--json", "Output as JSON")
    .action(async (opts: { limit?: string; cursor?: string; initiator?: string; source?: string; archived?: boolean; all?: boolean; pinned?: boolean; json?: boolean }) => {
      if (opts.pinned && (opts.limit || opts.cursor || opts.initiator || opts.source || opts.archived || opts.all)) {
        process.stderr.write("\n  ✗ --pinned cannot be combined with other filters or pagination\n\n");
        process.exit(1);
      }
      const client = createClient();
      try {
        const result = opts.pinned ? await client.user.pins.listSessions() : await client.user.listSessions({
          limit: opts.limit ? parseInteger(opts.limit, "limit", 1) : undefined,
          cursor: opts.cursor ?? null,
          initiator: parseKinds(opts.initiator, "initiator", SESSION_INITIATORS, isSessionInitiator),
          source: parseKinds(opts.source, "source", SESSION_SOURCE_KEYS, isSessionSourceKey),
          archived: sessionArchiveFilter(opts),
        });
        if (jsonRequested(opts)) return outJson(result);
        if (result.sessions.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.sessions, [
          { key: "id", label: "ID" },
          { key: "spaceId", label: "Space" },
          { key: "title", label: "Title" },
          SESSION_INITIATOR_COLUMN,
          SESSION_STATUS_COLUMN,
          { key: "totalMessages", label: "Messages" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  meCmd
    .command("billing")
    .description("Show your balance, current plan, and credits expiring soon")
    .option("--apple-products", "List App Store product mappings and availability")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean; appleProducts?: boolean }) => {
      const client = createClient();
      try {
        if (opts.appleProducts) {
          const { products } = await client.billing.getAppleCatalog();
          if (jsonRequested(opts)) return outJson({ products });
          return table(products, [
            { key: "sku", label: "App Store ID" },
            { key: "months", label: "Months" },
            { key: "purchasable", label: "Purchasable" },
          ]);
        }
        const [credits, { catalog }] = await Promise.all([client.billing.getCredits(), client.billing.getCatalog()]);
        const plan =
          catalog.currentSubscriptions.find((item) => item.status === "active" || item.status === "trialing") ??
          catalog.currentSubscriptions.find((item) => item.status === "past_due") ??
          null;
        if (jsonRequested(opts)) return outJson({ credits, plan });
        if (!catalog.billing.configured) {
          console.log("  Billing is not enabled on this server");
          return;
        }
        console.log(`  Balance   ${usd(credits.netUsd)}`);
        const period = plan?.currentPeriodEnd
          ? `, ${plan.cancelAtPeriodEnd ? "ends" : "renews"} ${formatLocalDateTime(plan.currentPeriodEnd)}`
          : "";
        console.log(`  Plan      ${plan ? `${plan.productName ?? plan.productKey} (${plan.status}${period})` : "Free"}`);
        for (const group of credits.groups) {
          if (group.key === "lt_7d" || group.key === "lt_30d") {
            console.log(`  Expiring  ${usd(group.remainingAmountUsd)} within ${group.key === "lt_7d" ? 7 : 30} days`);
          }
        }
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  meCmd
    .command("billing-activity")
    .description("List your personal wallet activity, newest first")
    .option("--filter <filter>", "Only show usage, grant, or refund activity")
    .option("--limit <n>", "Activities per page (default 50, max 100)")
    .option("--cursor <cursor>", "Pagination cursor from a previous result")
    .option("--json", "Output as JSON")
    .action(async (opts: { filter?: string; limit?: string; cursor?: string; json?: boolean }) => {
      if (opts.filter && !["usage", "grant", "refund"].includes(opts.filter)) {
        process.stderr.write("\n  ✗ Invalid filter\n    filter must be usage, grant, or refund\n\n");
        process.exit(1);
      }
      const client = createClient();
      try {
        const { activities } = await client.billing.getBalanceActivities({
          filter: opts.filter as BillingBalanceActivityFilter | undefined,
          limit: opts.limit ? parseInteger(opts.limit, "limit", 1) : undefined,
          cursor: opts.cursor ?? null,
        });
        if (jsonRequested(opts)) return outJson(activities);
        table(activities.items, [
          { key: "title", label: "Activity" },
          { key: "description", label: "Detail", format: (_, row) => activityDetail(row as BillingBalanceActivity) },
          { key: "amountUsd", label: "Amount (USD)" },
          ATTRIBUTION_COLUMN,
          { key: "createdAt", label: "Date" },
        ]);
        if (activities.nextCursor) console.log(`\n  More: --cursor ${activities.nextCursor}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  meCmd
    .command("activity")
    .description("Show your activity across all spaces")
    .option("--days <n>", "Show the last N days (default: 30)")
    .option("--from <date>", "Start at this ISO 8601 date")
    .option("--to <date>", "Stop before this ISO 8601 date")
    .option("--json", "Output as JSON")
    .addHelpText("after", "\nExamples:\n  $ cohub me activity --days 7\n  $ cohub me activity --from 2026-01-01 --to 2026-02-01")
    .action(async (opts: { days?: string; from?: string; to?: string; json?: boolean }) => {
      if (opts.days && (opts.from || opts.to)) {
        process.stderr.write("\n  ✗ Invalid range\n    --days cannot be combined with --from or --to\n\n");
        process.exitCode = 1;
        return;
      }
      if (opts.to && !opts.from) {
        process.stderr.write("\n  ✗ Invalid range\n    --from is required when --to is provided\n\n");
        process.exitCode = 1;
        return;
      }

      const client = createClient();
      try {
        const activity = await client.user.getActivity({
          days: opts.days ? parseInteger(opts.days, "days", 1) : undefined,
          from: opts.from,
          to: opts.to,
        });
        if (jsonRequested(opts)) return outJson(activity);
        console.log(`\n  ${formatLocalDateTime(activity.range.from)} → ${formatLocalDateTime(activity.range.to)}`);
        table([activity.totals], [
          { key: "totalTokens", label: "Tokens" },
          { key: "costTotal", label: "Cost ($)" },
          { key: "requestCount", label: "Requests" },
          { key: "successCount", label: "Success" },
          { key: "errorCount", label: "Errors" },
        ]);
        printAttributionRankings(activity.rankings.attributions, true);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
