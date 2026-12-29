import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import type { VoiceCallContextItem, VoiceCallUsage } from "@cohub/protocol";
import { db } from "./db/index.js";
import { internalCallerAttribution, type InternalCaller } from "./internal-caller.js";
import { recordRequestModelUsage } from "./model-usage.js";
import { hasPermission } from "./permissions.js";
import { getSessionDomainServices } from "./session-services.js";
import { getSpaceSessionById } from "./space-sessions.js";

const CONTEXT_ROUNDS = 20;
const CONTEXT_TEXT_LIMIT = 600;
const CONTEXT_BUDGET = 4_000;

export class VoiceCallError extends Error {
  constructor(readonly status: 401 | 403 | 404, message: string) {
    super(message);
  }
}

type SessionTarget = { spaceId: string; sessionId: string; caller: InternalCaller };

async function assertSessionAccess(input: SessionTarget) {
  const session = await getSpaceSessionById(input.sessionId);
  if (!session || session.spaceId !== input.spaceId) throw new VoiceCallError(404, "session not found");
  const scope = { spaceId: input.spaceId, sessionId: input.sessionId };
  const [view, prompt] = await Promise.all([
    hasPermission(input.caller.subject, "session.view", scope),
    hasPermission(input.caller.subject, "session.prompt.readonly", scope),
  ]);
  if (!view || !prompt) throw new VoiceCallError(403, "forbidden");
}

const clip = (text: string) => text.length > CONTEXT_TEXT_LIMIT ? `${text.slice(0, CONTEXT_TEXT_LIMIT)}…` : text;

async function readSessionContext(sessionId: string): Promise<VoiceCallContextItem[]> {
  const rows = await db.select({ userText: sessionTurns.userText, assistantText: sessionTurns.assistantText })
    .from(sessionTurns)
    .where(and(
      eq(sessionTurns.sessionId, sessionId),
      inArray(sessionTurns.executionKind, ["agent", "voice"]),
      inArray(sessionTurns.status, ["completed", "interrupted"]),
      ne(sessionTurns.intent, "compact"),
    ))
    .orderBy(desc(sessionTurns.sequence))
    .limit(CONTEXT_ROUNDS);
  const rounds: VoiceCallContextItem[][] = [];
  let budget = CONTEXT_BUDGET;
  for (const row of rows) {
    const user = row.userText?.trim();
    const assistant = row.assistantText?.trim();
    if (!user || !assistant) continue;
    const [question, answer] = [clip(user), clip(assistant)];
    budget -= question.length + answer.length;
    if (budget < 0) break;
    rounds.push([{ role: "user", text: question }, { role: "assistant", text: answer }]);
  }
  return rounds.reverse().flat();
}

export async function openVoiceCall(input: { spaceId: string; sessionId: string | null; caller: InternalCaller }) {
  const attribution = internalCallerAttribution(input.caller);
  if (!input.sessionId) {
    if (!(await hasPermission(input.caller.subject, "generation.create", { spaceId: input.spaceId }))) throw new VoiceCallError(403, "forbidden");
    return { context: [], delegate: false, attribution };
  }
  const target = { ...input, sessionId: input.sessionId };
  await assertSessionAccess(target);
  const [delegate, context] = await Promise.all([
    hasPermission(input.caller.subject, "session.prompt.fullaccess", { spaceId: input.spaceId, sessionId: input.sessionId }),
    readSessionContext(input.sessionId),
  ]);
  return { context, delegate, attribution };
}

export async function readVoiceCallTurn(input: SessionTarget & { turnId: string }) {
  await assertSessionAccess(input);
  const [turn] = await db.select({ id: sessionTurns.id, status: sessionTurns.status, assistantText: sessionTurns.assistantText, summary: sessionTurns.summary })
    .from(sessionTurns)
    .where(and(eq(sessionTurns.id, input.turnId), eq(sessionTurns.sessionId, input.sessionId)))
    .limit(1);
  if (!turn) throw new VoiceCallError(404, "turn not found");
  return { ...turn, summary: { mergedIntoTurnId: turn.summary?.mergedIntoTurnId ?? null } };
}

export async function recordVoiceCallTurn(input: SessionTarget & {
  clientMessageId: string;
  userText: string;
  assistantText: string;
  interrupted: boolean;
  startedAt: Date;
  provider: string;
  model: string;
}) {
  await assertSessionAccess(input);
  const turn = await getSessionDomainServices().recordVoiceTurn({
    sessionId: input.sessionId,
    userUuid: input.caller.subject.uuid,
    clientMessageId: input.clientMessageId,
    userText: input.userText,
    assistantText: input.assistantText,
    interrupted: input.interrupted,
    startedAt: input.startedAt,
    provider: input.provider,
    model: input.model,
    attribution: internalCallerAttribution(input.caller),
    oauthClientId: input.caller.oauthClientId,
  });
  return { turnId: turn.id };
}

export function recordVoiceCallUsage(input: {
  spaceId: string;
  sessionId: string | null;
  userId: string;
  attribution: UsageAttribution | null;
  provider: string;
  model: string;
  usage: VoiceCallUsage;
  failed: boolean;
}) {
  const { usage } = input;
  // Assumed as in OpenAI Realtime: cached tokens are part of the input.
  const uncached = Math.max(0, usage.inputText + usage.inputAudio - usage.inputCached);
  const output = usage.outputText + usage.outputAudio;
  recordRequestModelUsage([{
    at: new Date(),
    userId: input.userId,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    operation: "voice_call",
    modelCategory: "audio",
    credential: "platform",
    provider: input.provider,
    model: input.model,
    attribution: input.attribution,
    usage: { input: uncached, output, cacheRead: usage.inputCached, totalTokens: uncached + usage.inputCached + output },
    succeeded: input.failed ? 0 : 1,
    failed: input.failed ? 1 : 0,
    charged: { personalUsd: 0, walletUsd: 0 },
  }]);
}
