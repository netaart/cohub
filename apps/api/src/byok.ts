import { randomUUID } from "node:crypto";
import {
  ByokRequestError,
  byokProviderAudience,
  createByokSecretBox,
  createByokVault,
  publishByokProvidersChanged,
  refreshByokLimits,
  saveByokProvider,
} from "@cohub/core/byok";
import { createLogger } from "@cohub/infra/logging";
import {
  ByokCallbackError,
  completeByokAuthorization,
  createByokAuthorization,
  discoverByokModels,
  runByokDeviceLogin,
  type ByokAuthorization,
  type OAuthCredential,
} from "@cohub/model-runtime/byok";
import type { ByokLogin, ByokLoginInput } from "@cohub/protocol";
import { dispatchRealtimeEvent } from "./channels.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { notifier } from "./notifications.js";
import { redisCommandClient as redis } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });

const box = createByokSecretBox(config.appEncryptionKey);

export const publishByokChanged = (userIds: Iterable<string>) =>
  publishByokProvidersChanged(db, userIds, dispatchRealtimeEvent).catch((error) => {
    logger.warn("[BYOK] failed to publish provider change", { error });
  });

export const byokVault = createByokVault(db, box, { onChanged: (userIds) => void publishByokChanged(userIds) });

export function refreshVisibleByokLimits(userId: string): void {
  void refreshByokLimits(db, byokVault, userId)
    .then(async (changed) => {
      const audiences = await Promise.all(changed.map((providerId) => byokProviderAudience(db, providerId)));
      if (changed.length) await publishByokChanged(new Set(audiences.flat()));
    })
    .catch((error) => logger.warn("[BYOK] quota refresh failed", { userId, error }));
}

export const notifyByokShared = (input: { ownerId: string; granteeId: string; providerId: string; provider: string }) =>
  notifier.notify([{
    recipientId: input.granteeId,
    kind: "mention",
    groupKey: `byok.shared:${input.providerId}`,
    actorId: input.ownerId,
    payload: { spaceTitle: null, sessionTitle: null, preview: null, byokProvider: input.provider },
  }]).catch((error) => {
    logger.warn("[BYOK] failed to notify grantee", { error });
  });

const LOGIN_TTL_SEC = 20 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const HEARTBEAT_MS = 3_000;
const STALE_AFTER_MS = 20_000;
const DEVICE_CODE_WAIT_MS = 15_000;

const loginKey = (id: string) => `byok:login:v1:${id}`;
/** Set once, by whichever comes first: a cancel (`cancelled`) or a signed-in credential about to be saved (`saving`). */
const outcomeKey = (id: string) => `byok:login:v1:${id}:outcome`;
const claimOutcome = async (id: string, outcome: "cancelled" | "saving") =>
  await redis.set(outcomeKey(id), outcome, "EX", LOGIN_TTL_SEC, "NX") === "OK";
const userLoginKey = (userId: string) => `byok:login:v1:user:${userId}`;

/** `authorization` is the sealed state of a sign-in link. */
type StoredLogin = ByokLogin & { userId: string; heartbeatAt: number; authorization?: string };

const isPending = (login: ByokLogin) => login.state === "starting" || login.state === "waiting";

class LoginStop extends Error {
  constructor(readonly state: "cancelled" | "failed", message: string) {
    super(message);
  }
}

function toView(login: StoredLogin): ByokLogin {
  const { userId, heartbeatAt, authorization, ...view } = login;
  return view;
}

const authorizationOwner = (login: StoredLogin) => ({ userId: login.userId, name: `login:${login.id}` });
const completingKey = (id: string) => `byok:login:v1:${id}:completing`;
const MODEL_DISCOVERY_TIMEOUT_MS = 10_000;

/**
 * Save the signed-in provider with its discovered models; if discovery fails, it lists none until the
 * worker's next sync. Null when the sign-in was cancelled before the save.
 */
async function finishLogin(login: StoredLogin, credential: OAuthCredential) {
  const models = await discoverByokModels(login.kind, credential, AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS)).catch((error) => {
    logger.warn("[BYOK] model discovery failed at sign-in", { loginId: login.id, kind: login.kind, error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  if (!await claimOutcome(login.id, "saving")) return null;
  const provider = await saveByokProvider(db, box, { userId: login.userId, name: login.name, kind: login.kind, credential, models });
  await publishByokChanged([login.userId, ...provider.grants.map((grant) => grant.user.id)]);
  return provider;
}

async function save(login: StoredLogin) {
  await redis.set(loginKey(login.id), JSON.stringify(login), "EX", LOGIN_TTL_SEC);
}

async function read(id: string): Promise<StoredLogin | null> {
  const raw = await redis.get(loginKey(id));
  return raw ? JSON.parse(raw) as StoredLogin : null;
}

async function runLogin(login: StoredLogin, controller: AbortController, onDeviceCode: () => void) {
  let current = login;
  const update = async (patch: Partial<StoredLogin>) => {
    current = { ...current, ...patch, heartbeatAt: Date.now() };
    await save(current);
  };
  const heartbeat = setInterval(() => {
    void (async () => {
      if (await redis.get(outcomeKey(login.id)) === "cancelled") controller.abort(new LoginStop("cancelled", "Sign-in cancelled"));
      else await update({});
    })().catch((error) => logger.warn("[BYOK] sign-in heartbeat failed", { loginId: login.id, error }));
  }, HEARTBEAT_MS);
  const timeout = setTimeout(() => controller.abort(new LoginStop("failed", "Sign-in expired. Start again.")), LOGIN_WINDOW_MS);

  try {
    const credential = await runByokDeviceLogin(login.kind, {
      signal: controller.signal,
      onDeviceCode: (code) => {
        void update({ state: "waiting", userCode: code.userCode, verificationUri: code.verificationUri, expiresAt: code.expiresAt.toISOString() })
          .catch((error) => {
            logger.warn("[BYOK] sign-in could not show its code", { loginId: login.id, error });
            controller.abort(new LoginStop("failed", "Sign-in could not start. Try again."));
          })
          .finally(onDeviceCode);
      },
    });
    const provider = await finishLogin(login, credential);
    await update(provider ? { state: "completed", provider } : { state: "cancelled" });
  } catch (error) {
    const stop = controller.signal.reason instanceof LoginStop ? controller.signal.reason : null;
    const message = stop?.message ?? (error instanceof Error ? error.message : String(error));
    if (stop?.state !== "cancelled") logger.warn("[BYOK] sign-in failed", { loginId: login.id, kind: login.kind, error: message });
    await update(stop?.state === "cancelled" ? { state: "cancelled" } : { state: "failed", error: message });
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    onDeviceCode();
  }
}

/**
 * Stop a user's pending sign-in: a device-code one through the process running it, a link at once.
 * Returns false when the sign-in already got its credential and is saving it.
 */
async function cancel(login: StoredLogin): Promise<boolean> {
  if (!await claimOutcome(login.id, "cancelled")) return false;
  // A device-code sign-in stops at its next heartbeat.
  if (login.method === "callback") await save({ ...login, state: "cancelled" });
  return true;
}

/** Start a sign-in. A user has at most one pending sign-in; a new one cancels the previous. */
export async function startByokLogin(userId: string, input: ByokLoginInput): Promise<ByokLogin> {
  const previousId = await redis.get(userLoginKey(userId));
  const previous = previousId ? await read(previousId) : null;
  if (previous && isPending(previous)) await cancel(previous);

  const method = input.method ?? "device";
  const login: StoredLogin = {
    id: randomUUID(),
    userId,
    kind: input.kind,
    name: input.name,
    method,
    state: "starting",
    userCode: null,
    verificationUri: null,
    authorizationUrl: null,
    expiresAt: new Date(Date.now() + LOGIN_WINDOW_MS).toISOString(),
    error: null,
    provider: null,
    heartbeatAt: Date.now(),
  };
  await redis.set(userLoginKey(userId), login.id, "EX", LOGIN_TTL_SEC);

  if (method === "callback") {
    const authorization = createByokAuthorization(input.kind);
    const waiting: StoredLogin = {
      ...login,
      state: "waiting",
      authorizationUrl: authorization.url,
      authorization: box.seal(JSON.stringify(authorization), authorizationOwner(login)),
    };
    await save(waiting);
    return toView(waiting);
  }

  await save(login);
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, DEVICE_CODE_WAIT_MS);
    runLogin(login, new AbortController(), () => {
      clearTimeout(timer);
      resolve();
    }).catch((error) => logger.error("[BYOK] sign-in could not record its state", { loginId: login.id, error }));
  });
  return getByokLogin(userId, login.id) as Promise<ByokLogin>;
}

export async function getByokLogin(userId: string, id: string): Promise<ByokLogin | null> {
  const login = await read(id);
  if (!login || login.userId !== userId) return null;
  if (login.method === "device" && isPending(login) && Date.now() - login.heartbeatAt > STALE_AFTER_MS) {
    return toView({ ...login, state: "failed", error: "Sign-in was interrupted. Start again." });
  }
  return toView(login);
}

/**
 * Finish a sign-in link with the address the provider redirected to. An address
 * the user can correct is a 400 and keeps the sign-in waiting.
 */
export async function completeByokLogin(userId: string, id: string, callbackUrl: string): Promise<ByokLogin | null> {
  const login = await read(id);
  if (!login || login.userId !== userId) return null;
  if (login.method !== "callback" || !login.authorization) throw new ByokRequestError(409, "This sign-in uses a device code");
  if (login.state !== "waiting") return toView(login);
  if (!await redis.set(completingKey(id), "1", "EX", 60, "NX")) throw new ByokRequestError(409, "This sign-in is already being completed");
  try {
    const authorization = JSON.parse(box.open(login.authorization, authorizationOwner(login))) as ByokAuthorization;
    const credential = await completeByokAuthorization(login.kind, callbackUrl, authorization, AbortSignal.timeout(30_000));
    const provider = await finishLogin(login, credential);
    if (!provider) return toView({ ...login, state: "cancelled", authorization: undefined });
    const completed: StoredLogin = { ...login, state: "completed", provider, authorization: undefined };
    await save(completed);
    return toView(completed);
  } catch (error) {
    if (error instanceof ByokCallbackError) throw new ByokRequestError(400, error.message);
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("[BYOK] sign-in link failed", { loginId: id, kind: login.kind, error: message });
    const failed: StoredLogin = { ...login, state: "failed", error: message, authorization: undefined };
    await save(failed);
    return toView(failed);
  } finally {
    await redis.del(completingKey(id));
  }
}

export async function cancelByokLogin(userId: string, id: string): Promise<ByokLogin | null> {
  const login = await read(id);
  if (!login || login.userId !== userId) return null;
  const view = await getByokLogin(userId, id);
  if (!view || !isPending(view)) return view;
  return await cancel(login) ? { ...view, state: "cancelled" } : view;
}
