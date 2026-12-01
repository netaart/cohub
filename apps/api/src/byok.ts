import { randomUUID } from "node:crypto";
import {
  byokProviderAudience,
  createByokSecretBox,
  createByokVault,
  listByokRuntimeProviders,
  publishByokProvidersChanged,
  saveByokProvider,
} from "@cohub/core/byok";
import { createLogger } from "@cohub/infra/logging";
import { runByokLogin } from "@cohub/model-runtime/byok";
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

type StoredLogin = ByokLogin & { userId: string; heartbeatAt: number };

const isPending = (login: ByokLogin) => login.state === "starting" || login.state === "waiting";

class LoginStop extends Error {
  constructor(readonly state: "cancelled" | "failed", message: string) {
    super(message);
  }
}

function toView(login: StoredLogin): ByokLogin {
  const { userId, heartbeatAt, ...view } = login;
  return view;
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
    const credential = await runByokLogin(login.kind, {
      signal: controller.signal,
      onDeviceCode: (code) => {
        const expiresAt = new Date(Date.now() + (code.expiresInSeconds ?? LOGIN_WINDOW_MS / 1000) * 1000).toISOString();
        void update({ state: "waiting", userCode: code.userCode, verificationUri: code.verificationUri, expiresAt })
          .finally(onDeviceCode);
      },
    });
    const provider = await saveByokProvider(db, box, { userId: login.userId, name: login.name, kind: login.kind, credential });
    await update({ state: "completed", provider });
    const saved = (await listByokRuntimeProviders(db, login.userId)).find((item) => item.name === login.name);
    await publishByokChanged(saved ? await byokProviderAudience(db, saved.id) : [login.userId]);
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

/** Start a device-code sign-in. A user has at most one running sign-in; a new one cancels the previous. */
export async function startByokLogin(userId: string, input: ByokLoginInput): Promise<ByokLogin> {
  const previous = await redis.get(userLoginKey(userId));
  if (previous) await requestCancel(previous);

  const login: StoredLogin = {
    id: randomUUID(),
    userId,
    kind: input.kind,
    name: input.name,
    state: "starting",
    userCode: null,
    verificationUri: null,
    expiresAt: new Date(Date.now() + LOGIN_WINDOW_MS).toISOString(),
    error: null,
    provider: null,
    heartbeatAt: Date.now(),
  };
  await save(login);
  await redis.set(userLoginKey(userId), login.id, "EX", LOGIN_TTL_SEC);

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
  if (isPending(login) && Date.now() - login.heartbeatAt > STALE_AFTER_MS) {
    return toView({ ...login, state: "failed", error: "Sign-in was interrupted. Start again." });
  }
  return toView(login);
}

export async function cancelByokLogin(userId: string, id: string): Promise<ByokLogin | null> {
  const login = await getByokLogin(userId, id);
  if (!login) return null;
  if (!isPending(login)) return login;
  await requestCancel(id);
  return { ...login, state: "cancelled" };
}
