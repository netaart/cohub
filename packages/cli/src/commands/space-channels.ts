import { connectionTitle, isUuid, type SpaceChannel, type SpaceChannelInput } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { resolveSpace } from "../space.js";
import { type ActionFileOptions, findConnection, parseInput, runAction } from "./connections.js";

type ChannelOptions = { json?: boolean; mailbox?: string[]; chat?: string[]; repo?: string[]; allChats?: boolean; config?: string; action?: string[]; actions?: boolean };

function parseConfig(raw: string | undefined): SpaceChannelInput["config"] | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || (typeof parsed === "object" && !Array.isArray(parsed))) return parsed as SpaceChannelInput["config"];
  } catch {
  }
  return error("--config must be a JSON object, or null to clear it", `Example: --config '{"model":{"provider":"cohub","id":"<model id>"}}'`);
}

function inputOf(opts: ChannelOptions): SpaceChannelInput {
  if (opts.mailbox && (opts.repo || opts.chat || opts.allChats)) error("Pass --mailbox without other scope options");
  if (opts.repo && (opts.chat || opts.allChats)) error("Pass --repo without --chat or --all-chats");
  if (opts.chat && opts.allChats) error("Pass --chat or --all-chats, not both");
  if (opts.action && opts.actions === false) error("Pass --action or --no-actions, not both");
  const config = parseConfig(opts.config);
  return {
    ...(config !== undefined ? { config } : {}),
    ...(opts.mailbox || opts.repo || opts.chat ? { scope: opts.mailbox ?? opts.repo ?? opts.chat } : opts.allChats ? { scope: null } : {}),
    ...(opts.action ? { actions: opts.action } : opts.actions === false ? { actions: [] } : {}),
  };
}

const chatsOf = (channel: SpaceChannel) => channel.scope ? channel.scope.join(" ") : "all";

/** A channel of the Space by connection id, or by connector name when the Space has one of it. */
function findChannel(channels: SpaceChannel[], ref: string): SpaceChannel {
  const byId = channels.find((channel) => channel.connectionId === ref);
  if (byId) return byId;
  const matches = channels.filter((channel) => channel.connection.connector === ref);
  if (matches.length === 1) return matches[0] as SpaceChannel;
  const bound = channels.map((channel) => `${channel.connectionId} (${channel.connection.connector} · ${connectionTitle(channel.connection)})`).join(", ") || "none";
  if (matches.length > 1) error(`The Space has ${matches.length} ${ref} channels; pass a connection id`, `Channels: ${bound}`);
  error(`The Space has no channel "${ref}"`, `Channels: ${bound}. Bind one: cohub spaces channels bind <connection>`);
}

/** `cohub spaces channels` — the connections a Space listens on: their chats open Chats in the Space and get its replies. */
export function registerSpaceChannels(spacesCmd: Command): void {
  const channelsCmd = spacesCmd
    .command("channels")
    .description("Messages and repository events this Space receives")
    .addHelpText("after", `
A channel binds a connection to a Space. Messages open Chats; GitHub events trigger hooks only.
  cohub connections connect github
  cohub spaces channels bind feishu --mailbox support@example.com --action get_email create_reply_draft
  cohub spaces channels bind github --repo owner/repo --action get_pull_request
  cohub connections connect slack_bot
  cohub connections connect feishu_bot --field appId=cli_xxx
  cohub spaces channels bind feishu_bot
  cohub spaces channels bind feishu_bot --chat oc_1a2b3c
  cohub spaces channels set feishu_bot --config '{"inbound":{"requireMentionInGroup":false}}'
  cohub spaces channels set discord_bot --config '{"commands":[{"name":"imagine","description":"Generate an image","options":[{"name":"prompt","type":"string","required":true}]}]}'
  cohub spaces channels set discord_bot --config '{"commands":[{"type":"message","name":"Translate","nameLocalizations":{"fr":"Traduire"},"ephemeral":true}]}'

Hooks see each message as a connection.message event. What the Space's hooks, scheduled
prompts and agents may do with the bot is the list of connector actions its owner allows:
  cohub spaces channels set feishu_bot --action send_message reply_message
  cohub spaces channels run feishu_bot reply_message --input '{"messageId":"om_x","text":"On it"}'
`);

  channelsCmd
    .command("ls", { isDefault: true })
    .alias("list")
    .description("List the Space's channels")
    .option("--json", "Output as JSON")
    .action(async (opts: ChannelOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const channels = await createClient().space(spaceId).channels.list();
        if (jsonRequested(opts)) return outJson(channels);
        if (channels.length === 0) return console.log("\n  No channels. Bind a connection: cohub spaces channels bind <connection>\n");
        table(channels.map((channel) => ({
          connection: channel.connectionId,
          connector: channel.connection.connector,
          account: connectionTitle(channel.connection),
          chats: chatsOf(channel),
          actions: channel.actions.join(" ") || "-",
          status: channel.connection.status === "active" ? channel.health.state : "connect again",
        })), [
          { key: "connection", label: "Connection" },
          { key: "connector", label: "Connector" },
          { key: "account", label: "Account" },
          { key: "chats", label: "Scope" },
          { key: "actions", label: "Actions" },
          { key: "status", label: "Status" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  const bound = async (ref: string) => {
    const channels = createClient().space(await resolveSpace(spacesCmd)).channels;
    return { channels, channel: findChannel(await channels.list(), ref) };
  };

  channelsCmd
    .command("bind <connection>")
    .description("Use one of your connections as a channel of the Space (id, or connector name)")
    .option("--repo <name...>", "GitHub: listen only to these owner/repo names or organizations")
    .option("--mailbox <address...>", "Feishu: personal or public mailboxes from list_mailboxes")
    .option("--chat <id...>", "Only these chats, threads or servers (default: every chat)")
    .option("--config <json>", "Channel config: model, mention rule, how replies render")
    .option("--action <name...>", "Connector actions the Space may run on it (default: none)")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: ChannelOptions) => {
      try {
        const client = createClient();
        const [spaceId, connection] = await Promise.all([resolveSpace(spacesCmd), client.connections.list().then((result) => findConnection(result, ref))]);
        if (opts.mailbox && connection.connector !== "feishu") error("--mailbox requires a Feishu connection");
        if (opts.repo && connection.connector !== "github") error("--repo requires a GitHub connection");
        const channel = await client.space(spaceId).channels.bind(connection.id, inputOf(opts));
        if (jsonRequested(opts)) return outJson(channel);
        ok(`Bound ${connectionTitle(connection)} · scope: ${chatsOf(channel)}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  channelsCmd
    .command("set <connection>")
    .description("Change a channel's chats, config or allowed actions")
    .option("--repo <name...>", "GitHub: listen only to these owner/repo names or organizations")
    .option("--mailbox <address...>", "Feishu: replace the mailbox scope")
    .option("--chat <id...>", "Only these chats, threads or servers")
    .option("--all-chats", "Every chat no other Space's channel names")
    .option("--config <json>", "Config keys to merge in (commands replace the whole list), or null to clear the config")
    .option("--action <name...>", "The connector actions the Space may run on it, replacing the current list")
    .option("--no-actions", "Allow no actions")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: ChannelOptions) => {
      try {
        const input = inputOf(opts);
        if (Object.keys(input).length === 0) error("Nothing to change", "Pass --repo, --chat, --all-chats, --config, --action or --no-actions");
        const { channels, channel: current } = await bound(ref);
        if (opts.mailbox && current.connection.connector !== "feishu") error("--mailbox requires a Feishu connection");
        if (opts.repo && current.connection.connector !== "github") error("--repo requires a GitHub connection");
        const channel = await channels.update(current.connectionId, input);
        if (jsonRequested(opts)) return outJson(channel);
        ok(`Updated ${connectionTitle(channel.connection)} · scope: ${chatsOf(channel)} · actions: ${channel.actions.join(" ") || "none"}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  channelsCmd
    .command("run <connection> <action>")
    .description("Run a connector action the channel allows and print its JSON result")
    .option("--input <json>", "Action input as a JSON object")
    .option("--file <path>", "The file an upload action takes")
    .option("--output <path>", "Where a download action's file goes: a new file, or a directory to keep its name")
    .addHelpText("after", `
Runs as the connection's owner, whoever calls it: a member, an agent, a scheduled prompt or
a hook. Only actions the owner allowed on this channel run (cohub spaces channels ls).
In a connection.message or connection.event hook, $COHUB_HOOK_CONNECTION_ID is the connection it came in on.
In a Discord turn, use connectionId and chatId from $COHUB_CHANNEL. Replies also require
this turn's prompt hook to allow the action in request.replyActions.
`)
    .action(async (ref: string, action: string, opts: { input?: string } & ActionFileOptions) => {
      try {
        const input = parseInput(opts.input);
        const channels = createClient().space(await resolveSpace(spacesCmd)).channels;
        const id = isUuid(ref) ? ref : findChannel(await channels.list(), ref).connectionId;
        await runAction(
          opts,
          (file) => channels.run(id, action, input, file),
          () => channels.download(id, action, input),
        );
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  channelsCmd
    .command("unbind <connection>")
    .alias("rm")
    .description("Stop using a connection as a channel of the Space")
    .action(async (ref: string) => {
      try {
        const { channels, channel } = await bound(ref);
        await channels.unbind(channel.connectionId);
        ok(`${connectionTitle(channel.connection)} removed from this Space`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
