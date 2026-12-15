import { randomUUID } from "node:crypto";
import { WebSocket, type RawData } from "ws";
import * as z from "zod";
import { toSpeechSegments, type VoiceCallAgentStatus, type VoiceCallContextItem, type VoiceCallErrorCode, type VoiceCallServerMessage } from "@cohub/protocol";
import { createLogger } from "@cohub/infra/logging";
import { authenticateRealtimeToken, openVoiceCall, readVoiceCallTurn, recordVoiceCallTurn, submitInternalSessionPrompt, VoiceCallApiError } from "../api-client.js";
import { gatewayConfig } from "../config.js";
import { redisCommandClient } from "../redis.js";
import { followTurn, type WatchedTurn } from "../turn-watch.js";
import { VoiceCallRounds } from "./rounds.js";
import { AGENT_STARTED, AGENT_TOOLS, AgentTasks } from "./agent-tools.js";
import { SeeduplexSession, type SeeduplexUsage } from "./seeduplex.js";

const logger = createLogger({ serviceName: "cohub-gateway" });

const START_TIMEOUT_MS = 15_000;
const MAX_CALL_MS = 30 * 60_000;
const IDLE_MS = 5 * 60_000;
const CLAIM_TTL_SECONDS = 20;
const CLAIM_CHECK_MS = 5_000;
const RECORD_RETRY_DELAYS_MS = [1_000, 3_000];
const PROVIDER = "volcengine";
const MODEL = "seeduplex";
const SUBMIT_TIMEOUT_MS = 10_000;

const agentStatus = (turn: WatchedTurn): VoiceCallAgentStatus =>
  turn.status === "completed" ? "completed" : turn.status === "failed" ? "failed" : "stopped";

const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), token: z.string().min(1), spaceId: z.uuid(), sessionId: z.uuid() }),
  z.object({ type: z.literal("mute"), muted: z.boolean() }),
  z.object({ type: z.literal("end") }),
]);

const claimKey = (userId: string) => `voice-call:user:${userId}`;

const addUsage = (total: SeeduplexUsage, usage: SeeduplexUsage) => {
  for (const key of Object.keys(total) as Array<keyof SeeduplexUsage>) total[key] += usage[key];
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetries = async <T>(attempt: () => Promise<T>): Promise<T> => {
  for (const delay of RECORD_RETRY_DELAYS_MS) {
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof VoiceCallApiError && error.status < 500) throw error;
      await sleep(delay);
    }
  }
  return attempt();
};

const apiErrorCode = (error: unknown): VoiceCallErrorCode =>
  error instanceof VoiceCallApiError ? (error.status === 403 ? "forbidden" : error.status === 404 ? "not_found" : "unavailable") : "unavailable";

export const handleVoiceCallConnection = (socket: WebSocket) => {
  const callId = randomUUID();
  const startedAt = Date.now();
  const usage: SeeduplexUsage = { inputText: 0, inputAudio: 0, inputCached: 0, outputText: 0, outputAudio: 0 };
  const timers: NodeJS.Timeout[] = [];
  const tasks = new Set<() => void>();
  let call: { userId: string; spaceId: string; sessionId: string } | null = null;
  let provider: SeeduplexSession | null = null;
  let rounds: VoiceCallRounds | null = null;
  let ending: Promise<void> | null = null;
  let started = false;
  let ready = false;
  let muted = false;
  let idleTimer: NodeJS.Timeout | undefined;
  const keepAlive = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (tasks.size) keepAlive();
      else void end({ code: "idle", message: "The call ended after a long silence" });
    }, IDLE_MS);
  };

  const send = (message: VoiceCallServerMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const end = (error?: { code: VoiceCallErrorCode; message: string }) => {
    ending ??= (async () => {
      for (const timer of timers) clearTimeout(timer);
      clearTimeout(idleTimer);
      for (const stop of tasks) stop();
      tasks.clear();
      if (error) send({ type: "error", ...error });
      const recording = rounds?.end();
      send({ type: "ended" });
      socket.close(1000);
      await Promise.all([provider?.close(), recording]);
      if (call) {
        await redisCommandClient.eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0",
          1,
          claimKey(call.userId),
          callId,
        ).catch(() => undefined);
        logger.info("[VoiceCall] ended", { callId, ...call, durationMs: Date.now() - startedAt, rounds: rounds?.recorded ?? 0, usage, reason: error?.code ?? "hangup" });
      }
    })().catch((cause) => {
      logger.warn("[VoiceCall] failed to end cleanly", { callId, error: cause instanceof Error ? cause.message : String(cause) });
      socket.terminate();
    });
    return ending;
  };

  const start = async (input: { token: string; spaceId: string; sessionId: string }) => {
    const { apiKey, url, model, voice } = gatewayConfig.volcVoiceCall;
    if (!apiKey) return end({ code: "unavailable", message: "Voice calls are not configured" });
    const auth = await authenticateRealtimeToken({ token: input.token });
    if (!auth.ok) return end({ code: "unauthorized", message: auth.error.message });
    const target = { userId: auth.user.uuid, spaceId: input.spaceId, sessionId: input.sessionId };
    let context: VoiceCallContextItem[];
    let delegate: boolean;
    try {
      ({ context, delegate } = await openVoiceCall(target));
    } catch (error) {
      return end({ code: apiErrorCode(error), message: error instanceof Error ? error.message : "Voice call is unavailable" });
    }
    if (ending) return;
    call = target;
    await redisCommandClient.set(claimKey(target.userId), callId, "EX", CLAIM_TTL_SECONDS);
    if (ending) return;
    const keepClaim = setInterval(() => {
      void redisCommandClient.get(claimKey(target.userId)).then(async (owner) => {
        if (owner !== callId) await end({ code: "replaced", message: "The call continued on another device" });
        else await redisCommandClient.expire(claimKey(target.userId), CLAIM_TTL_SECONDS);
      }).catch(() => undefined);
    }, CLAIM_CHECK_MS);
    timers.push(keepClaim, setTimeout(() => void end({ code: "time_limit", message: "The call reached its time limit" }), MAX_CALL_MS));

    const agentTasks = new AgentTasks();
    const announced = new Set<string>();
    const followAgent = (turnId: string, prompt: string) => {
      if (ending) return;
      agentTasks.start(turnId, prompt);
      send({ type: "agent", turnId, status: "running" });
      const read = (id: string) => readVoiceCallTurn({ ...target, turnId: id }).catch((error: unknown) => {
        if (error instanceof VoiceCallApiError && error.status < 500) return { id, status: "cancelled" };
        throw error;
      });
      const stop = followTurn(turnId, read, (turn) => {
        tasks.delete(stop);
        keepAlive();
        const status = agentStatus(turn);
        const speech = status === "completed" ? toSpeechSegments(turn.assistantText ?? "")[0] ?? "" : "";
        agentTasks.settle(turnId, status, speech);
        send({ type: "agent", turnId, status });
        if (!speech || announced.has(turn.id)) return;
        announced.add(turn.id);
        rounds?.speak(speech);
      });
      tasks.add(stop);
    };

    rounds = new VoiceCallRounds({
      send,
      audio: (pcm) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(pcm, { binary: true });
      },
      record: (round) => withRetries(() => recordVoiceCallTurn({
        ...target,
        clientMessageId: `${callId}:${round.itemId}`,
        userText: round.userText,
        assistantText: round.replyText,
        interrupted: round.interrupted,
        startedAt: round.startedAt.toISOString(),
        provider: PROVIDER,
        model: MODEL,
      })),
      onRecordError: (error) => logger.warn("[VoiceCall] failed to record round", { callId, error: error instanceof Error ? error.message : String(error) }),
      delegate: async ({ itemId, prompt }) => {
        if (!prompt) return { delegated: false, result: "Nothing was handed off: the request was empty." };
        try {
          const { turnId } = await submitInternalSessionPrompt({
            ...target,
            authToken: input.token,
            clientMessageId: `${callId}:${itemId}`,
            content: [{ type: "text", text: prompt }],
            source: "voice_call",
            signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
          });
          followAgent(turnId, prompt);
          return { delegated: true, result: AGENT_STARTED };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          logger.warn("[VoiceCall] failed to hand off to the agent", { callId, error: message });
          return { delegated: false, result: `The agent could not start: ${message}` };
        }
      },
      callTool: (name) => agentTasks.answer(name),
      returnToolResult: (toolCallId, text) => provider?.returnToolResult(toolCallId, text),
      speak: (text) => provider?.speak(text),
    });
    const tools = delegate ? AGENT_TOOLS : [];
    provider = new SeeduplexSession({ url, apiKey, connectId: callId, model, voice, tools, context }, (event) => {
      if (event.type === "ready") {
        ready = true;
        keepAlive();
        return send({ type: "ready" });
      }
      if (event.type === "user.started") keepAlive();
      if (event.type === "usage") return addUsage(usage, event.usage);
      if (event.type === "error") {
        logger.warn("[VoiceCall] provider error", { callId, code: event.code, message: event.message });
        return void end({ code: "unavailable", message: "Voice call was interrupted. Try again." });
      }
      if (event.type === "closed") return void end();
      rounds?.handle(event);
    });
    provider.setMuted(muted);
  };

  timers.push(setTimeout(() => {
    if (!ready) void end({ code: "unavailable", message: "Voice call could not connect. Try again." });
  }, START_TIMEOUT_MS));

  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (ending) return;
    if (isBinary) {
      provider?.appendAudio(Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));
      return;
    }
    let message: z.infer<typeof clientMessageSchema>;
    try {
      message = clientMessageSchema.parse(JSON.parse(data.toString()));
    } catch {
      void end({ code: "bad_request", message: "Invalid voice call message" });
      return;
    }
    if (message.type === "start") {
      if (started) return;
      started = true;
      start(message).catch((error) => {
        logger.warn("[VoiceCall] failed to start", { callId, error: error instanceof Error ? error.message : String(error) });
        void end({ code: "unavailable", message: "Voice call is unavailable. Try again." });
      });
      return;
    }
    if (message.type === "mute") {
      muted = message.muted;
      provider?.setMuted(muted);
    } else void end();
  });
  socket.on("close", () => void end());
  socket.on("error", () => void end());
};
