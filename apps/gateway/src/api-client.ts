import type { AuthUserProfile } from "@cohub/identity";
import { AuthorizationError, verifyUserAccessToken } from "@cohub/identity";
import { buildTraceHeaders, getTraceResponseHeaders, type TraceIdentifiers } from "@cohub/infra/tracing";
import type { ContentBlock } from "@cohub/protocol/core";
import type { RealtimeRoom, RealtimeRoomDescriptor, RealtimeRoomRejection } from "@cohub/protocol/realtime";
import type { ApprovalMode, BillingPayload, HarnessKind, VoiceCallContextItem, VoiceCallUsage } from "@cohub/protocol";
import type { GatewayAuthUser } from "./config.js";
import { gatewayConfig } from "./config.js";
import { isMachineRuntimeToken, verifyLocalSandboxAccessToken } from "./local-sandbox-auth.js";

const parseJson = async <T>(response: Response): Promise<T | null> => {
  return response.json().catch(() => null) as Promise<T | null>;
};

export type RealtimeAuthResult =
  | {
      ok: true;
      user: GatewayAuthUser & { uuid: string };
      sourceSpaceId?: string;
      /** Read from an App token's claims to renew it in time; never used to grant access. */
      appSessionExpiresAt?: number;
    }
  | {
      ok: false;
      status: 401 | 403;
      unavailable?: boolean;
      error: {
        message: string;
        type: "authentication_error";
      };
    };

export type SessionAuthorizationResult =
  | {
      ok: true;
      user: GatewayAuthUser & { uuid: string };
      spaceId: string;
      sessionId: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 404;
      error: {
        message: string;
        type: "authentication_error" | "invalid_request_error";
      };
    };

export const authenticateRealtimeToken = async (input: { token: string }): Promise<RealtimeAuthResult> => {
  let user: AuthUserProfile;
  try {
    user = await verifyUserAccessToken({ token: input.token, logtoEndpoint: gatewayConfig.logtoEndpoint });
    return {
      ok: true,
      user,
    };
  } catch (error) {
    const status = error instanceof AuthorizationError ? error.status : 401;
    if (status === 403) {
      return {
        ok: false,
        status,
        error: {
          message: "Forbidden",
          type: "authentication_error",
        },
      };
    }
  }

  const response = await fetch(`${gatewayConfig.apiBaseUrl}/api/me`, {
    signal: AbortSignal.timeout(5_000),
    headers: {
      authorization: `Bearer ${input.token}`,
      ...buildTraceHeaders(),
    },
  }).catch(() => null);
  if (!response?.ok) {
    return {
      ok: false,
      status: response?.status === 403 ? 403 : 401,
      unavailable: !response || response.status === 429 || response.status >= 500,
      error: {
        message: response?.status === 403 ? "Forbidden" : "Unauthorized",
        type: "authentication_error",
      },
    };
  }
  const data = await parseJson<{ uuid?: string; profile?: { displayName?: string | null; avatarUrl?: string | null } }>(response);
  if (!data?.uuid) {
    return {
      ok: false,
      status: 401,
      error: {
        message: "Unauthorized",
        type: "authentication_error",
      },
    };
  }
  // The API verified this exact bearer. Its Space claim is only used to revoke, never to grant access.
  const payload = input.token.split(".")[1];
  let sourceSpaceId: string | undefined;
  let appSessionExpiresAt: number | undefined;
  if (payload) {
    try {
      const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
      if (isRecord(claims) && typeof claims.spaceId === "string") sourceSpaceId = claims.spaceId;
      if (isRecord(claims) && claims.typ === "app_session" && typeof claims.exp === "number") appSessionExpiresAt = claims.exp * 1000;
    } catch {
      // Account credentials may be opaque.
    }
  }
  return {
    ok: true,
    sourceSpaceId,
    appSessionExpiresAt,
    user: {
      uuid: data.uuid,
      nick_name: data.profile?.displayName ?? undefined,
      avatar_url: data.profile?.avatarUrl ?? undefined,
    },
  };
};

export const requestGatewayChannelReconcile = async (): Promise<{ stats: unknown }> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/reconcile-channels`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...buildTraceHeaders(),
    },
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Gateway channel reconcile failed ${response.status}: ${text}`);
  }
  const data = await parseJson<{ ok?: boolean; stats?: unknown }>(response);
  if (!data?.ok) throw new Error("Gateway channel reconcile returned an invalid response");
  return { stats: data.stats };
};

const internalPost = (path: string, body: unknown) => fetch(`${gatewayConfig.apiBaseUrl}${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-worker-secret": gatewayConfig.workerSecret, ...buildTraceHeaders() },
  body: JSON.stringify(body),
});

export async function syncMailSubscriptions(id: string) {
  const response = await internalPost("/internal/gateway/mail-subscriptions", { id });
  if (!response.ok) throw new Error(`Could not sync mailbox subscriptions (${response.status})`);
  const { error } = await response.json() as { error: string | null };
  if (error) throw new Error(error);
}

export async function mailTargets(botId: string, mailbox: string, subscribers: string[]) {
  const response = await internalPost("/internal/gateway/mail-targets", { botId, mailbox, subscribers });
  if (!response.ok) throw new Error(`Could not verify mailbox access (${response.status})`);
  return await response.json() as { id: string; spaceId: string }[];
}

export async function mayHearRepository(connectionId: string, repo: string, repositoryId: number) {
  const response = await internalPost("/internal/gateway/repository-access", { connectionId, repo, repositoryId });
  if (!response.ok) throw new Error(`Could not verify repository access (${response.status})`);
  return (await response.json() as { allowed: boolean }).allowed;
}

/** What a listener signs in with. Asked for when it starts and kept in memory only. */
export const requestListenerSignIn = async (connectionId: string): Promise<{ connector: string; credentials: Record<string, string> }> => {
  const response = await internalPost("/internal/gateway/listener-sign-in", { connectionId });
  const data = response.ok ? await parseJson<{ connector?: string; credentials?: Record<string, string> }>(response) : null;
  if (!data?.connector || !data.credentials) throw new Error(`Connection ${connectionId} is not available to listen on (${response.status})`);
  return { connector: data.connector, credentials: data.credentials };
};

/** The service refused the connection's sign-in: the user must connect it again. */
export const reportListenerRefused = async (connectionId: string, rev: number, reason: string): Promise<void> => {
  const response = await internalPost("/internal/gateway/listener-refused", { connectionId, rev, reason });
  if (!response.ok) throw new Error(`Reporting a refused sign-in failed ${response.status}`);
};

export const notifySpacePresenceUpdated = async (spaceId: string): Promise<void> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/space-presence-updated`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ spaceId }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Space presence update failed ${response.status}: ${text}`);
  }
};

export async function loadSuspensions(): Promise<{ spaceIds: string[]; boardIds: string[] }> {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/suspensions`, {
    method: "POST",
    headers: { "x-worker-secret": gatewayConfig.workerSecret, ...buildTraceHeaders() },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Space suspension sync failed: ${response.status}`);
  return response.json();
}

export const authorizeAppRoom = async (input: {
  authToken: string;
  roomId: string;
  ticket: string;
}): Promise<{ spaceId: string; room: RealtimeRoomDescriptor; participantId: string; userKey: string }> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/authorize-app-room`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      authorization: `Bearer ${input.authToken}`,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ roomId: input.roomId, ticket: input.ticket }),
  });
  const data = await parseJson<{ ok?: boolean; spaceId: string; room?: RealtimeRoomDescriptor; participantId?: string; userKey?: string; message?: string }>(response);
  if (!response.ok || !data?.ok || !data.room || !data.participantId || !data.userKey) {
    throw new Error(data?.message || `App room authorization failed ${response.status}`);
  }
  return { spaceId: data.spaceId, room: data.room, participantId: data.participantId, userKey: data.userKey };
};

export const authorizeHostedRoom = async (input: {
  authToken: string;
  roomId: string;
  ticket: string;
}): Promise<{ spaceId: string; room: RealtimeRoomDescriptor; participantId: string }> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/authorize-hosted-room`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      authorization: `Bearer ${input.authToken}`,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ roomId: input.roomId, ticket: input.ticket }),
  });
  const data = await parseJson<{ ok?: boolean; spaceId: string; room?: RealtimeRoomDescriptor; participantId?: string; message?: string }>(response);
  if (!response.ok || !data?.ok || !data.room || !data.participantId) {
    throw new Error(data?.message || `Hosted room authorization failed ${response.status}`);
  }
  return { spaceId: data.spaceId, room: data.room, participantId: data.participantId };
};

export const authorizeBoardAwareness = async (input: {
  authToken: string;
  boardId: string;
  permission: "view" | "edit";
}): Promise<string | null> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/authorize-board-awareness`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      authorization: `Bearer ${input.authToken}`,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ boardId: input.boardId, permission: input.permission }),
  });
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { spaceId?: unknown } | null;
  return typeof body?.spaceId === "string" ? body.spaceId : null;
};

export const authorizeRealtimeRooms = async (input: {
  authToken: string | null;
  rooms: string[];
}): Promise<{ rooms: RealtimeRoom[]; rejected: RealtimeRoomRejection[] }> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/authorize-realtime-rooms`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...(input.authToken ? { authorization: `Bearer ${input.authToken}` } : {}),
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ rooms: input.rooms }),
  });
  if (response.status === 401 && input.authToken) {
    // The connection's token expired after ws auth; the client must re-auth, retrying with it never succeeds.
    return {
      rooms: [],
      rejected: input.rooms.map((room) => ({ room, code: "UNAUTHORIZED", message: "Access token rejected" })),
    };
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Realtime room authorization failed ${response.status}: ${text}`);
  }
  const data = await parseJson<{ ok?: boolean; rooms?: string[]; rejected?: RealtimeRoomRejection[] }>(response);
  if (!data?.ok || !Array.isArray(data.rooms)) throw new Error("Realtime room authorization returned an invalid response");
  return {
    rooms: data.rooms as RealtimeRoom[],
    rejected: Array.isArray(data.rejected) ? data.rejected : [],
  };
};

/** Carries a standard billing error body from the internal prompt API. */
export class InternalPromptError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly billing: BillingPayload | null,
  ) {
    super(message);
    this.name = "InternalPromptError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isBillingErrorBody(value: unknown): value is { code: string; message?: string; billing: BillingPayload } {
  if (!isRecord(value)) return false;
  return typeof value.code === "string" && isRecord(value.billing);
}

export const submitInternalSessionPrompt = async (input: {
  spaceId: string;
  sessionId: string;
  userId: string;
  authToken?: string | null;
  clientMessageId: string;
  content: ContentBlock[];
  source: string;
  model?: string | null;
  provider?: string | null;
  harness?: HarnessKind;
  thinkingLevel?: string | null;
  approvalMode?: ApprovalMode;
  serviceTier?: string;
  context?: Record<string, unknown> | null;
  signal?: AbortSignal;
}): Promise<{ ok: true; turnId: string; userMessageId: string; trace: TraceIdentifiers }> => {
  const requestId = typeof input.context?.requestId === "string" ? input.context.requestId : null;
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/spaces/${input.spaceId}/sessions/${input.sessionId}/prompt`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...buildTraceHeaders({ requestId }),
    },
    body: JSON.stringify({
      content: input.content,
      userId: input.userId,
      authToken: input.authToken ?? null,
      clientMessageId: input.clientMessageId,
      source: input.source,
      model: input.model ?? null,
      provider: input.provider ?? null,
      harness: input.harness ?? null,
      thinkingLevel: input.thinkingLevel ?? null,
      ...(input.approvalMode ? { approvalMode: input.approvalMode } : {}),
      ...(input.serviceTier ? { serviceTier: input.serviceTier } : {}),
      context: input.context ?? null,
    }),
    signal: input.signal,
  });

  if (!response.ok) {
    const body = await parseJson<unknown>(response);
    if (isBillingErrorBody(body)) {
      throw new InternalPromptError(body.message ?? "prompt blocked", body.code, body.billing);
    }
    const message = isRecord(body) && typeof body.message === "string" ? body.message : null;
    if (isRecord(body) && body.code === "prompt_blocked") throw new InternalPromptError(message ?? "prompt blocked", body.code, null);
    throw new Error(message ?? `Internal prompt submit failed ${response.status}`);
  }
  const data = await parseJson<{ ok?: boolean; turnId?: string; userMessageId?: string }>(response);
  if (!data?.ok || !data.turnId || !data.userMessageId) {
    throw new Error("Internal prompt submit returned an invalid response");
  }
  return { ok: true, turnId: data.turnId, userMessageId: data.userMessageId, trace: getTraceResponseHeaders(response) };
};

export const authorizeSessionAccess = async (input: {
  token: string;
  spaceId: string;
  sessionId: string;
}): Promise<SessionAuthorizationResult> => {
  const sessionResponse = await fetch(`${gatewayConfig.apiBaseUrl}/api/sessions/${input.sessionId}`, {
    headers: {
      authorization: `Bearer ${input.token}`,
      ...buildTraceHeaders(),
    },
  });

  if (sessionResponse.status === 401 || sessionResponse.status === 403) {
    return {
      ok: false,
      status: sessionResponse.status,
      error: {
        message: sessionResponse.status === 403 ? "Forbidden" : "Unauthorized",
        type: "authentication_error",
      },
    };
  }

  if (sessionResponse.status === 404) {
    return {
      ok: false,
      status: 404,
      error: {
        message: "Session not found",
        type: "invalid_request_error",
      },
    };
  }

  if (!sessionResponse.ok) {
    const text = await sessionResponse.text().catch(() => "");
    throw new Error(`Session authorization failed ${sessionResponse.status}: ${text}`);
  }

  const data = await parseJson<{
    space?: { id?: string };
    session?: { id?: string };
    user?: GatewayAuthUser;
  }>(sessionResponse);

  if (!data?.space?.id || !data?.session?.id) {
    return {
      ok: false,
      status: 404,
      error: {
        message: "Session not found",
        type: "invalid_request_error",
      },
    };
  }

  if (data.space.id !== input.spaceId || data.session.id !== input.sessionId) {
    return {
      ok: false,
      status: 404,
      error: {
        message: "Session does not belong to space",
        type: "invalid_request_error",
      },
    };
  }

  const user = data.user;
  if (!user?.uuid) {
    return {
      ok: false,
      status: 401,
      error: {
        message: "Unauthorized",
        type: "authentication_error",
      },
    };
  }

  return {
    ok: true,
    user: user as GatewayAuthUser & { uuid: string },
    spaceId: data.space.id,
    sessionId: data.session.id,
  };
};

export type LocalSandboxAuthorizeResult =
  | { ok: true; spaceId: string; userId: string }
  | { ok: false; status: number; message: string };

// Authorize a local sandbox runner's control connection. The user's access
// token is verified locally first so expired leftovers never hit the API, then
// forwarded so the API can check sandbox.manage on the target space.
export const authorizeLocalSandbox = async (input: {
  authToken: string;
  spaceId: string;
  purpose: "harness" | "files";
}): Promise<LocalSandboxAuthorizeResult> => {
  if (!isMachineRuntimeToken(input.authToken)) {
    const local = await verifyLocalSandboxAccessToken(input.authToken);
    if (!local.ok) return local;
  }

  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/local-sandbox/authorize`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      authorization: `Bearer ${input.authToken}`,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify({ spaceId: input.spaceId, purpose: input.purpose }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await parseJson<{ ok?: boolean; spaceId?: string; userId?: string; message?: string }>(response);
  if (!response.ok || !data?.ok || !data.spaceId || !data.userId) {
    return { ok: false, status: response.status, message: data?.message ?? "authorization failed" };
  }
  return { ok: true, spaceId: data.spaceId, userId: data.userId };
};

// Report a local sandbox connection state transition (ready on connect,
// stopped on disconnect). The gateway is the sole reporter for local sandboxes.
export const reportLocalSandboxStatus = async (input: {
  spaceId: string;
  status: "ready" | "stopped";
  wsEndpoint?: string | null;
  hostname?: string | null;
  gatewayNodeId?: string | null;
  runtimeId?: string | null;
  connectionId?: string;
}): Promise<void> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/gateway/local-sandbox/status`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...buildTraceHeaders(),
    },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Local sandbox status report failed ${response.status}: ${text}`);
  }
};

export class VoiceCallApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type VoiceCallCaller = { userId: string; token: string };

const requestVoiceCall = async <T>(path: string, caller: VoiceCallCaller | null, body?: Record<string, unknown>): Promise<T> => {
  const response = await fetch(`${gatewayConfig.apiBaseUrl}/internal/spaces/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": gatewayConfig.workerSecret,
      ...(caller ? { "x-cohub-caller-token": caller.token } : {}),
      ...buildTraceHeaders(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await parseJson<T & { message?: string }>(response);
  if (!response.ok || !data) throw new VoiceCallApiError(response.status, data?.message ?? `Voice call request failed ${response.status}`);
  return data;
};

export type VoiceCallGrant = {
  context: VoiceCallContextItem[];
  delegate: boolean;
  attribution: unknown;
};

export const openVoiceCall = (input: VoiceCallCaller & { spaceId: string; sessionId: string | null }) =>
  requestVoiceCall<VoiceCallGrant>(`${input.spaceId}/voice-call`, input, { userId: input.userId, sessionId: input.sessionId });

export const readVoiceCallTurn = (input: VoiceCallCaller & { spaceId: string; sessionId: string; turnId: string }) =>
  requestVoiceCall<{ id: string; status: string; assistantText: string | null; summary: { mergedIntoTurnId: string | null } }>(
    `${input.spaceId}/sessions/${input.sessionId}/voice-call/turns/${input.turnId}?userId=${encodeURIComponent(input.userId)}`,
    input,
  );

export const recordVoiceCallTurn = (input: VoiceCallCaller & {
  spaceId: string;
  sessionId: string;
  clientMessageId: string;
  userText: string;
  assistantText: string;
  interrupted: boolean;
  startedAt: string;
  provider: string;
  model: string;
}) => {
  const { spaceId, sessionId, token, ...body } = input;
  return requestVoiceCall<{ turnId: string }>(`${spaceId}/sessions/${sessionId}/voice-call/turns`, input, body);
};

export const reportVoiceCallUsage = (input: {
  spaceId: string;
  sessionId: string | null;
  userId: string;
  attribution: unknown;
  provider: string;
  model: string;
  usage: VoiceCallUsage;
  failed: boolean;
}) => {
  const { spaceId, ...body } = input;
  return requestVoiceCall<{ ok: true }>(`${spaceId}/voice-call/usage`, null, body);
};
