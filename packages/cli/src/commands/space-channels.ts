import type { SpaceChannel, SpaceChannelInput } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { resolveSpace } from "../space.js";
import { findConnection } from "./connections.js";

type ChannelOptions = { json?: boolean; chat?: string[]; allChats?: boolean; config?: string };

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
  if (opts.chat && opts.allChats) error("Pass --chat or --all-chats, not both");
  const config = parseConfig(opts.config);
  return {
    ...(config !== undefined ? { config } : {}),
    ...(opts.chat ? { scope: opts.chat } : opts.allChats ? { scope: null } : {}),
  };
}

const chatsOf = (channel: SpaceChannel) => channel.scope ? channel.scope.join(" ") : "all";

/** `cohub spaces channels` — the connections a Space listens on: their chats open Chats in the Space and get its replies. */
export function registerSpaceChannels(spacesCmd: Command): void {
  const channelsCmd = spacesCmd
    .command("channels")
    .description("Bots and accounts whose chats open Chats in the Space")
    .addHelpText("after", `
A channel is one of your connections (cohub connections) bound to the Space: a Discord,
Feishu or QQ bot, or a WeChat account. Messages in its chats open Chats here, and the
Space's replies go back. One connection can serve several Spaces when each names its chats.
  cohub connections connect feishu_bot --field appId=cli_xxx
  cohub spaces channels bind feishu_bot
  cohub spaces channels bind feishu_bot --chat oc_1a2b3c
  cohub spaces channels set feishu_bot --config '{"inbound":{"requireMentionInGroup":false}}'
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
          account: channel.connection.label,
          chats: chatsOf(channel),
          status: channel.connection.status === "active" ? channel.health.state : "connect again",
        })), [
          { key: "connection", label: "Connection" },
          { key: "connector", label: "Connector" },
          { key: "account", label: "Account" },
          { key: "chats", label: "Chats" },
          { key: "status", label: "Status" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  const target = async (ref: string) => {
    const client = createClient();
    const [spaceId, connection] = await Promise.all([resolveSpace(spacesCmd), client.connections.list().then((result) => findConnection(result, ref))]);
    return { channels: client.space(spaceId).channels, connection };
  };

  channelsCmd
    .command("bind <connection>")
    .description("Use one of your connections as a channel of the Space (id, or connector name)")
    .option("--chat <id...>", "Only these chats, threads or servers (default: every chat)")
    .option("--config <json>", "Channel config: model, mention rule, how replies render")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: ChannelOptions) => {
      try {
        const { channels, connection } = await target(ref);
        const channel = await channels.bind(connection.id, inputOf(opts));
        if (jsonRequested(opts)) return outJson(channel);
        ok(`${connection.label} now answers ${channel.scope ? chatsOf(channel) : "every chat"} in this Space`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  channelsCmd
    .command("set <connection>")
    .description("Change a channel's chats or config")
    .option("--chat <id...>", "Only these chats, threads or servers")
    .option("--all-chats", "Every chat no other Space's channel names")
    .option("--config <json>", "Config keys to merge in, or null to clear the config")
    .option("--json", "Output as JSON")
    .action(async (ref: string, opts: ChannelOptions) => {
      try {
        const input = inputOf(opts);
        if (Object.keys(input).length === 0) error("Nothing to change", "Pass --chat, --all-chats or --config");
        const { channels, connection } = await target(ref);
        const channel = await channels.update(connection.id, input);
        if (jsonRequested(opts)) return outJson(channel);
        ok(`Updated ${connection.label} · chats: ${chatsOf(channel)}`);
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
        const { channels, connection } = await target(ref);
        await channels.unbind(connection.id);
        ok(`${connection.label} no longer answers in this Space`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
