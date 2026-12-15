import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { sessionTurns } from "@cohub/db";
import type { VoiceCallContextItem } from "@cohub/protocol";
import { db } from "./db/index.js";
import { hasPermission } from "./permissions.js";
import { getSessionDomainServices } from "./session-services.js";
import { getSpaceSessionById } from "./space-sessions.js";

const CONTEXT_ROUNDS = 20;
const CONTEXT_TEXT_LIMIT = 600;
const CONTEXT_BUDGET = 4_000;

export class VoiceCallError extends Error {
  constructor(readonly status: 403 | 404, message: string) {
    super(message);
  }
}

async function assertVoiceCallAccess(input: { spaceId: string; sessionId: string; userId: string }) {
  const session = await getSpaceSessionById(input.sessionId);
  if (!session || session.spaceId !== input.spaceId) throw new VoiceCallError(404, "session not found");
  if (!(await hasPermission({ uuid: input.userId }, "session.prompt.readonly", { spaceId: input.spaceId, sessionId: input.sessionId }))) {
    throw new VoiceCallError(403, "forbidden");
  }
}

const clip = (text: string) => text.length > CONTEXT_TEXT_LIMIT ? `${text.slice(0, CONTEXT_TEXT_LIMIT)}…` : text;

export async function openVoiceCall(input: { spaceId: string; sessionId: string; userId: string }): Promise<{ context: VoiceCallContextItem[]; delegate: boolean }> {
  await assertVoiceCallAccess(input);
  const delegate = await hasPermission({ uuid: input.userId }, "session.prompt.fullaccess", { spaceId: input.spaceId, sessionId: input.sessionId });
  const rows = await db.select({ userText: sessionTurns.userText, assistantText: sessionTurns.assistantText })
    .from(sessionTurns)
    .where(and(
      eq(sessionTurns.sessionId, input.sessionId),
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
  return { context: rounds.reverse().flat(), delegate };
}

export async function readVoiceCallTurn(input: { spaceId: string; sessionId: string; userId: string; turnId: string }) {
  await assertVoiceCallAccess(input);
  const [turn] = await db.select({ id: sessionTurns.id, status: sessionTurns.status, assistantText: sessionTurns.assistantText, summary: sessionTurns.summary })
    .from(sessionTurns)
    .where(and(eq(sessionTurns.id, input.turnId), eq(sessionTurns.sessionId, input.sessionId)))
    .limit(1);
  if (!turn) throw new VoiceCallError(404, "turn not found");
  return { ...turn, summary: { mergedIntoTurnId: turn.summary?.mergedIntoTurnId ?? null } };
}

export async function recordVoiceCallTurn(input: {
  spaceId: string;
  sessionId: string;
  userId: string;
  clientMessageId: string;
  userText: string;
  assistantText: string;
  interrupted: boolean;
  startedAt: Date;
  provider: string;
  model: string;
}) {
  await assertVoiceCallAccess(input);
  const turn = await getSessionDomainServices().recordVoiceTurn({
    sessionId: input.sessionId,
    userUuid: input.userId,
    clientMessageId: input.clientMessageId,
    userText: input.userText,
    assistantText: input.assistantText,
    interrupted: input.interrupted,
    startedAt: input.startedAt,
    provider: input.provider,
    model: input.model,
  });
  return { turnId: turn.id };
}
