import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type Connection, type ConnectionAuthorization, type ConnectionsResponse, type Connector, connectionTitle, feishuScopeImport } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { accessScopes, formatAccess, formatAction, formatCatalog, formatConnectors } from "../connector-catalog.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";

const POLL_MS = 2_000;

type Client = ReturnType<typeof createClient>;

export function findConnection(result: ConnectionsResponse, ref: string): Connection {
  const byId = result.connections.find((item) => item.id === ref);
  if (byId) return byId;
  const matches = result.connections.filter((item) => item.name?.toLowerCase() === ref.toLowerCase() || item.connector === ref);
  if (matches.length === 1) return matches[0] as Connection;
  const yours = result.connections.map((item) => `${item.id} (${item.connector} · ${connectionTitle(item)})`).join(", ") || "none";
  if (matches.length > 1) error(`${matches.length} of your connections match "${ref}"; pass an id`, `Yours: ${yours}`);
  error(`Connection "${ref}" not found`, `Yours: ${yours}. Connect one: cohub connections connect <connector>`);
}

export type ActionFileOptions = { file?: string; output?: string };

export async function readActionFile(path: string | undefined) {
  if (!path) return undefined;
  try {
    return { file: new Blob([await readFile(path)]), fileName: basename(path) };
  } catch (e: unknown) {
    error(`Could not read ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function runAction(
  opts: ActionFileOptions,
  run: (file: Awaited<ReturnType<typeof readActionFile>>) => Promise<{ result: unknown }>,
  download: () => Promise<{ name: string; blob: Blob }>,
) {
  if (opts.file && opts.output) error("Pass --file or --output, not both", "--file sends a file to an upload action; --output saves what a download action returns");
  if (!opts.output) return outJson((await run(await readActionFile(opts.file))).result);
  const { name, blob } = await download();
  const directory = opts.output.endsWith("/") || (await stat(opts.output).catch(() => null))?.isDirectory();
  const target = resolve(directory ? join(opts.output, basename(name) || "file") : opts.output);
  try {
    await writeFile(target, Buffer.from(await blob.arrayBuffer()), { flag: "wx" });
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") error(`${target} already exists`, "Pass an --output path that does not exist yet");
    throw e;
  }
  outJson({ path: target, name, size: blob.size, type: blob.type || null });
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
  connection_account_mismatch: "That signed in as a different account than the connection's; sign in as its account, or connect without --connection",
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
  cohub connections actions feishu
  cohub connections actions feishu create_document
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
          name: connectionTitle(item),
          account: item.name ? item.label : "",
          scopes: item.scopes.join(" "),
          spaces: item.channels.map((channel) => channel.spaceName).join(", "),
          status: statusLabel(item),
          used: item.lastUsedAt ? formatLocalDateTime(item.lastUsedAt) : "",
        })), [
          { key: "id", label: "ID" },
          { key: "connector", label: "Connector" },
          { key: "name", label: "Name" },
          { key: "account", label: "Account" },
          { key: "scopes", label: "Scopes" },
          { key: "spaces", label: "Channel of" },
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
    .option("--access <capability...>", "What to grant, such as docs:write calendar:read (see `cohub connections actions <connector>`)")
    .option("--scope <scope...>", "Scopes to request (default: the connector's default scopes)")
    .option("--no-wait", "Print the link and exit; the browser finishes connecting")
    .option("--json", "Output as JSON")
    .addHelpText("after", `
Open the printed link, approve, and the page you land on finishes connecting
while signed in to this account. \`cohub connections actions <connector> <action>\` shows the scopes an action needs.

Connectors that use your own app or bot (Feishu, Feishu Bot, Discord Bot, QQ Bot) take
its fields. Secrets such as appSecret are read without echo, or from stdin. --connection keeps the saved
secret; to change it, connect again with --field appId (and brand) instead.

Examples:
  cohub connections connect discord
  cohub connections connect discord --scope identify guilds.members.read
  cohub connections connect google --access docs:read sheets:write
  cohub connections connect google --connection <id> --access gmail:read gmail_send:write
  cohub connections connect feishu --connection <id> --access docs:write calendar:read
  cohub connections connect feishu --field appId=cli_xxx
  cohub connections connect feishu_bot --field appId=cli_xxx --field brand=lark < secret.txt
  cohub connections connect discord_bot < token.txt
  cohub connections connect telegram_bot < token.txt
  cohub connections connect dingtalk_bot --field clientId=dingxxx < secret.txt
  cohub connections connect slack_bot
  cohub connections connect github
  cohub connections connect feishu --connection <id>
`)
    .action(async (connector: string, opts: { field?: string[]; connection?: string; access?: string[]; scope?: string[]; wait: boolean; json?: boolean }) => {
      const client = createClient();
      try {
        const { connectors, redirectUri } = await client.connections.list();
        const target = connectors.find((item) => item.id === connector);
        if (!target) error(`Unknown connector "${connector}"`, `Available: ${connectors.map((item) => item.id).join(", ")}`);
        let scopes = opts.scope;
        if (opts.access && target.connect !== "oauth") {
          error(`${target.name} gets its permissions in its app's developer console, not from --access`);
        }
        if (opts.access) {
          try {
            scopes = [...new Set([...(scopes ?? []), ...accessScopes(target, opts.access)])];
          } catch (e) {
            error((e as Error).message);
          }
        }
        const fields = await collectFields(target, opts.field, Boolean(opts.connection));
        if (target.connect === "credentials") {
          const connection = await client.connections.create({ connector: target.id, fields, connection: opts.connection });
          if (jsonRequested(opts)) return outJson(connection);
          const access = connection.scopes.length > 0 ? formatAccess(target, connection) : null;
          return ok(`Connected ${target.name} as ${connectionTitle(connection)} · ${connection.id}${access ? `\n  In the app: ${access}` : ""}`);
        }
        if (fields && !opts.connection) {
          const enable = target.id === "feishu"
            ? `paste this into Permissions & Scopes › Batch import, then publish a version:\n  ${JSON.stringify(feishuScopeImport(connectors))}`
            : `these scopes enabled: ${target.scopes.supported.join(" ")}`;
          process.stderr.write(`\n  Your app needs this redirect URL: ${redirectUri}\n  and ${enable}\n`);
        }
        const authorization = await client.connections.authorize({ connector: target.id, scopes, fields, connection: opts.connection });
        if (!opts.wait) return jsonRequested(opts) ? outJson(authorization) : console.log(authorization.url);
        process.stderr.write(target.connect === "qr"
          ? `\n  Open this link and scan the code with ${target.name}:\n  ${authorization.url}\n\n  Waiting for the scan…\n`
          : `\n  Open this link and approve ${target.name}:\n  ${authorization.url}\n\n  Waiting for the browser to finish…\n`);
        const connection = await waitForAuthorization(client, authorization);
        if (jsonRequested(opts)) return outJson(connection);
        ok(`Connected ${target.name} as ${connectionTitle(connection)} · ${connection.id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("actions [connector] [action]")
    .description("List a connector's actions and events, or show one action's input")
    .option("--json", "Output as JSON, with full input schemas")
    .addHelpText("after", `
Examples:
  cohub connections actions                       Connectors and how many actions each has
  cohub connections actions feishu                One line per action
  cohub connections actions feishu create_event   The action's input, scopes and limits
`)
    .action(async (connector: string | undefined, actionName: string | undefined, opts: { json?: boolean }) => {
      try {
        const { connectors } = await createClient().connections.list();
        if (!connector) {
          if (jsonRequested(opts)) return outJson(connectors);
          console.log(["", ...formatConnectors(connectors), "", "  List one: cohub connections actions <connector>", ""].join("\n"));
          return;
        }
        const item = connectors.find((entry) => entry.id === connector);
        if (!item) error(`Unknown connector "${connector}"`, `Available: ${connectors.map((entry) => entry.id).join(", ")}`);
        if (!actionName) {
          if (jsonRequested(opts)) return outJson([item]);
          console.log(["", ...formatCatalog(item), "", `  Show one: cohub connections actions ${item.id} <action>`, ""].join("\n"));
          return;
        }
        const action = item.actions.find((entry) => entry.name === actionName);
        if (!action) error(`${item.name} has no action "${actionName}"`, `List them: cohub connections actions ${item.id}`);
        if (jsonRequested(opts)) return outJson(action);
        console.log(["", ...formatAction(item, action), "", `  Run it: cohub connections run <connection> ${action.name} --input '<json>'`, ""].join("\n"));
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("run <connection> <action>")
    .description("Run a connector action and print its JSON result")
    .option("--input <json>", "Action input as a JSON object")
    .option("--file <path>", "The file an upload action takes")
    .option("--output <path>", "Where a download action's file goes: a new file, or a directory to keep its name")
    .addHelpText("after", `
<connection> is a connection id, or a connector name when you have one connection of it.

Examples:
  cohub connections run discord get_me
  cohub connections run discord get_guild_member --input '{"guildId":"1234567890123456789"}'
  cohub connections run google read_range --input '{"spreadsheet":"<URL>","range":"Sheet1!A1:F20"}'
  cohub connections run feishu_bot send_file --input '{"receiveId":"oc_x"}' --file report.pdf
  cohub connections run feishu_bot upload_file --file cover.png   # imageKey/fileKey for post content
  cohub connections run feishu_bot download_resource --input '{"messageId":"om_x","key":"file_v3_x"}' --output ./
`)
    .action(async (ref: string, action: string, opts: { input?: string } & ActionFileOptions) => {
      const client = createClient();
      try {
        const input = parseInput(opts.input);
        const connection = findConnection(await client.connections.list(), ref);
        await runAction(
          opts,
          (file) => client.connections.run(connection.id, action, input, file),
          () => client.connections.download(connection.id, action, input),
        );
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("rename <connection> [name]")
    .description("Name a connection; without a name it goes back to the account's own")
    .option("--json", "Output as JSON")
    .action(async (ref: string, name: string | undefined, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        const renamed = await client.connections.update(connection.id, { name: name ?? null });
        if (jsonRequested(opts)) return outJson(renamed);
        ok(`${connection.connector} · ${renamed.label} is now ${connectionTitle(renamed)}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("chats <connection>")
    .description("Chats a bot heard from or is in, and which Space answers each")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        const chats = await client.connections.chats(connection.id);
        if (jsonRequested(opts)) return outJson(chats);
        table(chats.map((chat) => ({
          id: chat.id,
          name: chat.name ?? (chat.direct ? "(direct)" : ""),
          seen: chat.lastSeenAt ? formatLocalDateTime(chat.lastSeenAt) : "",
          space: chat.space?.name ?? "",
        })), [
          { key: "id", label: "Chat" },
          { key: "name", label: "Name" },
          { key: "seen", label: "Last heard" },
          { key: "space", label: "Listed by" },
        ]);
        console.log("\n  Limit a Space's channel to some of them: cohub spaces channels set <connection> --chat <id...>\n");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("activity <connection>")
    .description("A bot's listener history and the Chats its messages went to")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        const activity = await client.connections.activity(connection.id);
        if (jsonRequested(opts)) return outJson(activity);
        console.log("\n  Listener");
        table(activity.events.map((event) => ({ at: formatLocalDateTime(event.at), state: event.state, why: event.message ?? "" })), [
          { key: "at", label: "At" },
          { key: "state", label: "State" },
          { key: "why", label: "Reason" },
        ]);
        console.log("\n  Recent Chats");
        table(activity.sessions.map((session) => ({
          id: session.id,
          space: session.spaceName,
          title: session.title ?? "",
          last: session.lastMessageAt ? formatLocalDateTime(session.lastMessageAt) : "",
        })), [
          { key: "id", label: "Chat" },
          { key: "space", label: "Space" },
          { key: "title", label: "Title" },
          { key: "last", label: "Last message" },
        ]);
        console.log("");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("unbind <connection> <space>")
    .description("Take your bot out of a Space's channels, whether or not you manage that Space")
    .action(async (ref: string, spaceId: string) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        await client.connections.removeChannel(connection.id, spaceId);
        ok(`${connectionTitle(connection)} no longer answers in Space ${spaceId}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cmd
    .command("rm <connection>")
    .alias("remove")
    .description("Disconnect an account and revoke its sign-in (id, name, or connector name)")
    .option("--unbind", "Also take it out of the Spaces that use it as a channel")
    .action(async (ref: string, opts: { unbind?: boolean }) => {
      const client = createClient();
      try {
        const connection = findConnection(await client.connections.list(), ref);
        if (connection.channels.length > 0 && !opts.unbind) {
          error(
            `${connectionTitle(connection)} is a channel of ${connection.channels.map((channel) => channel.spaceName).join(", ")}`,
            `Disconnect it from those Spaces too: cohub connections rm ${connection.id} --unbind`,
          );
        }
        await client.connections.remove(connection.id, { unbindChannels: opts.unbind });
        ok(`Disconnected ${connection.connector} · ${connectionTitle(connection)}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
