import { randomUUID } from "node:crypto";
import type { Gift } from "@neta-art/cohub";
import type { Command } from "commander";
import { authSource } from "../auth.js";
import { createClient } from "../client.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table, warn } from "../output.js";

const usd = (value: number) => `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
const uncertain = (cause: unknown) => {
  const status = (cause as { status?: number }).status;
  return !status || status >= 500;
};
const who = (user: Gift["sender"]) => (user ? (user.username ? `@${user.username}` : user.displayName) : "");

function parseLink(link: string): { id: string; code: string } {
  try {
    const url = new URL(link);
    const id = decodeURIComponent(url.pathname.match(/^\/gifts?\/([^/]+)\/?$/)?.[1] ?? "");
    const code = decodeURIComponent(url.hash.slice(1));
    if (id && code) return { id, code };
  } catch {}
  return error("Invalid gift link", "Pass the full link, e.g. https://cohub.live/gifts/<id>#<code>");
}

function describe(gift: Gift) {
  switch (gift.state) {
    case "available":
      return gift.url ?? "Ready to claim";
    case "claimed":
      return gift.recipient ? `Received by ${who(gift.recipient)}` : "Claimed";
    case "reclaimed":
      return "Taken back";
    case "refunded":
      return "Returned to your balance";
    case "pending":
      return "Being prepared";
  }
}

export function registerGifts(program: Command): void {
  const gifts = program.command("gifts").description("Send balance to someone, or make a gift card link");

  gifts.command("tiers").description("Gift amounts and your purchased balance available to give").option("--json", "Output as JSON").action(async (opts: { json?: boolean }) => {
    try {
      const value = await createClient().gifts.catalog();
      if (jsonRequested(opts)) return outJson(value);
      if (!value.available) return warn("Gift cards are not available yet");
      table(value.tiers.map((tier) => ({ amount: usd(tier.amountUsd), price: usd(tier.priceUsd) })), [{ key: "amount", label: "Gift" }, { key: "price", label: "Price" }]);
      if (value.allowanceUsd !== null) console.log(`Purchased balance you can give: ${usd(value.allowanceUsd)}`);
      else if (authSource() === "execution-token") console.log("Giving balance requires a signed-in user session (unset COHUB_EXECUTION_TOKEN, then run `cohub auth login`)");
    } catch (cause) { handleHttp(cause); }
  });

  gifts
    .command("send <amount>")
    .description("Give purchased balance: to a user with --to, otherwise as a shareable link")
    .option("--to <username>", "Recipient username; the balance lands in their account right away")
    .option("--message <text>", "A short note shown with the gift")
    .option("--request-id <uuid>", "Continue an earlier uncertain request")
    .option("--json", "Output as JSON")
    .action(async (amount: string, opts: { to?: string; message?: string; requestId?: string; json?: boolean }) => {
      const id = opts.requestId ?? randomUUID();
      let sent = false;
      try {
        const amountUsd = Number(amount.replace(/^\$/, ""));
        const client = createClient();
        const catalog = await client.gifts.catalog();
        const tier = catalog.tiers.find((item) => item.amountUsd === amountUsd);
        if (!tier) error("No gift for that amount", `Choose one of: ${catalog.tiers.map((item) => usd(item.amountUsd)).join(", ") || "none available"}`);
        sent = true;
        const gift = await client.gifts.create({ id, productKey: tier.productKey, message: opts.message, recipient: opts.to });
        if (jsonRequested(opts)) return outJson(gift);
        if (gift.state === "claimed") ok(`Sent ${usd(gift.amountUsd)} to ${who(gift.recipient)}`);
        else if (gift.state === "available" && gift.url) {
          ok(`Gift card for ${usd(gift.amountUsd)} created. Share this link:`);
          console.log(gift.url);
        } else if (gift.state === "refunded") warn("The gift could not be completed; the charge was returned to your balance");
        else console.log(`Being prepared. Check with: cohub gifts ls`);
      } catch (cause) {
        if (sent && uncertain(cause)) warn(`Result unknown. Retry with: cohub gifts send ${amount}${opts.to ? ` --to ${opts.to}` : ""} --request-id ${id}`);
        handleHttp(cause);
      }
    });

  gifts.command("ls").description("Gifts you sent, newest first").option("--cursor <cursor>", "Pagination cursor from a previous result").option("--json", "Output as JSON").action(async (opts: { cursor?: string; json?: boolean }) => {
    try {
      const page = await createClient().gifts.list(opts.cursor);
      if (jsonRequested(opts)) return outJson(page);
      table(page.items.map((gift) => ({ id: gift.id, amount: usd(gift.amountUsd), to: gift.kind === "direct" ? who(gift.recipient) : "link", status: describe(gift), created: formatLocalDateTime(gift.createdAt) })), [
        { key: "id", label: "ID" },
        { key: "amount", label: "Amount" },
        { key: "to", label: "To" },
        { key: "status", label: "Status" },
        { key: "created", label: "Created" },
      ]);
      if (page.nextCursor) console.log(`\n  More: --cursor ${page.nextCursor}`);
    } catch (cause) { handleHttp(cause); }
  });

  gifts.command("claim <link>").description("Add a gift card to your balance").option("--json", "Output as JSON").action(async (link: string, opts: { json?: boolean }) => {
    const { id, code } = parseLink(link);
    try {
      const gift = await createClient().gifts.claim(id, code);
      if (jsonRequested(opts)) return outJson(gift);
      ok(`Added ${usd(gift.amountUsd)} from ${who(gift.sender)} to your balance`);
    } catch (cause) { handleHttp(cause); }
  });

  gifts.command("reclaim <id>").description("Take back an unclaimed gift card; the amount is returned the way it was paid").option("--json", "Output as JSON").action(async (id: string, opts: { json?: boolean }) => {
    try {
      const gift = await createClient().gifts.reclaim(id);
      if (jsonRequested(opts)) return outJson(gift);
      ok(`Took back ${usd(gift.amountUsd)}; it was returned the way it was paid`);
    } catch (cause) { handleHttp(cause); }
  });
}
