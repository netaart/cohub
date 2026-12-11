import { randomBytes } from "node:crypto";
import { ConnectionError, connectionsChangedEvent, createConnections, createConnectionsSecretBox } from "@cohub/core/connections";
import { createLogger } from "@cohub/infra/logging";
import {
  CONNECTION_AUTHORIZATION_PARAM,
  CONNECTION_ERROR_CODES as CODES,
  CONNECTION_ERROR_PARAM,
  type Connection,
  type ConnectionAuthorization,
  type ConnectionAuthorizationInput,
  type ConnectionAuthorizationStatus,
  type ConnectionCreateInput,
  type ConnectorId,
} from "@cohub/protocol";
import { dispatchRealtimeEvent } from "./channels.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { redisCommandClient as redis } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });

export const CONNECTION_CALLBACK_PATH = "/api/connections/oauth/callback";
export const redirectUri = `${config.apiOrigin}${CONNECTION_CALLBACK_PATH}`;
const defaultReturnTo = `${config.connectionReturnOrigins[0]}/spaces/connections`;

const AUTHORIZATION_TTL_SEC = 10 * 60;
const authorizationKey = (id: string) => `connections:authorization:v1:${id}`;
const completingKey = (id: string) => `connections:authorization:v1:${id}:completing`;
const redeemedKey = (id: string) => `connections:authorization:v1:${id}:redeemed`;

const box = createConnectionsSecretBox(config.appEncryptionKey);

export async function publishConnectionsChanged(userId: string): Promise<void> {
  try {
    await dispatchRealtimeEvent(await connectionsChangedEvent(connections, userId));
  } catch (error) {
    logger.warn("[Connections] failed to publish change", { userId, error });
  }
}

export const connections = createConnections({
  db,
  box,
  clients: config.discordClientId && config.discordClientSecret
    ? { discord: { clientId: config.discordClientId, clientSecret: config.discordClientSecret } }
    : {},
  onChanged: (userId) => void publishConnectionsChanged(userId),
});

type StoredAuthorization = {
  userId: string;
  connector: ConnectorId;
  scopes: string[];
  returnTo: string;
  codeVerifier: string | null;
  fields: string | null;
  code?: string;
  completionId?: string;
  connectionId?: string;
  error?: string;
};

const sealContext = (id: string) => `authorization\0${id}`;
const newId = () => randomBytes(24).toString("base64url");

async function read(id: string): Promise<StoredAuthorization | null> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(id)) return null;
  const raw = await redis.get(authorizationKey(id));
  return raw ? JSON.parse(raw) as StoredAuthorization : null;
}

const create = (id: string, value: StoredAuthorization) =>
  redis.set(authorizationKey(id), JSON.stringify(value), "EX", AUTHORIZATION_TTL_SEC);
const update = (id: string, value: StoredAuthorization) =>
  redis.set(authorizationKey(id), JSON.stringify(value), "KEEPTTL", "XX");

function resolveReturnTo(value: string | undefined): string {
  if (!value) return defaultReturnTo;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConnectionError(400, CODES.inputInvalid, "returnTo must be an absolute URL");
  }
  if (!config.connectionReturnOrigins.includes(url.origin)) {
    throw new ConnectionError(400, CODES.inputInvalid, `returnTo must be on one of: ${config.connectionReturnOrigins.join(", ")}`);
  }
  return url.toString();
}

function withParam(target: string, key: string, value: string): string {
  const url = new URL(target);
  url.searchParams.delete(CONNECTION_AUTHORIZATION_PARAM);
  url.searchParams.delete(CONNECTION_ERROR_PARAM);
  url.searchParams.set(key, value);
  return url.toString();
}

export async function startConnectionAuthorization(userId: string, input: ConnectionAuthorizationInput): Promise<ConnectionAuthorization> {
  const returnTo = resolveReturnTo(input.returnTo);
  const id = newId();
  const { url, codeVerifier, scopes, fields } = await connections.authorize({
    userId,
    connector: input.connector,
    scopes: input.scopes,
    fields: input.fields,
    connection: input.connection,
    state: id,
    redirectUri,
  });
  await create(id, {
    userId,
    connector: input.connector,
    scopes,
    returnTo,
    codeVerifier: codeVerifier ? box.seal(codeVerifier, sealContext(id)) : null,
    fields: Object.keys(fields).length ? box.seal(JSON.stringify(fields), sealContext(id)) : null,
  });
  return { id, connector: input.connector, url, expiresAt: new Date(Date.now() + AUTHORIZATION_TTL_SEC * 1000).toISOString() };
}

export async function receiveConnectionCallback(query: { state?: string; code?: string; error?: string }): Promise<string> {
  const pending = query.state ? await read(query.state) : null;
  if (!query.state || !pending || pending.code || pending.connectionId) return withParam(defaultReturnTo, CONNECTION_ERROR_PARAM, "expired");
  if (await redis.set(redeemedKey(query.state), "1", "EX", AUTHORIZATION_TTL_SEC, "NX") !== "OK") {
    return withParam(defaultReturnTo, CONNECTION_ERROR_PARAM, "expired");
  }
  if (!query.code) {
    const error = query.error || "cancelled";
    await update(query.state, { ...pending, codeVerifier: null, fields: null, error });
    return withParam(pending.returnTo, CONNECTION_ERROR_PARAM, error);
  }
  const completionId = newId();
  const reseal = (value: string | null) => value ? box.seal(box.open(value, sealContext(query.state as string)), sealContext(completionId)) : null;
  const completion: StoredAuthorization = {
    ...pending,
    code: box.seal(query.code, sealContext(completionId)),
    codeVerifier: reseal(pending.codeVerifier),
    fields: reseal(pending.fields),
  };
  const results = await redis.multi()
    .set(authorizationKey(completionId), JSON.stringify(completion), "EX", AUTHORIZATION_TTL_SEC)
    .set(authorizationKey(query.state), JSON.stringify({ ...pending, codeVerifier: null, fields: null, completionId }), "EX", AUTHORIZATION_TTL_SEC, "XX")
    .exec();
  if (results?.[1]?.[1] !== "OK") return withParam(pending.returnTo, CONNECTION_ERROR_PARAM, "expired");
  return withParam(pending.returnTo, CONNECTION_AUTHORIZATION_PARAM, completionId);
}

export async function getConnectionAuthorization(userId: string, id: string): Promise<ConnectionAuthorizationStatus> {
  const pending = await read(id);
  if (!pending || pending.userId !== userId || pending.code || pending.connectionId) {
    throw new ConnectionError(404, CODES.authorizationInvalid, "Authorization not found or expired");
  }
  const status = (state: ConnectionAuthorizationStatus["state"], extra: Partial<ConnectionAuthorizationStatus> = {}): ConnectionAuthorizationStatus =>
    ({ id, connector: pending.connector, state, connection: null, error: null, ...extra });
  if (pending.error) return status("failed", { error: pending.error });
  if (!pending.completionId) return status("pending");
  const completion = await read(pending.completionId);
  if (completion?.connectionId) {
    const connection = await connections.get(userId, completion.connectionId).catch(() => null);
    return connection ? status("completed", { connection }) : status("failed", { error: CODES.notFound });
  }
  if (completion?.code) return status("consented");
  return status("failed", { error: completion?.error ?? "expired" });
}

export async function completeConnectionAuthorization(userId: string, id: string): Promise<Connection> {
  const expired = () => new ConnectionError(404, CODES.authorizationInvalid, "This authorization expired or was not finished. Connect again.");
  const stored = await read(id);
  if (!stored || !(stored.code || stored.connectionId)) throw expired();
  if (stored.userId === userId && stored.connectionId) return connections.get(userId, stored.connectionId);
  if (await redis.set(completingKey(id), "1", "EX", 60, "NX") !== "OK") {
    throw new ConnectionError(409, CODES.authorizationInvalid, "This authorization is already being completed");
  }
  let connection: Connection;
  try {
    const current = await read(id);
    if (!current || !(current.code || current.connectionId)) throw expired();
    if (current.userId !== userId) {
      if (current.code) await update(id, { ...current, code: undefined, codeVerifier: null, fields: null, error: CODES.authorizationForbidden }).catch(() => undefined);
      throw new ConnectionError(403, CODES.authorizationForbidden, "This authorization was started by another Cohub account. Connect again from the account you want to use.");
    }
    if (current.connectionId) return await connections.get(userId, current.connectionId);
    try {
      connection = await connections.connect({
        userId,
        connector: current.connector,
        code: box.open(current.code as string, sealContext(id)),
        codeVerifier: current.codeVerifier ? box.open(current.codeVerifier, sealContext(id)) : null,
        redirectUri,
        scopes: current.scopes,
        fields: current.fields ? JSON.parse(box.open(current.fields, sealContext(id))) as Record<string, string> : {},
      });
    } catch (error) {
      await update(id, { ...current, code: undefined, codeVerifier: null, fields: null, error: error instanceof ConnectionError ? error.code : CODES.providerError })
        .catch(() => undefined);
      throw error;
    }
    await update(id, { ...current, code: undefined, codeVerifier: null, fields: null, connectionId: connection.id }).catch((error) =>
      logger.warn("[Connections] failed to record a completed authorization", { error }));
  } finally {
    await redis.del(completingKey(id));
  }
  await publishConnectionsChanged(userId);
  return connection;
}

export async function createConnection(userId: string, input: ConnectionCreateInput): Promise<Connection> {
  const connection = await connections.create({ userId, connector: input.connector, fields: input.fields, connection: input.connection });
  await publishConnectionsChanged(userId);
  return connection;
}
