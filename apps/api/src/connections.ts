import { randomBytes } from "node:crypto";
import { configuredConnectors, ConnectionError, connectionsChangedEvent, createConnections, createConnectionsSecretBox, oauthClients } from "@cohub/core/connections";
import { spaceChannels } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import {
  CONNECTION_AUTHORIZATION_PARAM,
  CONNECTION_ERROR_CODES as CODES,
  CONNECTION_ERROR_PARAM,
  isChannelConnectorId,
  type Connection,
  type ConnectionAuthorization,
  type ConnectionAuthorizationInput,
  type ConnectionAuthorizationStatus,
  type ConnectionCreateInput,
  type ConnectorId,
} from "@cohub/protocol";
import { eq } from "drizzle-orm";
import { announceChannels } from "./channel-events.js";
import { getChannelHealthMap } from "./channel-health.js";
import { syncListeners } from "./channel-listeners.js";
import { dispatchRealtimeEvent } from "./channels.js";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { redisCommandClient as redis } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-api" });

export const CONNECTION_CALLBACK_PATH = "/api/connections/oauth/callback";
export const redirectUri = `${config.apiOrigin}${CONNECTION_CALLBACK_PATH}`;
const defaultReturnTo = `${config.connectionReturnOrigins.defaultOrigin}/spaces/connections`;

const AUTHORIZATION_TTL_SEC = 10 * 60;
const authorizationKey = (id: string) => `connections:authorization:v1:${id}`;
const completingKey = (id: string) => `connections:authorization:v1:${id}:completing`;
const redeemedKey = (id: string) => `connections:authorization:v1:${id}:redeemed`;
const scanningKey = (id: string) => `connections:authorization:v1:${id}:scanning`;
const SCAN_LOCK_SEC = 40;

const box = createConnectionsSecretBox(config.appEncryptionKey);

export async function publishConnectionsChanged(userId: string): Promise<void> {
  try {
    await dispatchRealtimeEvent(await connectionsChangedEvent(connections, userId));
  } catch (error) {
    logger.warn("[Connections] failed to publish change", { userId, error });
  }
}

/** A connection was signed in again or stopped working: its listener restarts with the new sign-in, or stops. */
async function connectionChanged(connection: Pick<Connection, "id" | "connector">, userId: string): Promise<void> {
  if (isChannelConnectorId(connection.connector)) {
    await syncListeners([connection.id]).catch((error) => logger.warn("[Connections] failed to sync the listener", { connectionId: connection.id, error }));
    const bound = await db.select({ spaceId: spaceChannels.spaceId }).from(spaceChannels).where(eq(spaceChannels.connectionId, connection.id))
      .catch((error) => {
        logger.warn("[Connections] failed to find the Spaces to tell", { connectionId: connection.id, error });
        return [];
      });
    announceChannels(bound.map((channel) => channel.spaceId), []);
  }
  await publishConnectionsChanged(userId);
}

export const connections = createConnections({
  db,
  box,
  connectors: configuredConnectors(config),
  clients: {
    ...oauthClients({
      google: [config.googleConnectorClientId, config.googleConnectorClientSecret],
      discord: [config.discordClientId, config.discordClientSecret],
      slack_bot: [config.slackSigningSecret && config.slackClientId, config.slackClientSecret],
    }),
    ...(config.githubAppSlug && config.githubWebhookSecret && config.githubClientId && config.githubClientSecret ? {
      github: {
        clientId: config.githubClientId, clientSecret: config.githubClientSecret,
        installationUrl: `https://github.com/apps/${encodeURIComponent(config.githubAppSlug)}/installations/new`,
      },
    } : {}),
  },
  onChanged: (userId, connection) => void connectionChanged(connection, userId),
  health: getChannelHealthMap,
});

type StoredAuthorization = {
  userId: string;
  connector: ConnectorId;
  scopes: string[];
  returnTo: string;
  codeVerifier: string | null;
  fields: string | null;
  /** A consent the service's mobile app returns, which grant takes the code of. */
  appRedirectUri?: string;
  installationId?: string;
  target?: string;
  code?: string;
  completionId?: string;
  connectionId?: string;
  error?: string;
  /** A QR sign-in: the sealed code and cursor, and where the scan stands. */
  scan?: string;
  scanState?: "scanned" | "code_required";
};

type Scan = { code: string; cursor?: string };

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
  const url = URL.parse(value);
  if (!url) throw new ConnectionError(400, CODES.inputInvalid, "returnTo must be an absolute URL");
  if (!config.connectionReturnOrigins.allows(url)) {
    throw new ConnectionError(400, CODES.inputInvalid, "returnTo must be on an allowed origin");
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
  const started = await connections.authorize({
    userId,
    connector: input.connector,
    scopes: input.scopes,
    fields: input.fields,
    connection: input.connection,
    state: id,
    redirectUri,
    mobile: input.mobile,
  });
  const { url, codeVerifier, scopes, fields, scan } = started;
  await create(id, {
    userId,
    connector: input.connector,
    scopes,
    returnTo,
    codeVerifier: codeVerifier ? box.seal(codeVerifier, sealContext(id)) : null,
    fields: Object.keys(fields).length ? box.seal(JSON.stringify(fields), sealContext(id)) : null,
    ...(input.connection ? { target: input.connection } : {}),
    ...(started.redirectUri !== redirectUri ? { appRedirectUri: started.redirectUri } : {}),
    ...(scan ? { scan: box.seal(JSON.stringify({ code: scan } satisfies Scan), sealContext(id)) } : {}),
  });
  return { id, connector: input.connector, url, expiresAt: new Date(Date.now() + AUTHORIZATION_TTL_SEC * 1000).toISOString() };
}

export async function receiveConnectionCallback(query: { state?: string; code?: string; error?: string; installationId?: string }): Promise<string> {
  const pending = query.state ? await read(query.state) : null;
  if (!query.state || !pending || pending.code || pending.connectionId || pending.appRedirectUri) return withParam(defaultReturnTo, CONNECTION_ERROR_PARAM, "expired");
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
    installationId: pending.connector === "github" && /^\d+$/.test(query.installationId ?? "") ? query.installationId : undefined,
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

/** One request at a time asks the service: it holds the request open until the scan moves on. */
async function advanceScan(id: string, started: StoredAuthorization, verifyCode?: string): Promise<ConnectionAuthorizationStatus> {
  let pending = started;
  const status = (state: ConnectionAuthorizationStatus["state"], extra: Partial<ConnectionAuthorizationStatus> = {}): ConnectionAuthorizationStatus =>
    ({ id, connector: pending.connector, state, connection: null, error: null, ...extra });
  const standing = () => status(pending.scanState === "scanned" ? "consented" : pending.scanState ?? "pending");
  const settled = async () => {
    if (pending.error) return status("failed", { error: pending.error });
    if (!pending.connectionId) return null;
    const connection = await connections.get(pending.userId, pending.connectionId).catch(() => null);
    return connection ? status("completed", { connection }) : status("failed", { error: CODES.notFound });
  };
  const done = await settled();
  if (done) return done;
  if (pending.scanState === "code_required" && !verifyCode) return standing();
  if (await redis.set(scanningKey(id), "1", "EX", SCAN_LOCK_SEC, "NX") !== "OK") {
    if (verifyCode) throw new ConnectionError(409, CODES.authorizationInvalid, "This authorization is already being completed");
    return standing();
  }
  try {
    pending = await read(id) ?? pending;
    const concurrent = await settled();
    if (concurrent) return concurrent;
    const scan = JSON.parse(box.open(pending.scan as string, sealContext(id))) as Scan;
    const result = await connections.scan({ userId: pending.userId, connector: pending.connector, ...scan, verifyCode, connection: pending.target });
    if (result.state === "completed") {
      await update(id, { ...pending, scanState: undefined, connectionId: result.connection.id });
      await connectionChanged(result.connection, pending.userId);
      return status("completed", { connection: result.connection });
    }
    if (result.state === "failed") {
      await update(id, { ...pending, scanState: undefined, error: result.reason });
      return status("failed", { error: result.reason });
    }
    const scanState = result.state === "pending" ? undefined : result.state;
    if (result.cursor || scanState !== pending.scanState) {
      await update(id, {
        ...pending,
        scanState,
        ...(result.cursor ? { scan: box.seal(JSON.stringify({ ...scan, cursor: result.cursor } satisfies Scan), sealContext(id)) } : {}),
      });
    }
    return status(scanState === "scanned" ? "consented" : scanState ?? "pending");
  } finally {
    await redis.del(scanningKey(id));
  }
}

async function readStarted(userId: string, id: string): Promise<StoredAuthorization> {
  const pending = await read(id);
  if (!pending || pending.userId !== userId || pending.code || (pending.connectionId && !pending.scan)) {
    throw new ConnectionError(404, CODES.authorizationInvalid, "Authorization not found or expired");
  }
  return pending;
}

export async function submitConnectionAuthorizationCode(userId: string, id: string, code: string): Promise<ConnectionAuthorizationStatus> {
  const pending = await readStarted(userId, id);
  if (!pending.scan || pending.error || pending.connectionId) {
    throw new ConnectionError(400, CODES.authorizationInvalid, "This authorization is not waiting for a code");
  }
  return advanceScan(id, pending, code);
}

export async function getConnectionAuthorization(userId: string, id: string): Promise<ConnectionAuthorizationStatus> {
  const pending = await readStarted(userId, id);
  const status = (state: ConnectionAuthorizationStatus["state"], extra: Partial<ConnectionAuthorizationStatus> = {}): ConnectionAuthorizationStatus =>
    ({ id, connector: pending.connector, state, connection: null, error: null, ...extra });
  if (pending.scan) return advanceScan(id, pending);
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
        redirectUri: current.appRedirectUri ?? redirectUri,
        scopes: current.scopes,
        fields: {
          ...(current.fields ? JSON.parse(box.open(current.fields, sealContext(id))) as Record<string, string> : {}),
          ...(current.installationId ? { installationId: current.installationId } : {}),
        },
        connection: current.target,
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
  await connectionChanged(connection, userId);
  return connection;
}

/** Completes a consent the service's mobile app returned, with the code the app received. */
export async function grantConnectionAuthorization(userId: string, id: string, code: string): Promise<Connection> {
  const pending = await readStarted(userId, id);
  if (!pending.appRedirectUri || pending.error) {
    throw new ConnectionError(400, CODES.authorizationInvalid, "This authorization is not waiting for an app's code");
  }
  if (await redis.set(redeemedKey(id), "1", "EX", AUTHORIZATION_TTL_SEC, "NX") !== "OK") {
    throw new ConnectionError(409, CODES.authorizationInvalid, "This authorization is already being completed");
  }
  await update(id, { ...pending, code: box.seal(code, sealContext(id)) });
  return completeConnectionAuthorization(userId, id);
}

export async function createConnection(userId: string, input: ConnectionCreateInput): Promise<Connection> {
  const connection = await connections.create({ userId, connector: input.connector, fields: input.fields, connection: input.connection });
  await connectionChanged(connection, userId);
  return connection;
}
