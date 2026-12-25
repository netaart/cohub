import { roleHasPermission } from "@cohub/core/permissions";
import { spaceMembers, spaces, userProfiles } from "@cohub/db";
import type { CompletionOwner, createOwnerProofIssuer } from "@cohub/model-runtime/acp-session-proof";
import { and, eq, isNull } from "drizzle-orm";
import type { db } from "../db/index.js";
import type { RequestPrincipal } from "../lib/middleware.js";
import { completionRequestInit } from "./completion-fetch.js";
import type { RunCompletionInput } from "./stream-completion.js";

type Database = Pick<typeof db, "select">;

// 校验后的请求只保留 sessionId。这里同时检查原始请求中的其他引用。
export function hasCompletionReference(body: unknown, headers: Headers): boolean {
  if (headers.has("x-acp-previous-response-id") || headers.has("x-acp-archive-proof")
    || headers.has("session-id") || headers.has("session_id")) return true;
  if (!body || typeof body !== "object") return false;
  return ("sessionId" in body && body.sessionId != null)
    || ("session_id" in body && body.session_id != null)
    || ("previous_response_id" in body && body.previous_response_id != null)
    || ("previousResponseId" in body && body.previousResponseId != null);
}

// 每次发送前用同一次查询核验登录账户和当前 Space 权限，重试也必须重新核验。
export async function readCompletionOwner(database: Database, user: string, subject: string, space: string): Promise<CompletionOwner | null> {
  const [member] = await database.select({ user: userProfiles.userUuid, space: spaces.id, role: spaceMembers.role })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .innerJoin(userProfiles, eq(userProfiles.userUuid, spaceMembers.userId))
    .where(and(
      eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, user), eq(userProfiles.logtoUserId, subject),
      isNull(spaces.suspendedAt), isNull(userProfiles.deactivatedAt),
    ));
  if (!member || !roleHasPermission(member.role, "session.prompt.readonly")) return null;
  return { user: member.user, space: member.space };
}

export type CompletionOwnerFetch = typeof fetch & { shouldRedactErrors: () => boolean };

export function completionOwnerFetch(
  issuer: ReturnType<typeof createOwnerProofIssuer>,
  database: Database,
  principal: RequestPrincipal | null,
  input: Pick<RunCompletionInput, "registry" | "model" | "userId" | "spaceId" | "sessionId">,
): CompletionOwnerFetch | undefined {
  const { registry, model, userId, spaceId, sessionId } = input;
  if (sessionId != null || principal?.type !== "user" || principal.user.uuid !== userId) return undefined;
  const { sub, clientId } = principal.user;
  if (!sub || !clientId || sub === clientId || !issuer.eligible(model)) return undefined;
  const key = registry.getApiKey(model.provider);
  if (!key || registry.byok?.oauth(model.provider) || registry.find(model.provider, model.id) !== model) return undefined;

  // 同一次请求的所有重试共用此状态。签发或内部核验失败后，直到归档完成都需要脱敏。
  let sensitive = false;
  const send = issuer.transport(model, async (headers) => {
    if (headers.get("x-goog-api-key") !== key || headers.has("authorization")) return null;
    return readCompletionOwner(database, userId, sub, spaceId);
  }, () => { sensitive = true; });
  const fetchRequest: typeof fetch = (url, init) => send(url, completionRequestInit(init));
  return Object.assign(fetchRequest, { shouldRedactErrors: () => sensitive });
}
