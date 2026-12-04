import { setTimeout as sleep } from "node:timers/promises";
import { BYOK_USAGE_WINDOW_DAYS, type ByokLogin, type ByokProvider, type ByokUser } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, formatLocalDateTime, formatUsageLimits, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";

const POLL_MS = 2_000;

/** Ask for the redirected address until it signs in or fails; a correctable address asks again. */
async function completeWithLink(client: ReturnType<typeof createClient>, login: ByokLogin): Promise<ByokLogin> {
  if (!process.stdin.isTTY) error("--link needs an interactive terminal");
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  rl.on("SIGINT", () => process.emit("SIGINT"));
  process.stderr.write(`\n  Open this link and sign in:\n  ${login.authorizationUrl}\n\n  The browser then lands on a localhost page that does not load. Copy that page's address.\n`);
  try {
    for (;;) {
      const url = (await rl.question("  Address: ")).trim();
      if (!url) continue;
      try {
        return await client.byok.completeLogin(login.id, url);
      } catch (e: unknown) {
        if ((e as { status?: number }).status !== 400) throw e;
        process.stderr.write(`  ${e instanceof Error ? e.message : String(e)}\n`);
      }
    }
  } finally {
    rl.close();
  }
}

type ProviderState = Pick<ByokProvider, "status" | "cooldownUntil">;

function statusLabel(provider: ProviderState) {
  if (provider.status !== "active") return "sign in again";
  if (provider.cooldownUntil) return `limit reached until ${formatLocalDateTime(provider.cooldownUntil)}`;
  return "active";
}

const userLabel = (user: ByokUser) => user.username ? `@${user.username}` : user.displayName;

function formatTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

async function findProvider(client: ReturnType<typeof createClient>, name: string) {
  const result = await client.byok.list();
  const provider = result.providers.find((item) => item.name === name);
  if (!provider) error(`Provider "${name}" not found`, `Yours: ${result.providers.map((item) => item.name).join(", ") || "none"}`);
  return provider;
}

export function registerByok(program: Command): void {
  const cmd = program.command("byok").description("Model providers connected with your own subscription");

  cmd
    .command("list", { isDefault: true })
    .description("List your providers and the ones shared with you")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const [result, me] = await Promise.all([client.byok.list(), client.user.getMe()]);
        if (jsonRequested(opts)) return outJson(result);
        if (result.providers.length === 0 && result.shared.length === 0) {
          console.log(`\n  No providers. Connect one: cohub byok login ${result.kinds[0]?.kind ?? ""}\n`);
          return;
        }
        table([
          ...result.providers.map((provider) => ({
            name: provider.name,
            owner: "you",
            account: [provider.account, provider.plan].filter(Boolean).join(" · "),
            status: statusLabel(provider),
            shared: provider.grants.map((grant) => userLabel(grant.user)).join(", "),
          })),
          ...result.shared.map((provider) => ({
            name: provider.name,
            owner: userLabel(provider.owner),
            account: provider.plan ?? "",
            status: statusLabel(provider),
            shared: "",
          })),
        ], [
          { key: "name", label: "Provider" },
          { key: "owner", label: "Owner" },
          { key: "account", label: "Account" },
          { key: "status", label: "Status" },
          { key: "shared", label: "Shared with" },
        ]);
        console.log(`\n  Pick a model with -p <owner>/<provider> -m <model>, -p ${me.profile.username ?? "<you>"}/<provider> for yours; \`cohub byok show <provider>\` lists models and usage.\n`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("show <name>")
    .description(`Show a provider's models, who it is shared with, and usage over the last ${BYOK_USAGE_WINDOW_DAYS} days`)
    .option("--json", "Output as JSON")
    .action(async (name: string, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const result = await client.byok.list();
        const own = result.providers.find((item) => item.name === name);
        const shared = result.shared.find((item) => item.name === name);
        if (!own && !shared) error(`Provider "${name}" not found`);
        if (jsonRequested(opts)) return outJson(own ?? shared);
        const provider = own ?? shared;
        console.log(`\n  ${name} · ${provider?.kind} · ${statusLabel(provider as ProviderState)}`);
        if (own?.account) console.log(`  Account: ${[own.account, own.plan].filter(Boolean).join(" · ")}`);
        if (shared) console.log(`  Shared by ${userLabel(shared.owner)}`);
        if (own?.error && own.status !== "active") console.log(`  Error: ${own.error}`);
        console.log(`  Models: ${provider?.models.map((model) => model.id).join(", ")}`);
        if (provider?.limits?.windows.length) console.log(`  Limits: ${formatUsageLimits(provider.limits)}`);
        if (own) {
          console.log(`  Shared with: ${own.grants.map((grant) => userLabel(grant.user)).join(", ") || "nobody"}`);
          console.log(`\n  Usage, last ${BYOK_USAGE_WINDOW_DAYS} days:`);
          if (own.usage.length === 0) console.log("    none");
          for (const item of own.usage) {
            console.log(`    ${userLabel(item.user)}  ${item.requests} requests · ${formatTokens(item.totalTokens)} tokens`);
          }
        }
        console.log("");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("share <name> <username>")
    .description("Let a user pick this provider's models as <your username>/<name>; they never see its credential")
    .action(async (name: string, username: string) => {
      const client = createClient();
      try {
        const result = await client.byok.share(name, username);
        const provider = result.providers.find((item) => item.name === name);
        ok(`Shared ${name} with @${username.replace(/^@/, "")} · now shared with ${provider?.grants.length ?? 1}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("unshare <name> <username>")
    .description("Stop sharing a provider with a user")
    .action(async (name: string, username: string) => {
      const client = createClient();
      try {
        const provider = await findProvider(client, name);
        const handle = username.replace(/^@/, "").toLowerCase();
        const grant = provider.grants.find((item) => item.user.username?.toLowerCase() === handle || item.user.id === username);
        if (!grant) error(`${name} is not shared with ${username}`);
        await client.byok.unshare(name, grant.user.id);
        ok(`Stopped sharing ${name} with ${userLabel(grant.user)}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("leave <name>")
    .description("Remove a provider someone shared with you (named <owner>/<name>)")
    .action(async (name: string) => {
      const client = createClient();
      try {
        await client.byok.leave(name);
        ok(`Removed ${name}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("login [kind]")
    .description("Connect a provider with a device code, or sign in again to an existing one")
    .option("--name <name>", "Provider name used to pick its models (default: the kind's default name)")
    .option("--link", "Sign in through a link and paste back the address it redirects to, instead of a device code")
    .option("--json", "Output the final sign-in as JSON")
    .action(async (kindArg: string | undefined, opts: { name?: string; link?: boolean; json?: boolean }) => {
      const client = createClient();
      let loginId: string | null = null;
      const cancel = () => {
        if (!loginId) process.exit(130);
        void client.byok.cancelLogin(loginId).finally(() => process.exit(130));
      };
      try {
        const { kinds } = await client.byok.list();
        const kind = kinds.find((item) => item.kind === (kindArg ?? kinds[0]?.kind));
        if (!kind) error(`Unknown provider kind: ${kindArg}`, `Available: ${kinds.map((item) => item.kind).join(", ")}`);
        process.once("SIGINT", cancel);
        let login: ByokLogin = await client.byok.startLogin({
          kind: kind.kind,
          name: opts.name ?? kind.defaultName,
          method: opts.link ? "callback" : "device",
        });
        loginId = login.id;
        if (login.method === "callback") login = await completeWithLink(client, login);
        let announced = false;
        while (login.state === "starting" || login.state === "waiting") {
          if (!announced && login.state === "waiting") {
            announced = true;
            process.stderr.write(`\n  Open ${login.verificationUri} and enter code ${login.userCode}\n  Waiting for approval…\n`);
          }
          await sleep(POLL_MS);
          login = await client.byok.getLogin(login.id);
        }
        process.off("SIGINT", cancel);
        if (login.state !== "completed") error(`Sign-in ${login.state}`, login.error ?? undefined);
        if (jsonRequested(opts)) return outJson(login);
        const provider = login.provider;
        const me = await client.user.getMe();
        ok(`Connected ${login.name}${provider?.account ? ` (${provider.account})` : ""} · use -p ${me.profile.username}/${login.name} -m ${provider?.models[0]?.id ?? "<model>"}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("rm <name>")
    .alias("remove")
    .description("Disconnect a provider, delete its stored sign-in and stop sharing it")
    .action(async (name: string) => {
      const client = createClient();
      try {
        await client.byok.remove(name);
        ok(`Removed ${name}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
