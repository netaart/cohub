import type { ContributionPeer, ContributionPeriod } from "@neta-art/cohub";
import { Option, type Command } from "commander";
import { createClient } from "../client.js";
import { error, formatLocalDateTime, handleHttp, json, jsonRequested, table } from "../output.js";
import { resolveSpace } from "../space.js";

const usd = (amount: number) => `$${amount.toFixed(2)}`;

export function registerContributions(parent: Command, spaces?: Command) {
  const cmd = parent.command("contributions")
    .description(spaces ? "Rank wallet supporters by amount credited" : "Summarize delivered gifts and Space funding")
    .addOption(new Option("--period <period>", "Time range").choices(["7d", "30d", "all"]).default("30d"))
    .option("--peer-id <id>", "Show individual contributions with this user or Space")
    .option("--limit <n>", "Maximum rows (1–100)", "20")
    .option("--offset <n>", "Skip rows", "0")
    .option("--json", "Output as JSON");
  if (!spaces) cmd.option("--received", "Show gifts received instead of contributions sent")
    .addOption(new Option("--filter <kind>", "Recipient type").choices(["user", "space"]));

  cmd.action(async (opts: { period: ContributionPeriod; limit: string; offset: string; peerId?: string; received?: boolean; filter?: ContributionPeer; json?: boolean }) => {
    const { peerId, period, received, filter } = opts;
    const limit = Number(opts.limit);
    const offset = Number(opts.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) error("Invalid limit or offset");
    if (received && filter === "space") error("Only personal gifts can be received");
    if (peerId && !spaces && !received && !filter) error("Specify --filter user or --filter space with --peer-id");
    try {
      const client = createClient();
      const wallet = spaces ? client.space(await resolveSpace(spaces)).wallet : null;
      const page = { period, limit, offset };
      const direction = received ? "received" : "sent";
      if (peerId) {
        const result = wallet ? await wallet.contributionHistory({ ...page, peerId })
          : await client.user.contributionHistory({ ...page, direction, filter: filter ?? "user", peerId });
        if (jsonRequested(opts)) return json(result);
        table(result.items.map((row) => ({ source: row.source, amount: usd(row.amountUsd), date: formatLocalDateTime(row.settledAt) })),
          [{ key: "source", label: "Source" }, { key: "amount", label: "Amount" }, { key: "date", label: "Date" }]);
        if (result.nextOffset != null) console.log(`Next: --offset ${result.nextOffset}`);
        return;
      }
      const result = wallet ? await wallet.contributions(page) : await client.user.contributions({ ...page, direction, filter });
      if (jsonRequested(opts)) return json(result);
      console.log(`Total: ${usd(result.amountUsd)} · Contributions: ${result.count} · Users: ${result.users} · Spaces: ${result.spaces}`);
      table(result.items.map((row) => ({ ...row, name: row.username ? `@${row.username}` : row.name ?? "—", amount: usd(row.amountUsd), last: formatLocalDateTime(row.lastAt) })), [
        { key: "kind", label: "Type" }, { key: "name", label: "Name" }, { key: "amount", label: "Amount" },
        { key: "count", label: "Count" }, { key: "last", label: "Latest" }, { key: "id", label: "ID" },
      ]);
      if (result.nextOffset != null) console.log(`Next: --offset ${result.nextOffset}`);
    } catch (cause) { handleHttp(cause); }
  });
}
