import { randomUUID } from "node:crypto";
import {
  ByokRequestError,
  byokProviderAudience,
  createByokSecretBox,
  createByokVault,
  listByokRuntimeProviders,
  publishByokProvidersChanged,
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
import { redisCommandClient as redis } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });

const box = createByokSecretBox(config.appEncryptionKey);

export const publishByokChanged = (userIds: Iterable<string>) =>
  publishByokProvidersChanged(db, userIds, dispatchRealtimeEvent).catch((error) => {
    logger.warn("[BYOK] failed to publish provider change", { error });
  });

export const byokVault = createByokVault(db, box, { onChanged: (userIds) => void publishByokChanged(userIds) });

const LOGIN_TTL_SEC = 20 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const HEARTBEAT_MS = 3_000;
const STALE_AFTER_MS = 20_000;
const DEVICE_CODE_WAIT_MS = 15_000;

const loginKey = (id: string) => `byok:login:v1:${id}`;
const cancelKey = (id: string) => `byok:login:v1:${id}:cancel`;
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

/** Save the signed-in provider with its discovered models; discovery failing keeps pi's catalog. */
async function finishLogin(login: StoredLogin, credential: OAuthCredential) {
  const models = await discoverByokModels(login.kind, credential, AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS)).catch((error) => {
    logger.warn("[BYOK] model discovery failed at sign-in", { loginId: login.id, kind: login.kind, error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  const provider = await saveByokProvider(db, box, { userId: login.userId, name: login.name, kind: login.kind, credential, models });
  const saved = (await listByokRuntimeProviders(db, login.userId)).find((item) => item.name === login.name);
  await publishByokChanged(saved ? await byokProviderAudience(db, saved.id) : [login.userId]);
  return provider;
}

async function save(login: StoredLogin) {
  await redis.set(loginKey(login.id), JSON.stringify(login), "EX", LOGIN_TTL_SEC);
}

async function read(id: string): Promise<StoredLogin | null> {
  const raw = await redis.get(loginKey(id));
  return raw ? JSON.parse(raw) as StoredLogin : null;
}

/** Ask a running sign-in to stop; the process running it settles the state. */
async function requestCancel(id: string) {
  await redis.set(cancelKey(id), "1", "EX", LOGIN_TTL_SEC);
}

async function runLogin(login: StoredLogin, controller: AbortController, onDeviceCode: () => void) {
  let current = login;
  const update = async (patch: Partial<StoredLogin>) => {
    current = { ...current, ...patch, heartbeatAt: Date.now() };
    await save(current);
  };
  const heartbeat = setInterval(() => {
    void (async () => {
      if (await redis.get(cancelKey(login.id))) controller.abort(new LoginStop("cancelled", "Sign-in cancelled"));
      else await update({});
    })().catch((error) => logger.warn("[BYOK] sign-in heartbeat failed", { loginId: login.id, error }));
  }, HEARTBEAT_MS);
  const timeout = setTimeout(() => controller.abort(new LoginStop("failed", "Sign-in expired. Start again.")), LOGIN_WINDOW_MS);

  try {
    const credential = await runByokDeviceLogin(login.kind, {
      signal: controller.signal,
      onDeviceCode: (code) => {
        void update({ state: "waiting", userCode: code.userCode, verificationUri: code.verificationUri, expiresAt: code.expiresAt.toISOString() })
          .finally(onDeviceCode);
      },
    });
    const provider = await finishLogin(login, credential);
    await update({ state: "completed", provider });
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

/** Stop a user's pending sign-in: a device-code one through the process running it, a link at once. */
async function cancel(login: StoredLogin) {
  if (login.method === "callback") await save({ ...login, state: "cancelled" });
  else await requestCancel(login.id);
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
  await cancel(login);
  return { ...view, state: "cancelled" };
}
