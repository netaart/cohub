import os from "node:os";
import { GATEWAY_NODES_KEY, gatewayNodeListenersKey, type GatewayListenerTask } from "@cohub/protocol/gateway";
import type { ChannelConnectorId } from "@cohub/protocol";
import { redisCommandClient } from "../redis.js";
import { DingTalkListener } from "../providers/dingtalk/index.js";
import { DiscordListener } from "../providers/discord/index.js";
import { FeishuListener } from "../providers/feishu/index.js";
import { WeChatListener } from "../providers/wechat/index.js";
import { QQListener } from "../providers/qq/index.js";
import { mailListener } from "../providers/feishu/mail.js";
import { githubListener } from "../providers/github.js";
import { SlackListener } from "../providers/slack/index.js";
import { TelegramListener } from "../providers/telegram/index.js";
import type { ConnectorListener, ListenerFactory } from "../providers/base.js";
import { createLogger } from "@cohub/infra/logging";
import { createListenerContext, forgetListener } from "../listener-host.js";
import { requestListenerSignIn } from "../api-client.js";
import {
  markChannelConnecting,
  markChannelError,
  markChannelStopped,
} from "../channel-health.js";


const logger = createLogger({ serviceName: "cohub-gateway" });
const GATEWAY_NODE_TTL_MS = 15_000;
const START_CONCURRENCY = 16;

// One listener per connector the protocol says the gateway listens on (CONNECTOR_CHANNELS).
// Lifecycle health (connecting/start-error/stopped) is automatic; a listener reports ready/error itself when it can tell.
const listenerFactories: Record<ChannelConnectorId, ListenerFactory> = {
  dingtalk_bot: (context) => new DingTalkListener(context),
  discord_bot: (context) => new DiscordListener(context),
  feishu_bot: (context) => new FeishuListener(context),
  wechat: (context) => new WeChatListener(context),
  qq_bot: (context) => new QQListener(context),
  feishu: mailListener,
  github: githubListener,
  slack_bot: (context) => new SlackListener(context),
  telegram_bot: (context) => new TelegramListener(context),
};

type GatewayManagerOptions = {
  onStaleNodesPruned?: (nodeIds: string[]) => boolean | Promise<boolean>;
};

export class GatewayManager {
  public readonly nodeId: string;
  public started = false;
  private heartbeatInterval?: ReturnType<typeof setInterval>;
  private syncInterval?: ReturnType<typeof setInterval>;
  private readonly onStaleNodesPruned?: GatewayManagerOptions["onStaleNodesPruned"];
  private syncInFlight = false;

  private listeners = new Map<string, { rev: number; channels?: string; listener: ConnectorListener }>();

  constructor(options: GatewayManagerOptions = {}) {
    // 优先使用 k8s 的 pod name (如 gateway-0)，回退到 hostname，再回退到随机生成的 id
    this.nodeId = process.env.POD_NAME || os.hostname() || `gw-${Math.random().toString(36).slice(2, 8)}`;
    this.onStaleNodesPruned = options.onStaleNodesPruned;
  }

  public async start() {
    logger.info(`[Manager] Starting Gateway Node: ${this.nodeId}`);

    // 1. 立即注册并开启心跳
    logger.info("[Manager] Sending initial heartbeat...");
    await this.registerNode();
    logger.info("[Manager] Initial heartbeat sent, starting heartbeat loop (interval: 5s)");
    this.heartbeatInterval = setInterval(() => this.registerNode(), 5000);

    // 2. 立即全量同步一次，并开启定时同步
    logger.info("[Manager] Performing initial task sync...");
    await this.syncTasks();
    logger.info("[Manager] Initial sync complete, starting sync loop (interval: 10s)");
    this.syncInterval = setInterval(() => this.syncTasks(), 10000);

    logger.info(`[Manager] Gateway Node ${this.nodeId} started successfully`);
    this.started = true;
  }

  public async stop() {
    logger.info(`[Manager] Stopping Gateway Node: ${this.nodeId}`);
    logger.info(`[Manager] Active listeners to stop: ${this.listeners.size}`);

    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      logger.info("[Manager] Heartbeat loop stopped");
    }
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      logger.info("[Manager] Sync loop stopped");
    }

    for (const [connectionId, { listener }] of this.listeners) {
      try {
        listener.destroy();
      } catch (err) {
        logger.error(`[Manager] Error destroying listener for ${connectionId}:`, err);
      }
    }
    this.listeners.clear();

    logger.info("[Manager] Leaving task assignments intact for stable restart handoff");

    logger.info(`[Manager] Node ${this.nodeId} stopped`);
  }

  private async registerNode() {
    try {
      const now = Date.now();
      const staleBefore = now - GATEWAY_NODE_TTL_MS;
      // 使用 ZSET 记录节点和它的最后心跳时间 (用于 API 剔除死节点)
      const staleNodeIds = await redisCommandClient.zrangebyscore(GATEWAY_NODES_KEY, 0, staleBefore);
      await redisCommandClient
        .multi()
        .zadd(GATEWAY_NODES_KEY, String(now), this.nodeId)
        .zremrangebyscore(GATEWAY_NODES_KEY, 0, staleBefore)
        .exec();

      const prunedStaleNodeIds = staleNodeIds.filter((nodeId) => nodeId !== this.nodeId);
      if (prunedStaleNodeIds.length > 0) {
        logger.warn("[Manager] Pruned stale gateway nodes", { nodeIds: prunedStaleNodeIds });
        const reconciled = await this.onStaleNodesPruned?.(prunedStaleNodeIds);
        if (reconciled) {
          await redisCommandClient.del(...prunedStaleNodeIds.map(gatewayNodeListenersKey));
        }
      }
    } catch (error) {
      logger.error("[Manager] Failed to send heartbeat:", error);
    }
  }

  /** Follows this node's assignments: starts listeners, restarts those signed in again, stops the rest. */
  private async syncTasks() {
    if (this.syncInFlight) {
      logger.debug("[Manager] Skipping overlapping task sync");
      return;
    }

    this.syncInFlight = true;
    try {
      const assigned = await redisCommandClient.hgetall(gatewayNodeListenersKey(this.nodeId));
      for (const connectionId of [...this.listeners.keys()]) {
        if (!(connectionId in assigned)) await this.stopListener(connectionId);
      }
      const tasks = Object.entries(assigned).flatMap(([connectionId, raw]) => {
        try {
          return [{ connectionId, task: JSON.parse(raw) as GatewayListenerTask }];
        } catch {
          logger.error(`[Manager] Unreadable listener task for connection ${connectionId}, skipping`);
          return [];
        }
      });
      for (const { connectionId, task } of tasks) {
        const active = this.listeners.get(connectionId);
        if (active?.rev !== task.rev || active.channels === task.channels) continue;
        active.channels = task.channels;
        forgetListener(connectionId);
        active.listener.channelsChanged?.();
      }
      const due = tasks.filter(({ connectionId, task }) => this.listeners.get(connectionId)?.rev !== task.rev);
      // A cold node starts every listener at once; each asks the API for its sign-in.
      for (let index = 0; index < due.length; index += START_CONCURRENCY) {
        await Promise.all(due.slice(index, index + START_CONCURRENCY).map(async ({ connectionId, task }) => {
          if (this.listeners.has(connectionId)) await this.stopListener(connectionId);
          await this.startListener(connectionId, task);
        }));
      }
    } catch (error) {
      logger.error("[Manager] Failed to sync tasks:", error);
    } finally {
      this.syncInFlight = false;
    }
  }

  private async startListener(connectionId: string, task: GatewayListenerTask) {
    logger.info(`[Manager] Starting ${task.connector} listener for connection ${connectionId}`);
    await markChannelConnecting(connectionId, this.nodeId, task.userId).catch(() => undefined);
    try {
      const factory = listenerFactories[task.connector];
      if (!factory) throw new Error(`No listener for connector ${task.connector}`);
      const signIn = task.connector === "github" || task.connector === "feishu" ? { credentials: {} } : await requestListenerSignIn(connectionId);
      this.listeners.set(connectionId, { rev: task.rev, channels: task.channels, listener: factory(createListenerContext(connectionId, task, signIn.credentials)) });
    } catch (error) {
      // Left out of the map, so the next sync tries again.
      logger.error(`[Manager] Error starting listener for ${connectionId}:`, error);
      void markChannelError(connectionId, error, { nodeId: this.nodeId }).catch(() => undefined);
    }
  }

  private async stopListener(connectionId: string) {
    logger.info(`[Manager] Stopping listener for ${connectionId}`);
    const running = this.listeners.get(connectionId);
    this.listeners.delete(connectionId);
    try {
      running?.listener.destroy();
    } catch (error) {
      logger.error(`[Manager] Error destroying listener for ${connectionId}:`, error);
    }
    forgetListener(connectionId);
    await markChannelStopped(connectionId).catch(() => undefined);
  }

  public getListener(connectionId: string, rev?: number) {
    const active = this.listeners.get(connectionId);
    return rev === undefined || active?.rev === rev ? active?.listener : undefined;
  }

  public getActiveConnectionIds(): string[] {
    return [...this.listeners.keys()];
  }
}
