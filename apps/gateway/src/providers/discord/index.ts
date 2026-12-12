import {
  Client,
  Events,
  type AllowedMentionsTypes,
  type AnyThreadChannel,
  type CommandInteraction,
  type GuildMember,
  type Message,
  type MessageComponentInteraction,
  type MessageCreateOptions,
  type MessageReaction,
  type PartialGuildMember,
  type PartialMessageReaction,
  type PartialUser,
  type TextBasedChannel,
  type User,
} from "discord.js";
import { randomUUID } from "node:crypto";
import type { ContentBlock } from "@cohub/protocol/core";
import type { DiscordChannelConfig, GatewayInboundEvent } from "@cohub/protocol/gateway";
import type { PlannedGatewayOutboundCommand } from "@cohub/protocol/gateway";
import type { Admission, ConnectorListener, ListenerContext, ListenerEvent } from "../base.js";
import { clientOptionsOf, reactionEvent, scopeOf } from "./rules.js";
import { GATEWAY_CHANNEL_COMMAND_SPECS } from "@cohub/protocol/gateway";
import { conversationCreateEvent } from "../../bus.js";
import { resolveChannelCommand } from "../../channel-commands.js";
import { getTurnMessageExternalRef, setTurnMessageExternalRef } from "../../redis.js";
import { buildDiscordDeliveryPlan } from "../../session-output-planner.js";
import { createLogger } from "@cohub/infra/logging";
import {
  downloadInboundUrl,
  ensureImageMediaType,
  ingestInboundMedia,
  type InboundDownloadedFile,
  type InboundDownloadedImage,
} from "../../media/inbound-attachments.js";
import {
  classifyAttachmentKind,
  imageExtensionFromMimeType,
  sanitizeFilename,
} from "../../media/mime.js";
import {
  markChannelConnecting,
  markChannelDegraded,
  markChannelError,
  refusesCredentials,
  markChannelReady
} from "../../channel-health.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const DISCORD_INBOUND_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const DISCORD_INBOUND_FILE_MAX_BYTES = 50 * 1024 * 1024;
const DISCORD_INBOUND_IMAGE_MAX_COUNT = 8;
const DISCORD_INBOUND_FILE_MAX_COUNT = 8;
const DISCORD_DOWNLOAD_ALLOWED_HOST_SUFFIXES = ["discordapp.com", "discordapp.net", "discord.com", "discord.gg", "discordcdn.com"];
const DISCORD_DOWNLOAD_TIMEOUT_MS = 15_000;
const buildDiscordBindingKey = (message: Message) => {
  return `discord:conversation:${message.channelId}`;
};

const buildDiscordBindingKeyForChannel = (channelId: string) => `discord:conversation:${channelId}`;

const DISCORD_NATIVE_COMMAND_MESSAGE_PREFIX = "interaction:";
const DISCORD_RAW_EVENT_MAX_ENTRIES = 1_000;

const buildDiscordSourceChannel = (input: {
  isDM: boolean;
  senderName: string;
  senderId: string;
  guildName?: string | null;
  channelName?: string | null;
  parentChannelName?: string | null;
  threadName?: string | null;
  fallbackId: string;
}) => {
  if (input.isDM) {
    return `discord:dm:${input.senderName || input.senderId}`;
  }
  if (input.threadName && input.parentChannelName && input.guildName) {
    return `discord:${input.guildName}:#${input.parentChannelName}>${input.threadName}`;
  }
  if (input.channelName && input.guildName) {
    return `discord:${input.guildName}:#${input.channelName}`;
  }
  if (input.guildName) {
    return `discord:${input.guildName}`;
  }
  return `discord:${input.fallbackId}`;
};

const DISCORD_ALLOWED_MENTIONS = { parse: [] as AllowedMentionsTypes[] };

/**
 * Resolve Discord mention patterns to readable names.
 * Converts <@USER_ID> → @username, <@&ROLE_ID> → @role, <#CHANNEL_ID> → #channel.
 * Bot's own mention is stripped entirely.
 */
const resolveMentions = (message: Message): string => {
  let content = message.content;
  const botUserId = message.client.user?.id;

  // Build a map of all mention IDs → display names, sorted by ID length descending
  // to avoid partial matches (e.g. shorter ID matching inside a longer one)
  const replacements: Map<string, string> = new Map();

  // Guild members have display names (nicknames), fall back to user.username
  for (const [id, member] of message.mentions.members ?? []) {
    const prefix = id === botUserId ? "__BOT__" : "@";
    replacements.set(id, `${prefix}${member.displayName}`);
  }
  // Users not in members (e.g. DMs)
  for (const [id, user] of message.mentions.users) {
    if (!replacements.has(id)) {
      const prefix = id === botUserId ? "__BOT__" : "@";
      replacements.set(id, `${prefix}${user.username}`);
    }
  }
  // Roles
  for (const [id, role] of message.mentions.roles ?? []) {
    replacements.set(`&${id}`, `@${role.name}`);
  }
  // Channels
  for (const [id, channel] of message.mentions.channels ?? []) {
    replacements.set(`#${id}`, `#${"name" in channel ? channel.name : id}`);
  }

  // Replace mentions by building a single regex, sorted by ID length descending
  const sortedEntries = [...replacements.entries()].sort(
    (a, b) => b[0].length - a[0].length,
  );

  for (const [id, name] of sortedEntries) {
    if (name.startsWith("__BOT__")) {
      // Strip bot mention entirely
      content = content.replace(new RegExp(`<@!?${id}>`, "g"), "");
    } else {
      const isUser = !id.startsWith("&") && !id.startsWith("#");
      const rawId = isUser ? id : id.slice(1);
      const pattern = isUser ? "<@!?(\\d+)>" : id.startsWith("&") ? "<@&(\\d+)>" : "<#(\\d+)>";
      content = content.replace(new RegExp(pattern, "g"), (match, capturedId) => {
        return capturedId === rawId ? name : match;
      });
    }
  }

  return content.replace(/\s{2,}/g, " ").trim();
};

const buildThreadConversationMeta = async (thread: AnyThreadChannel) => {
  const fetchableThread = thread as AnyThreadChannel & { fetchStarterMessage?: () => Promise<Message | null> };
  const starter = await fetchableThread.fetchStarterMessage?.().catch(() => null);

  return {
    parentId: thread.parentId ?? null,
    starterMessageId: starter?.id ?? null,
    threadName: thread.name ?? null,
    archived: thread.archived ?? false,
    locked: thread.locked ?? false,
    autoArchiveDuration: thread.autoArchiveDuration ?? null,
  };
};

export class DiscordListener implements ConnectorListener {
  private client: Client;
  private readonly id: string;

  constructor(private readonly context: ListenerContext) {
    this.id = context.id;
    logger.info(`[Discord:${this.id}] Creating Discord client...`);

    this.client = this.signIn(context.credentials);
  }

  /** Server Members may have been turned off in the portal since sign-in: Discord then refuses the login, so log in without it. */
  private signIn(credentials: Record<string, unknown>): Client {
    const client = new Client(clientOptionsOf(credentials));
    this.client = client;
    this.setupListeners();
    logger.info(`[Discord:${this.id}] Logging in with token...`);
    client.login(credentials.token as string).catch((err) => {
      if ((err as { code?: unknown }).code === "DisallowedIntents" && credentials.guildMembers !== "disabled") {
        logger.warn(`[Discord:${this.id}] Server Members intent is off in the portal; listening without member events`);
        void client.destroy();
        this.signIn({ ...credentials, guildMembers: "disabled" });
        return;
      }
      logger.error(`[Discord:${this.id}] Login failed:`, err);
      void markChannelError(this.id, err).catch(() => undefined);
      if (refusesCredentials(err)) this.context.refused("Discord does not recognize this bot token");
    });
    return client;
  }

  private readonly rawInboundEvents = new Map<string, unknown>();

  private storeRawInboundEvent(id: string, event: unknown) {
    if (this.rawInboundEvents.size >= DISCORD_RAW_EVENT_MAX_ENTRIES) {
      const oldestId = this.rawInboundEvents.keys().next().value;
      if (oldestId) this.rawInboundEvents.delete(oldestId);
    }
    this.rawInboundEvents.set(id, event);
  }

  private takeRawInboundEvent(id: string) {
    const event = this.rawInboundEvents.get(id);
    this.rawInboundEvents.delete(id);
    return event;
  }

  private setupListeners() {
    this.client.on(Events.Raw, (packet) => {
      if ((packet.t === "MESSAGE_CREATE" || packet.t === "INTERACTION_CREATE") && typeof packet.d?.id === "string") {
        this.storeRawInboundEvent(packet.d.id, packet);
      }
    });

    this.client.on(Events.ClientReady, (readyClient) => {
      logger.info(`[Discord:${this.id}] ✓ Connected as ${readyClient.user.tag} (${readyClient.user.id})`);
      logger.info(`[Discord:${this.id}] Guilds: ${readyClient.guilds.cache.size}`);
      if (readyClient.guilds.cache.size > 0) {
        logger.info(`[Discord:${this.id}] Guild names: ${readyClient.guilds.cache.map((g) => g.name).join(", ")}`);
      }

      const intents = Array.isArray(this.client.options.intents)
        ? this.client.options.intents.join(",")
        : this.client.options.intents.toArray().join(",");
      const partials = (this.client.options.partials ?? []).join(",") || "none";
      logger.info(`[Discord:${this.id}] Client options: intents=${intents}, partials=${partials}`);
      logger.info(`[Discord:${this.id}] DM debugging enabled. Waiting for MessageCreate events...`);
      void markChannelReady(this.id, {
        meta: {
          botTag: readyClient.user.tag,
          botId: readyClient.user.id,
          guildCount: readyClient.guilds.cache.size,
        },
      }).catch(() => undefined);
      this.registerNativeCommands().catch((error) => {
        logger.warn(`[Discord:${this.id}] Failed to register native commands:`, error);
      });
    });

    this.client.on(Events.Debug, (message) => {
      if (process.env.DEBUG_MODE === "true") {
        logger.info(`[Discord:${this.id}] Debug: ${message}`);
      }
    });

    this.client.on(Events.Warn, (message) => {
      logger.warn(`[Discord:${this.id}] Warn: ${message}`);
    });

    this.client.on(Events.Error, (error) => {
      logger.error(`[Discord:${this.id}] Error:`, error);
      void markChannelDegraded(this.id, error).catch(() => undefined);
    });

    this.client.on("disconnect", () => {
      logger.warn(`[Discord:${this.id}] Disconnected from Discord`);
      void markChannelDegraded(this.id, "Disconnected from Discord").catch(() => undefined);
    });

    this.client.on("reconnecting", () => {
      logger.info(`[Discord:${this.id}] Reconnecting to Discord...`);
      void markChannelConnecting(this.id).catch(() => undefined);
    });

    this.client.on(Events.ShardReady, (shardId) => {
      logger.info(`[Discord:${this.id}] Shard ready: ${shardId}`);
      void markChannelReady(this.id).catch(() => undefined);
    });

    this.client.on(Events.ShardResume, (shardId, replayedEvents) => {
      logger.info(`[Discord:${this.id}] Shard resumed: ${shardId}, replayedEvents=${replayedEvents}`);
      void markChannelReady(this.id).catch(() => undefined);
    });

    this.client.on(Events.ShardDisconnect, (closeEvent, shardId) => {
      logger.warn(
        `[Discord:${this.id}] Shard disconnected: shard=${shardId}, code=${closeEvent.code}, reason=${closeEvent.reason || "unknown"}`,
      );
      void markChannelDegraded(
        this.id,
        `Shard disconnected: code=${closeEvent.code}, reason=${closeEvent.reason || "unknown"}`,
      ).catch(() => undefined);
    });

    this.client.on(Events.ThreadCreate, async (thread) => {
      try {
        const meta = await buildThreadConversationMeta(thread);
        logger.info(`[Discord:${this.id}] ThreadCreate observed`, {
          threadId: thread.id,
          parentId: meta.parentId,
          starterMessageId: meta.starterMessageId,
          name: meta.threadName,
        });

        const admission = await this.context.route(scopeOf(thread.id, meta.parentId, thread.guildId));
        if (!admission) return;
        await this.context.emit(conversationCreateEvent({
          channelId: admission.channelId,
          provider: "discord",
          externalChatId: thread.id,
          externalMessageId: meta.starterMessageId ?? `thread:${thread.id}`,
          bindingKey: buildDiscordBindingKeyForChannel(thread.id),
          binding: {
            key: buildDiscordBindingKeyForChannel(thread.id),
            parentKey: meta.parentId ? buildDiscordBindingKeyForChannel(meta.parentId) : null,
          },
          conversation: {
            id: thread.id,
            parentId: meta.parentId,
            meta: {
              isThread: true,
              isDm: false,
              threadName: meta.threadName,
              channelName: meta.threadName,
              parentChannelName: "parent" in thread && thread.parent && "name" in thread.parent ? thread.parent.name ?? null : null,
              guildName: thread.guild?.name ?? null,
              archived: meta.archived,
              locked: meta.locked,
              autoArchiveDuration: meta.autoArchiveDuration,
            },
          },
          message: {
            parentMessageId: meta.starterMessageId,
            meta: {
              source: "thread_create",
            },
          },
          meta: {
            isThread: true,
            threadCreate: true,
            threadName: meta.threadName,
            channelName: meta.threadName,
            parentChannelName: "parent" in thread && thread.parent && "name" in thread.parent ? thread.parent.name ?? null : null,
            guildName: thread.guild?.name ?? null,
            parentId: meta.parentId,
          },
        }));
      } catch (error) {
        logger.error(`[Discord:${this.id}] Failed to inspect thread create:`, error);
      }
    });

    this.client.on(Events.InteractionCreate, async (interaction) => {
      const providerEvent = this.takeRawInboundEvent(interaction.id);
      if (interaction.isMessageComponent()) return this.reportComponentInteraction(interaction);
      if (!interaction.isChatInputCommand()) return;
      await this.handleCommandInteraction(interaction, providerEvent);
    });

    const onReaction = (type: "reaction.added" | "reaction.removed") => (reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser) => {
      if (user.id === this.client.user?.id) return;
      const { message, emoji } = reaction;
      this.report(reactionEvent(type, { scope: this.scopeAt(message.channelId, message.guildId), messageId: message.id, emoji, user }));
    };
    this.client.on(Events.MessageReactionAdd, onReaction("reaction.added"));
    this.client.on(Events.MessageReactionRemove, onReaction("reaction.removed"));

    this.client.on(Events.MessageDelete, (message) => {
      if (message.author && message.author.id === this.client.user?.id) return;
      this.report({ id: `message.deleted:${message.id}`, type: "message.deleted", scope: this.scopeAt(message.channelId, message.guildId), messageId: message.id, data: {} });
    });

    this.client.on(Events.GuildCreate, (guild) => {
      this.report({ id: `bot.added:${guild.id}:${guild.joinedTimestamp}`, type: "bot.added", scope: [guild.id], data: { guildName: guild.name } });
    });
    this.client.on(Events.GuildDelete, (guild) => {
      this.report({ id: `bot.removed:${guild.id}:${Date.now()}`, type: "bot.removed", scope: [guild.id], data: { guildName: guild.name } });
    });

    this.client.on(Events.GuildMemberAdd, (member) => this.reportMember("member.joined", member, member.joinedTimestamp ?? Date.now()));
    this.client.on(Events.GuildMemberRemove, (member) => this.reportMember("member.left", member, Date.now()));

    this.client.on(Events.MessageCreate, async (message: Message) => {
      const providerEvent = this.takeRawInboundEvent(message.id);
      const channelType = `${message.channel?.type ?? "unknown"}`;
      const isDM = message.channel?.isDMBased?.() ?? false;
      const isThread = message.channel?.isThread?.() ?? false;
      const parentConversationId = isThread && "parentId" in message.channel ? (message.channel.parentId ?? null) : null;
      let parentMessageId = message.reference?.messageId ?? null;

      if (isThread && !parentMessageId && "fetchStarterMessage" in message.channel) {
        const starter = await (message.channel as AnyThreadChannel & { fetchStarterMessage?: () => Promise<Message | null> })
          .fetchStarterMessage?.()
          .catch(() => null);
        parentMessageId = starter?.id ?? null;
      }

      logger.info(`[Discord:${this.id}] MessageCreate event observed:`, {
        messageId: message.id,
        authorId: message.author?.id,
        authorTag: message.author?.tag,
        authorBot: message.author?.bot,
        channelId: message.channelId,
        channelType,
        guildId: message.guildId || "DM",
        isDM,
        isThread,
        partial: message.partial,
        contentLength: message.content?.length ?? 0,
        attachments: message.attachments.size,
      });

      if (message.author.bot) {
        logger.info(`[Discord:${this.id}] Ignoring bot-authored message ${message.id}`);
        return;
      }

      const botUserId = message.client.user?.id;
      const channelName = "name" in message.channel ? message.channel.name ?? null : null;
      const parentChannelName =
        isThread && "parent" in message.channel && message.channel.parent && "name" in message.channel.parent
          ? message.channel.parent.name ?? null
          : null;
      const admission = await this.context.admit({
        scope: scopeOf(message.channelId, parentConversationId, message.guildId),
        direct: isDM,
        mentioned: Boolean(botUserId && message.mentions.users.has(botUserId)),
        names: {
          [message.channelId]: isDM ? message.author.globalName || message.author.username : channelName,
          ...(parentConversationId ? { [parentConversationId]: parentChannelName } : {}),
          ...(message.guildId ? { [message.guildId]: message.guild?.name } : {}),
        },
      });
      if (!admission) {
        logger.info(`[Discord:${this.id}] Ignoring message ${message.id}: nobody answers it`);
        return;
      }

      logger.info(`[Discord:${this.id}] ← Message received:`, {
        author: `${message.author.tag} (${message.author.id})`,
        channelId: message.channelId,
        guildId: message.guildId || "DM",
        channelType,
        bindingKey: buildDiscordBindingKey(message),
        content: message.content.slice(0, 100) + (message.content.length > 100 ? "..." : ""),
        attachments: message.attachments.size,
      });

      if (admission.chat && "sendTyping" in message.channel) {
        await message.channel.sendTyping().catch((error) => {
          logger.warn(`[Discord:${this.id}] Failed to send typing indicator:`, error);
        });
      }

      const cleanedContent = resolveMentions(message);
      const content: ContentBlock[] = [{ type: "text", text: cleanedContent }];
      const channelCommand = resolveChannelCommand(cleanedContent);
      const sourceChannel = buildDiscordSourceChannel({
        isDM,
        senderName: message.author.username,
        senderId: message.author.id,
        guildName: message.guild?.name ?? null,
        channelName,
        parentChannelName,
        threadName: channelName,
        fallbackId: message.channelId,
      });

      const bindingKey = buildDiscordBindingKey(message);
      const inboundEventBase = {
        eventId: randomUUID(),
        timestamp: Date.now(),
        channelId: admission.channelId,
        provider: "discord" as const,
        externalChatId: message.channelId,
        externalMessageId: message.id,
        bindingKey,
        binding: {
          key: bindingKey,
          parentKey: parentConversationId ? buildDiscordBindingKeyForChannel(parentConversationId) : null,
        },
        conversation: {
          id: message.channelId,
          parentId: parentConversationId,
          meta: {
            guildId: message.guildId ?? null,
            channelType,
            isDm: isDM,
            isThread,
            threadName: channelName,
            channelName,
            parentChannelName,
            guildName: message.guild?.name ?? null,
            sourceChannel,
          },
        },
        message: {
          parentMessageId,
          meta: {
            discordMessageType: message.type,
            reference: message.reference
              ? {
                  messageId: message.reference.messageId ?? null,
                  channelId: message.reference.channelId ?? null,
                  guildId: message.reference.guildId ?? null,
                }
              : null,
            attachments: message.attachments.map((attachment) => ({
              id: attachment.id,
              name: attachment.name,
              contentType: attachment.contentType,
              size: attachment.size,
              url: attachment.url,
            })),
          },
        },
        sender: {
          id: message.author.id,
          name: message.author.username,
        },
        content,
        providerEvent,
        meta: {
          guildId: message.guildId ?? null,
          channelId: message.channelId,
          channelType,
          isDm: isDM,
          isThread,
          threadParentId: parentConversationId,
          channelName,
          parentChannelName,
          guildName: message.guild?.name ?? null,
          sourceChannel,
        },
      };
      const inboundEventBaseWithType = channelCommand
        ? { ...inboundEventBase, eventType: "channel_command" as const, command: channelCommand }
        : { ...inboundEventBase, eventType: "message_create" as const };
      const mediaBlocks = admission.chat ? await this.buildInboundMediaBlocks(message, inboundEventBaseWithType as GatewayInboundEvent) : [];
      const inboundEvent: GatewayInboundEvent = {
        ...inboundEventBaseWithType,
        content: [...inboundEventBase.content, ...mediaBlocks],
      };

      if (channelCommand) {
        logger.info(`[Discord:${this.id}] → Publishing command event ${inboundEvent.eventId.slice(0, 8)}`, {
          externalChatId: inboundEvent.externalChatId,
          externalMessageId: inboundEvent.externalMessageId,
          command: channelCommand.name,
        });
        await this.context.emit(inboundEvent);
        return;
      }

      logger.info(`[Discord:${this.id}] → Publishing inbound event ${inboundEvent.eventId.slice(0, 8)}`, {
        externalChatId: inboundEvent.externalChatId,
        externalMessageId: inboundEvent.externalMessageId,
        bindingKey: inboundEvent.bindingKey,
        blockTypes: inboundEvent.content.map((block) => block.type).join(","),
      });
      await this.context.emit(inboundEvent);
      logger.info(`[Discord:${this.id}] ✓ Inbound event published ${inboundEvent.eventId.slice(0, 8)}`);
    });
  }

  private report(event: ListenerEvent) {
    void this.context.event(event).catch((error) => logger.warn(`[Discord:${this.id}] Failed to report ${event.type}:`, error));
  }

  private scopeAt(channelId: string, guildId: string | null) {
    const channel = this.client.channels.cache.get(channelId);
    return scopeOf(channelId, channel?.isThread() ? channel.parentId : null, guildId);
  }

  /** Discord fails the click unless answered within 3 seconds, so it is acknowledged before anything else. */
  private async reportComponentInteraction(interaction: MessageComponentInteraction) {
    await interaction.deferUpdate().catch((error) => logger.warn(`[Discord:${this.id}] Failed to acknowledge component interaction:`, error));
    this.report({
      id: `interaction:${interaction.id}`,
      type: "interaction",
      scope: this.scopeAt(interaction.channelId, interaction.guildId),
      messageId: interaction.message.id,
      actor: { id: interaction.user.id, name: interaction.user.username },
      data: {
        customId: interaction.customId,
        componentType: interaction.isButton() ? "button" : "select",
        values: interaction.isAnySelectMenu() ? interaction.values : [],
      },
    });
  }

  private reportMember(type: "member.joined" | "member.left", member: GuildMember | PartialGuildMember, at: number) {
    if (member.id === this.client.user?.id) return;
    this.report({
      id: `${type}:${member.guild.id}:${member.id}:${at}`,
      type,
      scope: [member.guild.id],
      actor: { id: member.id, name: member.user.username },
      data: { bot: member.user.bot },
    });
  }

  private async buildInboundMediaBlocks(message: Message, event: GatewayInboundEvent): Promise<ContentBlock[]> {
    if (message.attachments.size === 0) return [];

    const images: InboundDownloadedImage[] = [];
    const files: InboundDownloadedFile[] = [];
    const blocks: ContentBlock[] = [];
    let imageSeen = 0;
    let fileSeen = 0;

    for (const attachment of message.attachments.values()) {
      const sourceUrl = attachment.url || attachment.proxyURL;
      if (!sourceUrl) continue;
      const kind = classifyAttachmentKind({
        contentType: attachment.contentType,
        filename: attachment.name,
        url: sourceUrl,
        preferImageWhenUnknown: false,
      });
      const label = kind === "image" ? "image" : "file";
      const maxBytes = kind === "image" ? DISCORD_INBOUND_IMAGE_MAX_BYTES : DISCORD_INBOUND_FILE_MAX_BYTES;

      if (kind === "image") {
        imageSeen += 1;
        if (imageSeen > DISCORD_INBOUND_IMAGE_MAX_COUNT) {
          blocks.push({ type: "text", text: "[Image skipped: too many images]", _meta: { source: "discord", originalUrl: sourceUrl } });
          continue;
        }
      } else {
        fileSeen += 1;
        if (fileSeen > DISCORD_INBOUND_FILE_MAX_COUNT) {
          blocks.push({ type: "text", text: "[File skipped: too many files]", _meta: { source: "discord", originalUrl: sourceUrl } });
          continue;
        }
      }

      try {
        const downloaded = await downloadInboundUrl({
          url: sourceUrl,
          maxBytes,
          label: `discord:${this.id}:${label}`,
          allowedHosts: DISCORD_DOWNLOAD_ALLOWED_HOST_SUFFIXES,
          timeoutMs: DISCORD_DOWNLOAD_TIMEOUT_MS,
        });
        if (kind === "image") {
          const mediaType = ensureImageMediaType(downloaded.buffer, attachment.contentType ?? downloaded.mediaType);
          images.push({
            id: `image-${images.length}`,
            buffer: downloaded.buffer,
            mediaType,
            filename: sanitizeFilename(attachment.name, `discord-image-${images.length + 1}.${imageExtensionFromMimeType(mediaType)}`),
            originalUrl: sourceUrl,
          });
        } else {
          const name = sanitizeFilename(attachment.name, `discord-file-${files.length + 1}`);
          files.push({
            id: `file-${files.length}`,
            buffer: downloaded.buffer,
            mediaType: attachment.contentType ?? downloaded.mediaType,
            name,
            relativePath: name,
            originalUrl: sourceUrl,
          });
        }
        logger.info(`[Discord:${this.id}] Attachment queued for ingest: ${attachment.name || "unnamed"} (${attachment.contentType || kind})`);
      } catch (error) {
        logger.warn(`[Discord:${this.id}] attachment download failed`, { name: attachment.name, url: sourceUrl, error });
        blocks.push({
          type: "text",
          text: kind === "image" ? "[Image unavailable]" : `[Attachment unavailable: ${sanitizeFilename(attachment.name, "file")}]`,
          _meta: { source: "discord", originalUrl: sourceUrl, reason: "download_failed" },
        });
      }
    }

    if (images.length === 0 && files.length === 0) return blocks;
    const ingested = await ingestInboundMedia({
      event,
      source: "discord",
      images,
      files,
      label: `discord:${this.id}`,
    });
    return [...blocks, ...ingested.blocks];
  }

  private async registerNativeCommands() {
    if (!this.client.application) {
      logger.warn(`[Discord:${this.id}] Application unavailable; native command registration skipped`);
      return;
    }

    await this.client.application.commands.set(GATEWAY_CHANNEL_COMMAND_SPECS.map((command) => ({
      name: command.name,
      description: command.description,
    })));
    logger.info(`[Discord:${this.id}] Native commands registered: ${GATEWAY_CHANNEL_COMMAND_SPECS.map((command) => command.slash).join(", ")}`);
  }

  private async handleCommandInteraction(interaction: CommandInteraction, providerEvent: unknown) {
    const command = resolveChannelCommand(`/${interaction.commandName}`);
    if (!command) return;

    const channelId = interaction.channelId;
    const channel = interaction.channel;
    const isDM = channel?.isDMBased?.() ?? !interaction.guildId;
    const isThread = channel?.isThread?.() ?? false;
    const parentConversationId = isThread && channel && "parentId" in channel ? (channel.parentId ?? null) : null;
    const channelName = channel && "name" in channel ? channel.name ?? null : null;
    const parentChannelName =
      isThread && channel && "parent" in channel && channel.parent && "name" in channel.parent
        ? channel.parent.name ?? null
        : null;
    const sourceChannel = buildDiscordSourceChannel({
      isDM,
      senderName: interaction.user.username,
      senderId: interaction.user.id,
      guildName: interaction.guild?.name ?? null,
      channelName,
      parentChannelName,
      threadName: channelName,
      fallbackId: channelId,
    });

    const admission = await this.context.route(scopeOf(channelId, parentConversationId, interaction.guildId));
    if (!admission) return;
    if (!admission.chat) {
      await interaction.reply({ content: "This bot takes no commands here.", ephemeral: true }).catch(() => undefined);
      return;
    }

    if (!interaction.deferred && !interaction.replied) {
      await interaction.reply({ content: "Command received.", ephemeral: true }).catch((error) => {
        logger.warn(`[Discord:${this.id}] Failed to acknowledge command interaction:`, error);
      });
    }

    const inboundEvent: GatewayInboundEvent = {
      eventId: randomUUID(),
      timestamp: Date.now(),
      eventType: "channel_command",
      channelId: admission.channelId,
      provider: "discord",
      externalChatId: channelId,
      externalMessageId: `${DISCORD_NATIVE_COMMAND_MESSAGE_PREFIX}${interaction.id}`,
      bindingKey: buildDiscordBindingKeyForChannel(channelId),
      binding: {
        key: buildDiscordBindingKeyForChannel(channelId),
        parentKey: parentConversationId ? buildDiscordBindingKeyForChannel(parentConversationId) : null,
      },
      command,
      conversation: {
        id: channelId,
        parentId: parentConversationId,
        meta: {
          guildId: interaction.guildId ?? null,
          channelType: channel ? `${channel.type}` : "unknown",
          isDm: isDM,
          isThread,
          threadName: channelName,
          channelName,
          parentChannelName,
          guildName: interaction.guild?.name ?? null,
          sourceChannel,
        },
      },
      message: {
        parentMessageId: null,
        meta: {
          interactionId: interaction.id,
          commandName: interaction.commandName,
          source: "discord_native_command",
        },
      },
      sender: {
        id: interaction.user.id,
        name: interaction.user.username,
      },
      content: [{ type: "text", text: `/${interaction.commandName}` }],
      providerEvent,
      meta: {
        guildId: interaction.guildId ?? null,
        channelId,
        channelType: channel ? `${channel.type}` : "unknown",
        isDm: isDM,
        isThread,
        threadParentId: parentConversationId,
        channelName,
        parentChannelName,
        guildName: interaction.guild?.name ?? null,
        sourceChannel,
        commandSource: "native",
      },
    };

    logger.info(`[Discord:${this.id}] → Publishing native command event ${inboundEvent.eventId.slice(0, 8)}`, {
      externalChatId: inboundEvent.externalChatId,
      externalMessageId: inboundEvent.externalMessageId,
      command: command.name,
    });
    await this.context.emit(inboundEvent);
  }

  public async deliver(cmd: PlannedGatewayOutboundCommand, admission: Admission) {
    logger.info(`[Discord:${this.id}] → Sending message to ${cmd.externalChatId}:`, {
      contentPreview: cmd.content.map((c: { type: string; text?: string }) => (c.type === "text" ? c.text?.slice(0, 30) : c.type)).join(", "),
      replyTo: cmd.replyToExternalMessageId?.slice(0, 8) || "none",
      sessionMessageId: cmd.sessionMessageId ?? "none",
    });

    try {
      const channel = await this.client.channels.fetch(cmd.externalChatId);
      if (!channel) {
        logger.error(`[Discord:${this.id}] Channel not found: ${cmd.externalChatId}`);
        return { success: false as const, error: `Channel not found: ${cmd.externalChatId}` };
      }
      if (!channel.isTextBased()) {
        logger.error(`[Discord:${this.id}] Channel is not text-based: ${cmd.externalChatId}`);
        return { success: false as const, error: `Channel is not text-based: ${cmd.externalChatId}` };
      }

      const channelConfig = admission.config as DiscordChannelConfig | null;
      const plan = cmd.deliveryPlan?.adapter === "discord"
        ? cmd.deliveryPlan
        : await buildDiscordDeliveryPlan(cmd, channelConfig);
      const files = plan.files;
      const textChannel = channel as TextBasedChannel;
      const hasRenderableContent = Boolean(plan.primaryText.trim()) || files.length > 0;

      if (plan.mode === "upsert" && !hasRenderableContent) {
        logger.info(`[Discord:${this.id}] Skipping empty rich_status update`, {
          commandId: cmd.commandId,
          sessionMessageId: cmd.sessionMessageId ?? "none",
        });
        return { success: true as const };
      }

      const turnAnchorMessageId = plan.turnAnchorMessageId?.trim() || "";
      const cachedTurnMessageId = turnAnchorMessageId
        ? await getTurnMessageExternalRef(this.id, turnAnchorMessageId).catch(() => null)
        : null;
      const editTargetMessageId = plan.preferredEditExternalMessageId?.trim().length
        ? plan.preferredEditExternalMessageId
        : (cachedTurnMessageId ?? undefined);

      if (!plan.primaryText && files.length === 0) {
        logger.info(`[Discord:${this.id}] Skipping empty outbound message`, {
          commandId: cmd.commandId,
          renderMode: plan.mode,
          source: typeof cmd.meta?.source === "string" ? cmd.meta.source : "unknown",
          sessionMessageId: cmd.sessionMessageId ?? "none",
        });
        return { success: true as const };
      }

      if (editTargetMessageId && "messages" in textChannel && plan.primaryText) {
        const target = await textChannel.messages.fetch(editTargetMessageId).catch(() => null);
        if (target) {
          await target.edit({ content: plan.primaryText, allowedMentions: DISCORD_ALLOWED_MENTIONS });
          if (turnAnchorMessageId) {
            await setTurnMessageExternalRef(this.id, turnAnchorMessageId, target.id).catch((error) => logger.error("[Discord] failed to persist edited turn message ref", { channelId: this.id, turnAnchorMessageId, externalMessageId: target.id, error }));
          }

          if (plan.continuationChunks.length > 0) {
            let previousMessageId = target.id;
            for (const chunk of plan.continuationChunks) {
              const continuationOptions: MessageCreateOptions = {
                content: chunk,
                files: [],
                allowedMentions: DISCORD_ALLOWED_MENTIONS,
                reply: { messageReference: previousMessageId },
              };
              const continuation = (await (textChannel as Extract<typeof textChannel, { send: (options: MessageCreateOptions) => Promise<unknown> }>).send(continuationOptions)) as { id: string };
              previousMessageId = continuation.id;
            }
          }

          logger.info(`[Discord:${this.id}] ✓ Message edited successfully: ${target.id}`);
          return { success: true as const, externalMessageId: target.id };
        }
      }

      if (!("send" in textChannel)) {
        logger.error(`[Discord:${this.id}] Channel ${cmd.externalChatId} does not support sending messages`);
        return { success: false as const, error: "Channel does not support sending messages" };
      }

      const messageOptions: MessageCreateOptions = { content: plan.primaryText, files, allowedMentions: DISCORD_ALLOWED_MENTIONS };
      if (plan.replyToExternalMessageId && !plan.replyToExternalMessageId.startsWith(DISCORD_NATIVE_COMMAND_MESSAGE_PREFIX)) {
        messageOptions.reply = { messageReference: plan.replyToExternalMessageId };
      }

      const sendableChannel = textChannel as Extract<typeof textChannel, { send: (options: MessageCreateOptions) => Promise<unknown> }>;
      const sentMsg = (await sendableChannel.send(messageOptions)) as { id: string };
      if (turnAnchorMessageId) {
        await setTurnMessageExternalRef(this.id, turnAnchorMessageId, sentMsg.id).catch((error) => logger.error("[Discord] failed to persist sent turn message ref", { channelId: this.id, turnAnchorMessageId, externalMessageId: sentMsg.id, error }));
      }

      let previousMessageId = sentMsg.id;
      for (const chunk of plan.continuationChunks) {
        const continuationOptions: MessageCreateOptions = {
          content: chunk,
          files: [],
          allowedMentions: DISCORD_ALLOWED_MENTIONS,
          reply: { messageReference: previousMessageId },
        };
        const continuation = (await sendableChannel.send(continuationOptions)) as { id: string };
        previousMessageId = continuation.id;
      }

      logger.info(`[Discord:${this.id}] ✓ Message sent successfully: ${sentMsg.id}`);
      return { success: true as const, externalMessageId: sentMsg.id };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`[Discord:${this.id}] ✗ Failed to send message:`, errorMessage);
      if (error instanceof Error && error.stack) {
        logger.error(`[Discord:${this.id}] Stack trace:`, error.stack.split("\n").slice(0, 3).join("\n"));
      }
      return { success: false as const, error: errorMessage };
    }
  }

  public destroy() {
    logger.info(`[Discord:${this.id}] Destroying Discord client...`);
    this.client.destroy();
    logger.info(`[Discord:${this.id}] Discord client destroyed`);
  }
}
