import { runtimeApprovalSchema, runtimeApprovalsKey, type SessionApproval, type SessionAwaitingInput } from "@cohub/protocol";

type ApprovalRedis = {
  hgetall(key: string): Promise<Record<string, string>>;
  pipeline(): { hgetall(key: string): unknown; exec(): Promise<Array<[Error | null, unknown]> | null> };
};

function parse(raw: string, now: number): SessionApproval | null {
  try {
    const { turnId, ...value } = JSON.parse(raw) as { turnId?: unknown };
    const approval = runtimeApprovalSchema.safeParse(value);
    return approval.success && typeof turnId === "string" && Date.parse(approval.data.expiresAt) > now
      ? { ...approval.data, turnId }
      : null;
  } catch { return null; }
}

export const pendingApprovals = (entries: Record<string, string>, now = Date.now()): SessionApproval[] =>
  Object.values(entries).flatMap((raw) => parse(raw, now) ?? []).sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

export async function listRuntimeApprovals(redis: Pick<ApprovalRedis, "hgetall">, spaceId: string, sessionId: string) {
  return pendingApprovals(await redis.hgetall(runtimeApprovalsKey(spaceId, sessionId)));
}

export function summarizeApprovals(approvals: SessionApproval[], turnId = approvals.at(-1)?.turnId): SessionAwaitingInput["approval"] {
  const own = approvals.filter((approval) => approval.turnId === turnId);
  const first = own[0];
  if (!turnId || !first) return null;
  const expiresAt = own.reduce((latest, approval) => Date.parse(approval.expiresAt) > Date.parse(latest) ? approval.expiresAt : latest, first.expiresAt);
  return { turnId, requestedAt: first.requestedAt, expiresAt };
}

export async function readApprovalSummaries(redis: Pick<ApprovalRedis, "pipeline">, sessions: Array<{ id: string; spaceId: string; turnId: string }>) {
  const summaries = new Map<string, SessionAwaitingInput["approval"]>();
  if (sessions.length === 0) return summaries;
  const pipeline = redis.pipeline();
  for (const session of sessions) pipeline.hgetall(runtimeApprovalsKey(session.spaceId, session.id));
  const results = (await pipeline.exec()) ?? [];
  sessions.forEach((session, index) => {
    const [error, entries] = results[index] ?? [];
    if (error || !entries) return;
    summaries.set(session.id, summarizeApprovals(pendingApprovals(entries as Record<string, string>), session.turnId));
  });
  return summaries;
}
