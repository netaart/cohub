import { setTimeout as sleep } from "node:timers/promises";
import type { Connection, ConnectionAuthorization, ConnectionsResponse, Connector } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";

const POLL_MS = 2_000;

type Client = ReturnType<typeof createClient>;

export function findConnection(result: ConnectionsResponse, ref: string): Connection {
  const byId = result.connections.find((item) => item.id === ref);
  if (byId) return byId;
  const matches = result.connections.filter((item) => item.connector === ref);
  if (matches.length === 1) return matches[0] as Connection;
  const yours = result.connections.map((item) => `${item.id} (${item.connector} · ${item.label})`).join(", ") || "none";
  if (matches.length > 1) error(`You have ${matches.length} ${ref} connections; pass an id`, `Yours: ${yours}`);
  error(`Connection "${ref}" not found`, `Yours: ${yours}. Connect one: cohub connections connect <connector>`);
}

const statusLabel = (connection: Connection) => connection.status === "active" ? "active" : "connect again";

export function parseInput(value: string | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
  }
  error("--input must be a JSON object", `Example: --input '{"guildId":"1234567890123456789"}'`);
}

async function readSecret(label: string, echo = false): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8").trim();
  }
  process.stderr.write(`  ${label}: `);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") process.exit(130);
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stderr.write("\n");
          return resolve(value.trim());
        }
        const erased = char === "\u007f";
        if (echo && (!erased || value)) process.stderr.write(erased ? "\b \b" : char);
        value = erased ? value.slice(0, -1) : value + char;
      }
    };
    stdin.on("data", onData);
  });
}

async function collectFields(connector: Connector, given: string[] = [], reusing: boolean): Promise<Record<string, string> | undefined> {
  if (connector.fields.length === 0) return undefined;
  const keys = connector.fields.map((field) => field.key);
  const fields: Record<string, string> = {};
  for (const pair of given) {
    const at = pair.indexOf("=");
    const key = at > 0 ? pair.slice(0, at) : "";
    if (!keys.includes(key)) error(`Unknown field "${key || pair}" for ${connector.id}`, `Fields: ${keys.join(", ")}. Example: --field ${keys[0]}=<value>`);
    if (connector.fields.find((field) => field.key === key)?.secret) error(`${key} is secret and cannot be passed with --field`, "Enter it when prompted, or pipe it on stdin");
    fields[key] = pair.slice(at + 1);
  }
  if (reusing) return fields;
  const missing = connector.fields.filter((field) => !fields[field.key] && !field.options?.length);
  const secrets = missing.filter((field) => field.secret);
  const plain = missing.filter((field) => !field.secret);
  if (plain.length > 0) error(`Missing ${plain.map((field) => field.key).join(", ")}`, `Pass ${plain.map((field) => `--field ${field.key}=<value>`).join(" ")}`);
  if (secrets.length > 1 && !process.stdin.isTTY) error(`Missing ${secrets.map((field) => field.key).join(", ")}`, "Run in a terminal to enter them");
  for (const field of secrets) fields[field.key] = await readSecret(field.key);
  return fields;
}

const FAILURES: Record<string, string> = {
  access_denied: "Authorization was declined in the browser",
  cancelled: "Authorization was cancelled in the browser",
  expired: "The authorization expired",
  code_blocked: "Too many wrong codes; wait a while before connecting again",
  incomplete: "The service confirmed the scan without a sign-in",
  connection_already_linked: "This account is connected to another Cohub account; disconnect it there first",
  connection_authorization_invalid: "The service did not accept the authorization; check the app's ID, secret and redirect URL",
  connection_authorization_forbidden: "The browser finished it while signed in to another Cohub account",
};

async function waitForAuthorization(client: Client, authorization: ConnectionAuthorization): Promise<Connection> {
  const retry = `Run cohub connections connect ${authorization.connector} again`;
  const expired = (e: unknown): never => {
    if ((e as { status?: number }).status === 404) error(FAILURES.expired as string, retry);
    throw e;
  };
  for (;;) {
    await sleep(POLL_MS);
    let status = await client.connections.getAuthorization(authorization.id).catch(expired);
    if (status.state === "code_required") {
      if (!process.stdin.isTTY) error("The service asks for the code it shows on the phone", "Run this in a terminal to enter it");
      status = await client.connections.submitAuthorizationCode(authorization.id, await readSecret("Code shown on the phone", true)).catch(expired);
    }
    if (status.state === "completed" && status.connection) return status.connection;
    if (status.state === "failed") error(FAILURES[status.error ?? ""] ?? `Authorization failed: ${status.error}`, retry);
  }
}

export function registerConnections(program: Command): void {
  const cmd = program
    .command("connections")
    .description("Third-party accounts agents can act with, such as Discord and Feishu")
    .addHelpText("after", `
Connect an account in your browser, with your own app's credentials, or by scanning
a code, then run its actions here or let an agent run them for you. Its sign-in stays
on Cohub's servers.
  cohub connections connect discord
  cohub connections connect feishu_bot --field appId=cli_xxx
  cohub connections connect wechat
  cohub connections actions discord
  cohub connections run discord get_guild_member --input '{"guildId":"<server id>"}'
`);

  cmd
    .command("ls", { isDefault: true })
    .alias("list")
    .description("List your connections")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      try {
        const result = await createClient().connections.list();
        if (jsonRequested(opts)) return outJson(result);
        if (result.connections.length === 0) {
          const available = result.connectors.filter((item) => item.available).map((item) => item.id);
          console.log(`\n  No connections. Connect one: cohub connections connect ${available[0] ?? "<connector>"}\n`);
          return;
        }
        table(result.connections.map((item) => ({
          id: item.id,
          connector: item.connector,
          account: item.label,
          scopes: item.scopes.join(" "),
          status: statusLabel(item),
          used: item.lastUsedAt ? formatLocalDateTime(item.lastUsedAt) : "",
        })), [
          { key: "id", label: "ID" },
          { key: "connector", label: "Connector" },
          { key: "account", label: "Account" },
          { key: "scopes", label: "Scopes" },
          { key: "status", label: "Status" },
          { key: "used", label: "Last used" },
        ]);
        console.log("\n  `cohub connections actions` lists what you can run with them.\n");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("connect <connector>")
    .description("Connect an account, or connect it again to grant more scopes or update its credentials")
    .option("--field <key=value...>", "A field of the app you bring, such as appId or brand (feishu, lark)")
    .option("--connection <id>", "Connect again with this connection's app and saved secret")
    .option("--scope <scope...>", "Scopes to request (default: the connector's default scopes)")
    .option("--no-wait", "Print the link and exit; the browser finishes connecting")
    .option("--json", "Output as JSON")
    .addHelpText("after", `
Open the printed link, approve, and the page you land on finishes connecting
while signed in to this account. \`cohub connections actions\` shows the scopes each action needs.

Connectors that use your own app or bot (Feishu, Feishu Bot, Discord Bot, QQ Bot) take
its fields. Secrets such as appSecret are read without echo, or from stdin. --connection keeps the saved
secret; to change it, connect again with --field appId (and brand) instead.

Examples:
  cohub connections connect discord
  cohub connections connect discord --scope identify guilds.members.read
  cohub connections connect feishu --field appId=cli_xxx
  cohub connections connect feishu_bot --field appId=cli_xxx --field brand=lark < secret.txt
  cohub connections connect discord_bot < token.txt
  cohub connections connect feishu --connection <id>
`)
    .action(async (connector: string, opts: { field?: string[]; connection?: string; scope?: string[]; wait: boolean; json?: boolean }) => {
      const client = createClient();
      try {
        const { connectors, redirectUri } = await client.connections.list();
        const target = connectors.find((item) => item.id === connector);
        if (!target) error(`Unknown connector "${connector}"`, `Available: ${connectors.map((item) => item.id).join(", ")}`);
        const fields = await collectFields(target, opts.field, Boolean(opts.connection));
        if (target.connect === "credentials") {
          const connection = await client.connections.create({ connector: target.id, fields, connection: opts.connection });
          if (jsonRequested(opts)) return outJson(connection);
          return ok(`Connected ${target.name} as ${connection.label} · ${connection.id}`);
        }
        if (fields && !opts.connection) {
          process.stderr.write(`\n  Your app needs this redirect URL: ${redirectUri}\n  and these scopes enabled: ${target.scopes.default.join(" ")}\n`);
        }
        const authorization = await client.connections.authorize({ connector: target.id, scopes: opts.scope, fields, connection: opts.connection });
        if (!opts.wait) return jsonRequested(opts) ? outJson(authorization) : console.log(authorization.url);
        process.stderr.write(target.connect === "qr"
          ? `\n  Open this link and scan the code with ${target.name}:\n  ${authorization.url}\n\n  Waiting for the scan…\n`
          : `\n  Open this link and approve ${target.name}:\n  ${authorization.url}\n\n  Waiting for the browser to finish…\n`);
        const connection = await waitForAuthorization(client, authorization);
        if (jsonRequested(opts)) return outJson(connection);
        ok(`Connected ${target.name} as ${connection.label} · ${connection.id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("actions [connector]")
    .description("List each connector's actions, the scopes they need and their input")
    .option("--json", "Output as JSON")
    .action(async (connector: string | undefined, opts: { json?: boolean }) => {
      try {
        const { connectors } = await createClient().connections.list();
        const shown = connector ? connectors.filter((item) => item.id === connector) : connectors;
        if (connector && shown.length === 0) error(`Unknown connector "${connector}"`, `Available: ${connectors.map((item) => item.id).join(", ")}`);
        if (jsonRequested(opts)) return outJson(shown);
        for (const item of shown) {
          console.log(`\n  ${item.name} (${item.id})${item.available ? "" : " · not available on this server"}`);
          for (const action of item.actions) {
            const properties = Object.keys((action.input as { properties?: Record<string, unknown> }).properties ?? {});
            console.log(`    ${action.name}${properties.length ? ` {${properties.join(", ")}}` : ""} · ${action.effect}${action.scopes.length ? ` · needs ${action.scopes.join(", ")}` : ""}`);
            console.log(`      ${action.description}`);
          }
        }
        console.log(`\n  Run one: cohub connections run <connection> <action> --input '<json>'\n`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("run <connection> <action>")
    .description("Run a connector action and print its JSON result")
    .option("--input <json>", "Action input as a JSON object")
    .addHelpText("after", `
<connection> is a connection id, or a connector name when you have one connection of it.

Examples:
  cohub connections run discord get_me
  cohub connections run discord get_guild_member --input '{"guildId":"1234567890123456789"}'
`)
    .action(async (ref: string, action: string, opts: { input?: string }) => {
      const client = createClient();
      try {
        const input = parseInput(opts.input);
        const connection = findConnection(await client.connections.list(), ref);
        const { result } = await client.connections.run(connection.id, action, input);
        outJson(result);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("rm <connection>")
    .alias("remove")
    .description("Disconnect an account and revoke its sign-in (id, or connector name)")
    .action(async (ref: string) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        await client.connections.remove(connection.id);
        ok(`Disconnected ${connection.connector} · ${connection.label}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
