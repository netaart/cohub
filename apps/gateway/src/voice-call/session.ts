import { randomUUID } from "node:crypto";
import { WebSocket, type RawData } from "ws";
import * as z from "zod";
import {
  toSpeechSegments,
  VOICE_CALL_LIMITS,
  VOICE_CALL_VOICES,
  type VoiceCallAgentStatus,
  type VoiceCallErrorCode,
  type VoiceCallServerMessage,
} from "@cohub/protocol";
import { createLogger } from "@cohub/infra/logging";
import {
  authenticateRealtimeToken,
  openVoiceCall,
  readVoiceCallTurn,
  recordVoiceCallTurn,
  reportVoiceCallUsage,
  submitInternalSessionPrompt,
  VoiceCallApiError,
  type VoiceCallGrant,
} from "../api-client.js";
import { gatewayConfig } from "../config.js";
import { redisCommandClient } from "../redis.js";
import { followTurn, type WatchedTurn } from "../turn-watch.js";
import { VoiceCallRounds } from "./rounds.js";
import { AGENT_STARTED, AGENT_TOOLS, AgentTasks, CHECK_AGENT } from "./agent-tools.js";
import { ClientTools, voiceCallToolsSchema } from "./client-tools.js";
import { SeeduplexSession, type SeeduplexUsage } from "./seeduplex.js";

const logger = createLogger({ serviceName: "cohub-gateway" });

const START_TIMEOUT_MS = 15_000;
const MAX_CALL_MS = 30 * 60_000;
const IDLE_MS = 5 * 60_000;
const CLAIM_TTL_SECONDS = 20;
const CLAIM_CHECK_MS = 5_000;
const RECORD_RETRY_DELAYS_MS = [1_000, 3_000];
const TOKEN_RENEW_LEAD_MS = 2 * 60_000;
const PROVIDER = "volcengine";
const MODEL = "seeduplex";
const SUBMIT_TIMEOUT_MS = 10_000;

const agentStatus = (turn: WatchedTurn): VoiceCallAgentStatus =>
  turn.status === "completed" ? "completed" : turn.status === "failed" ? "failed" : "stopped";

const contextSchema = z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(VOICE_CALL_LIMITS.contextText) }))
  .max(VOICE_CALL_LIMITS.contextItems)
  .refine((items) => items.every((item, index) => item.role === (index % 2 ? "assistant" : "user")) && items.length % 2 === 0, "context must be user/assistant pairs");

const startSchema = z.object({
  type: z.literal("start"),
  token: z.string().min(1),
  spaceId: z.uuid(),
  sessionId: z.uuid().optional(),
  instructions: z.string().trim().max(VOICE_CALL_LIMITS.instructions).optional(),
  voice: z.enum(VOICE_CALL_VOICES).optional(),
  context: contextSchema.optional(),
  tools: voiceCallToolsSchema.optional(),
}).refine((start) => !(start.sessionId && start.context?.length), "context is only for calls without a Session");

const clientMessageSchema = z.discriminatedUnion("type", [
  startSchema,
  z.object({ type: z.literal("mute"), muted: z.boolean() }),
  z.object({ type: z.literal("say"), text: z.string().trim().min(1).max(VOICE_CALL_LIMITS.say) }),
  z.object({ type: z.literal("tools"), tools: voiceCallToolsSchema }),
  z.object({ type: z.literal("tool.result"), callId: z.string().min(1).max(255), output: z.string() }),
  z.object({ type: z.literal("token"), token: z.string().min(1) }),
  z.object({ type: z.literal("end") }),
]);

type StartMessage = z.infer<typeof startSchema>;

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
  error instanceof VoiceCallApiError
    ? error.status === 401 ? "unauthorized" : error.status === 403 ? "forbidden" : error.status === 404 ? "not_found" : "unavailable"
    : "unavailable";

const attributedApp = (attribution: unknown) => (attribution as { id?: string } | null)?.id ?? null;

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export const handleVoiceCallConnection = (socket: WebSocket) => {
  const callId = randomUUID();
  const startedAt = Date.now();
  const usage: SeeduplexUsage = { inputText: 0, inputAudio: 0, inputCached: 0, outputText: 0, outputAudio: 0 };
  const timers: NodeJS.Timeout[] = [];
  const tasks = new Set<() => void>();
  const clientTools = new ClientTools([], (message) => send(message));
  let call: { userId: string; spaceId: string; sessionId: string | null; attribution: unknown } | null = null;
  let token = "";
  let tokenExpiresAt: number | undefined;
  let renewTimer: NodeJS.Timeout | undefined;
  let awaitingToken = false;
  let provider: SeeduplexSession | null = null;
  let rounds: VoiceCallRounds | null = null;
  let delegate = false;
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
      clearTimeout(renewTimer);
      for (const stop of tasks) stop();
      tasks.clear();
      clientTools.close();
      if (error) send({ type: "error", ...error });
      const recording = rounds?.end();
      send({ type: "ended" });
      socket.close(1000);
      await Promise.all([provider?.close(), recording]);
      if (!call) return;
      await redisCommandClient.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0",
        1,
        claimKey(call.userId),
        callId,
      ).catch(() => undefined);
      const reason = error?.code ?? "hangup";
      logger.info("[VoiceCall] ended", { callId, ...call, durationMs: Date.now() - startedAt, rounds: rounds?.recorded ?? 0, usage, reason });
      if (ready) {
        await reportVoiceCallUsage({ ...call, provider: PROVIDER, model: MODEL, usage, failed: reason === "unavailable" })
          .catch((cause: unknown) => logger.warn("[VoiceCall] failed to report usage", { callId, error: errorMessage(cause) }));
      }
    })().catch((cause) => {
      logger.warn("[VoiceCall] failed to end cleanly", { callId, error: errorMessage(cause) });
      socket.terminate();
    });
    return ending;
  };

  const endIfUnauthorized = (error: unknown) => {
    if (!(error instanceof VoiceCallApiError)) return;
    if (error.status === 401) void end({ code: "unauthorized", message: "Sign in again to keep talking" });
    if (error.status === 403) void end({ code: "forbidden", message: "You no longer have access to this chat" });
  };

  const scheduleRenewal = () => {
    clearTimeout(renewTimer);
    if (!tokenExpiresAt) return;
    const expiresAt = tokenExpiresAt;
    renewTimer = setTimeout(() => {
      awaitingToken = true;
      send({ type: "token" });
      renewTimer = setTimeout(() => void end({ code: "unauthorized", message: "Sign in again to keep talking" }), Math.max(0, expiresAt - Date.now()));
    }, Math.max(0, expiresAt - TOKEN_RENEW_LEAD_MS - Date.now()));
  };

  const allTools = () => [...(delegate ? AGENT_TOOLS : []), ...clientTools.definitions];

  const renewToken = async (next: string) => {
    if (!call || !awaitingToken) return;
    awaitingToken = false;
    const target = call;
    const unauthorized = () => void end({ code: "unauthorized", message: "Sign in again to keep talking" });
    const auth = await authenticateRealtimeToken({ token: next });
    if (ending) return;
    if (!auth.ok || auth.user.uuid !== target.userId || (auth.appSessionExpiresAt ?? 0) <= (tokenExpiresAt ?? 0)) return unauthorized();
    const grant = await openVoiceCall({ userId: target.userId, token: next, spaceId: target.spaceId, sessionId: target.sessionId }).catch((error: unknown) => error);
    if (ending) return;
    if (grant instanceof VoiceCallApiError && grant.status < 500) return unauthorized();
    if (grant instanceof Error) throw grant;
    const renewed = grant as VoiceCallGrant;
    if (attributedApp(renewed.attribution) !== attributedApp(target.attribution)) return unauthorized();
    if (renewed.delegate !== delegate) {
      delegate = renewed.delegate;
      provider?.setTools(allTools());
    }
    token = next;
    tokenExpiresAt = auth.appSessionExpiresAt;
    scheduleRenewal();
  };

  const start = async (input: StartMessage) => {
    const { apiKey, url, model, voice } = gatewayConfig.volcVoiceCall;
    if (!apiKey) return end({ code: "unavailable", message: "Voice calls are not configured" });
    const auth = await authenticateRealtimeToken({ token: input.token });
    if (!auth.ok) return end({ code: "unauthorized", message: auth.error.message });
    token = input.token;
    tokenExpiresAt = auth.appSessionExpiresAt;
    const userId = auth.user.uuid;
    const sessionId = input.sessionId ?? null;
    let grant: VoiceCallGrant;
    try {
      grant = await openVoiceCall({ userId, token, spaceId: input.spaceId, sessionId });
    } catch (error) {
      return end({ code: apiErrorCode(error), message: error instanceof VoiceCallApiError ? error.message : "Voice call is unavailable" });
    }
    if (ending) return;
    call = { userId, spaceId: input.spaceId, sessionId, attribution: grant.attribution };
    delegate = grant.delegate;
    await redisCommandClient.set(claimKey(userId), callId, "EX", CLAIM_TTL_SECONDS);
    if (ending) return;
    const keepClaim = setInterval(() => {
      void redisCommandClient.get(claimKey(userId)).then(async (owner) => {
        if (owner !== callId) await end({ code: "replaced", message: "The call continued on another device" });
        else await redisCommandClient.expire(claimKey(userId), CLAIM_TTL_SECONDS);
      }).catch(() => undefined);
    }, CLAIM_CHECK_MS);
    timers.push(keepClaim, setTimeout(() => void end({ code: "time_limit", message: "The call reached its time limit" }), MAX_CALL_MS));
    scheduleRenewal();

    const agentTasks = new AgentTasks();
    const announced = new Set<string>();
    const followAgent = (target: { spaceId: string; sessionId: string }, turnId: string, prompt: string) => {
      if (ending) return;
      agentTasks.start(turnId, prompt);
      send({ type: "agent", turnId, status: "running" });
      const read = (id: string) => readVoiceCallTurn({ ...target, userId, token, turnId: id }).catch((error: unknown) => {
        endIfUnauthorized(error);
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

    const session = sessionId ? { spaceId: input.spaceId, sessionId } : null;
    rounds = new VoiceCallRounds({
      send,
      audio: (pcm) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(pcm, { binary: true });
      },
      record: session ? (round) => withRetries(() => recordVoiceCallTurn({
        ...session,
        userId,
        token,
        clientMessageId: `${callId}:${round.itemId}`,
        userText: round.userText,
        assistantText: round.replyText,
        interrupted: round.interrupted,
        startedAt: round.startedAt.toISOString(),
        provider: PROVIDER,
        model: MODEL,
      })) : undefined,
      onRecordError: (error) => {
        logger.warn("[VoiceCall] failed to record round", { callId, error: errorMessage(error) });
        endIfUnauthorized(error);
      },
      delegate: async ({ itemId, prompt }) => {
        if (!session) return { delegated: false, result: "There is no agent in this call." };
        if (!prompt) return { delegated: false, result: "Nothing was handed off: the request was empty." };
        try {
          const { turnId } = await submitInternalSessionPrompt({
            ...session,
            userId,
            authToken: token,
            clientMessageId: `${callId}:${itemId}`,
            content: [{ type: "text", text: prompt }],
            source: "voice_call",
            signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
          });
          followAgent(session, turnId, prompt);
          return { delegated: true, result: AGENT_STARTED };
        } catch (error) {
          const message = errorMessage(error);
          logger.warn("[VoiceCall] failed to hand off to the agent", { callId, error: message });
          return { delegated: false, result: `The agent could not start: ${message}` };
        }
      },
      callTool: (toolCall) => {
        if (delegate && toolCall.name === CHECK_AGENT) return agentTasks.answer(toolCall.name);
        if (clientTools.has(toolCall.name)) return clientTools.call(toolCall);
        return `Unknown tool: ${toolCall.name}`;
      },
      returnToolResult: (toolCallId, text) => provider?.returnToolResult(toolCallId, text),
      speak: (text) => provider?.speak(text),
    });
    provider = new SeeduplexSession({
      url,
      apiKey,
      connectId: callId,
      model,
      voice: input.voice ?? voice,
      instructions: input.instructions || undefined,
      tools: allTools(),
      context: session ? grant.context : input.context ?? [],
    }, (event) => {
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
    } catch (error) {
      const issue = error instanceof z.ZodError ? error.issues[0]?.message : undefined;
      void end({ code: "bad_request", message: issue ? `Invalid voice call message: ${issue}` : "Invalid voice call message" });
      return;
    }
    switch (message.type) {
      case "start":
        if (started) return;
        started = true;
        clientTools.replace(message.tools ?? []);
        start(message).catch((error) => {
          logger.warn("[VoiceCall] failed to start", { callId, error: errorMessage(error) });
          void end({ code: "unavailable", message: "Voice call is unavailable. Try again." });
        });
        return;
      case "mute":
        muted = message.muted;
        provider?.setMuted(muted);
        return;
      case "say":
        rounds?.speak(message.text);
        return;
      case "tools":
        clientTools.replace(message.tools);
        provider?.setTools(allTools());
        return;
      case "tool.result":
        clientTools.settle(message.callId, message.output);
        return;
      case "token":
        void renewToken(message.token).catch((error: unknown) => logger.warn("[VoiceCall] failed to renew token", { callId, error: errorMessage(error) }));
        return;
      case "end":
        void end();
    }
  });
  socket.on("close", () => void end());
  socket.on("error", () => void end());
};
