import "dotenv/config";
import { parseArgs } from "node:util";
import { billingOperations, configureBillingRuntime, spaceWalletBillingOperations } from "@cohub/billing";
import { saveContributions, syncGifts, syncWallet, type Contribution } from "@cohub/core/contributions";
import { config } from "../src/config.js";
import { db } from "../src/db/index.js";

const { values } = parseArgs({ options: { write: { type: "boolean" }, from: { type: "string" }, to: { type: "string" } } });
const from = values.from ? new Date(values.from).toISOString() : undefined;
const to = new Date(values.to ?? Date.now()).toISOString();
if (from && from >= to) throw new Error("Expected --from before --to");
configureBillingRuntime({ config });
if (!billingOperations.status.configured) throw new Error("Billing is not configured");
let found = 0;
let changed = 0;
const rowsBySource = { gift: 0, checkout: 0, transfer: 0, refund: 0 };
const write = async (rows: Contribution[]) => {
  found += rows.length;
  for (const row of rows) rowsBySource[row.amount === 0n ? "refund" : row.source]++;
  if (values.write) changed += (await saveContributions(db, rows)).length;
};
try {
  const gifts = await syncGifts(billingOperations, { from, to }, write);
  const wallet = spaceWalletBillingOperations.status.configured
    ? await syncWallet(spaceWalletBillingOperations, { from, to }, write)
    : null;
  if (!wallet) console.warn("Wallet billing is not configured; checked gifts only");
  console.log({ dryRun: !values.write, from, to, found, changed, rowsBySource, skipped: { gifts, wallet } });
} finally {
  await db.$client.end();
}
