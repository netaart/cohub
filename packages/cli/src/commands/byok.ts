import { setTimeout as sleep } from "node:timers/promises";
import type { ByokLogin, ByokProvider } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";

const POLL_MS = 2_000;

const statusLabel = (provider: ByokProvider) => provider.status === "active" ? "active" : "sign in again";

export function registerByok(program: Command): void {
  const cmd = program.command("byok").description("Model providers connected with your own subscription");

  cmd
    .command("list", { isDefault: true })
    .description("List connected providers")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const result = await client.byok.list();
        if (jsonRequested(opts)) return outJson(result);
        if (result.providers.length === 0) {
          console.log(`\n  No providers. Connect one: cohub byok login ${result.kinds[0]?.kind ?? ""}\n`);
          return;
        }
        table(result.providers.map((provider) => ({
          name: provider.name,
          kind: provider.kind,
          account: [provider.account, provider.plan].filter(Boolean).join(" · "),
          status: statusLabel(provider),
          models: provider.models.map((model) => model.id).join(", "),
        })), [
          { key: "name", label: "Provider" },
          { key: "kind", label: "Kind" },
          { key: "account", label: "Account" },
          { key: "status", label: "Status" },
          { key: "models", label: "Models" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("login [kind]")
    .description("Connect a provider with a device code, or sign in again to an existing one")
    .option("--name <name>", "Provider name used to pick its models (default: the kind's default name)")
    .option("--json", "Output the final sign-in as JSON")
    .action(async (kindArg: string | undefined, opts: { name?: string; json?: boolean }) => {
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
        let login: ByokLogin = await client.byok.startLogin({ kind: kind.kind, name: opts.name ?? kind.defaultName });
        loginId = login.id;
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
        ok(`Connected ${provider?.name ?? login.name}${provider?.account ? ` (${provider.account})` : ""} · use -p ${login.name} -m ${provider?.models[0]?.id ?? "<model>"}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("rm <name>")
    .alias("remove")
    .description("Disconnect a provider and delete its stored sign-in")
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
