import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { spaceChannels, spaces, userConnections } from "@cohub/db";
import {
  capabilityLevels,
  capabilityScopes,
  CONNECTION_ACTION_FILE_MAX_BYTES,
  CONNECTION_ERROR_CODES as CODES,
  CONNECTION_NAME_MAX_LENGTH,
  isChannelConnectorId,
  isConnectorId,
  type ChannelConnectorId,
  type Connection,
  type ConnectionChannel,
  type ConnectionRepositoryAccess,
  type Connector,
  type ConnectorId,
} from "@cohub/protocol";
import type { ChannelHealth } from "@cohub/protocol/gateway";
import * as z from "zod";
import { createSecretBox, type SecretBox } from "../security/secret-box.js";
import {
  CredentialsRejectedError,
  ServiceResponseError,
  type ConnectedAccount,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorFields,
  type ConnectorUpload,
  type IssuedToken,
  type ListedChat,
  type OAuthClientCredentials,
  type OAuthConnectorAuth,
  type QrScan,
} from "./connector.js";
import { ConnectionError } from "./errors.js";
import { actionBelongsToMailCapability, mailChannelActions } from "./feishu/user.js";
import { repository } from "./github/api.js";
import {
  OAuthGrantError,
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshOAuthTokens,
  resolveScopes,
  revokeOAuthToken,
  type OAuthTokens,
} from "./oauth.js";
import { CONNECTORS, describeConnector } from "./registry.js";

export type ConnectionsDb = PostgresJsDatabase<Record<string, unknown>>;

type Row = typeof userConnections.$inferSelect;
type Key = Pick<Row, "userId" | "connector" | "accountId">;
type Sealed = { accessToken: string; refreshToken: string | null; fields?: ConnectorFields };
type SplitFields = { settings: ConnectorFields; secrets: ConnectorFields };

/** What a listener signs in with: the connection's fields and its access token. */
export type ListenerSignIn = {
  userId: string;
  connector: ChannelConnectorId;
  accountId: string;
  credentials: ConnectorFields & { accessToken: string };
};

export type ConnectionScan =
  | { state: "pending" | "scanned" | "code_required"; cursor?: string }
  | { state: "failed"; reason: string }
  | { state: "completed"; connection: Connection };

const REFRESH_LEAD_MS = 5 * 60 * 1000;
const RENEW_LEAD_MS = 2 * 24 * 60 * 60 * 1000;
const REFRESH_CLAIM_STALE_MS = 60 * 1000;
const CLAIM_POLL_MS = 250;
const REQUEST_TIMEOUT_MS = 15_000;
const FILE_TIMEOUT_MS = 120_000;
const LAST_USED_RESOLUTION_MS = 60 * 1000;
const RENEW_BATCH = 100;
const RENEW_CONCURRENCY = 8;
const FIELD_MAX_LENGTH = 256;
const EXCLUSIVE_KEY_CONSTRAINT = "v2_uq_user_connections_exclusive_key";

export const CONNECTIONS_RENEW_JOB = "connections.renew";
export const CONNECTIONS_RENEW_SCHEDULER_ID = "connections-renew";
export const CONNECTIONS_RENEW_INTERVAL_MS = 60 * 60 * 1000;

export const createConnectionsSecretBox = (key: string) => createSecretBox(key, "cohub/user-connections/v1");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = (ms = REQUEST_TIMEOUT_MS) => AbortSignal.timeout(ms);
const secretContext = (key: Key) => `${key.userId}\0${key.connector}\0${key.accountId}`;
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

function isExclusiveConflict(error: unknown): boolean {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const record = current as { code?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    if (record.code === "23505") return (record.constraint_name ?? record.constraint) === EXCLUSIVE_KEY_CONSTRAINT;
    current = record.cause;
  }
  return false;
}

function toConnection(row: Row, channels: ConnectionChannel[] = [], health: ChannelHealth | null = null): Connection {
  return {
    id: row.id,
    connector: row.connector,
    accountId: row.accountId,
    label: row.label,
    name: row.name,
    avatarUrl: row.avatarUrl,
    scopes: row.scopes,
    settings: row.settings,
    status: row.status,
    error: row.error,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    channels,
    health: channels.length > 0 ? health : null,
  };
}

function renewAt(tokens: OAuthTokens): Date | null {
  if (!tokens.refreshToken) return null;
  if (tokens.refreshExpiresAt) {
    return new Date(tokens.refreshExpiresAt - Math.min(RENEW_LEAD_MS, (tokens.refreshExpiresAt - Date.now()) / 2));
  }
  return tokens.expiresAt ? new Date(tokens.expiresAt) : null;
}

async function inPool<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await run(items[next++] as T);
  }));
}

function missingScopesMessage(connector: ConnectorDefinition, connectionId: string, action: string, missing: readonly string[]) {
  const access = (connector.capabilities ?? []).flatMap((capability) => {
    if (connector.id === "feishu" && capability.id.startsWith("mail") && !actionBelongsToMailCapability(action, capability.id)) return [];
    const theirs = missing.filter((scope) => capabilityScopes(capability, "write").includes(scope));
    const level = capabilityLevels(capability).find((candidate) => theirs.every((scope) => capabilityScopes(capability, candidate).includes(scope)));
    return theirs.length > 0 && level ? [`${capability.id}:${level}`] : [];
  });
  const grant = access.length > 0
    ? `cohub connections connect ${connector.id} --connection ${connectionId} --access ${access.join(" ")}`
    : `cohub connections connect ${connector.id} --connection ${connectionId} --scope ${missing.join(" ")}`;
  return `${action} needs ${missing.join(", ")}${access.length > 0 ? ` (${access.join(", ")})` : ""}. Grant it: ${grant}`;
}

export const exclusiveKeyOf = (connector: ConnectorId, accountId: string) => `${connector}:${accountId}`;

export function oauthClients(pairs: Partial<Record<ConnectorId, [string | undefined, string | undefined]>>): Partial<Record<ConnectorId, OAuthClientCredentials>> {
  return Object.fromEntries(Object.entries(pairs).flatMap(([id, [clientId, clientSecret] = [undefined, undefined]]) =>
    clientId && clientSecret ? [[id, { clientId, clientSecret }]] : []));
}

export type ConnectionsOptions = {
  db: ConnectionsDb;
  box: SecretBox;
  clients: Partial<Record<ConnectorId, OAuthClientCredentials>>;
  fetch?: typeof fetch;
  connectors?: Record<ConnectorId, ConnectorDefinition>;
  /** A connection changed on its own: it must be signed in again, or its service reports different scopes. */
  onChanged?: (userId: string, connection: Pick<Connection, "id" | "connector">) => void;
  health?: (connectionIds: string[]) => Promise<Map<string, ChannelHealth | null>>;
};

export type Connections = ReturnType<typeof createConnections>;

export function createConnections(options: ConnectionsOptions) {
  const { db, box, clients } = options;
  const connectors = options.connectors ?? CONNECTORS;
  const fetcher = options.fetch ?? fetch;
  let catalog: Connector[] | undefined;

  const open = (row: Row) => JSON.parse(box.open(row.secret, secretContext(row))) as Sealed;
  const seal = (key: Key, tokens: Pick<Sealed, "accessToken" | "refreshToken">, fields: ConnectorFields | undefined) =>
    box.seal(JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, ...(fields && Object.keys(fields).length ? { fields } : {}) } satisfies Sealed), secretContext(key));
  const fieldsOf = (row: Row, sealed: Sealed): ConnectorFields => ({ ...row.settings, ...sealed.fields });

  function split(connector: ConnectorDefinition, fields: ConnectorFields): SplitFields {
    const settings: ConnectorFields = {};
    const secrets: ConnectorFields = {};
    for (const field of connector.fields) {
      const value = fields[field.key];
      if (value !== undefined) (field.secret ? secrets : settings)[field.key] = value;
    }
    return { settings, secrets };
  }

  const available = (connector: ConnectorDefinition) =>
    connector.auth.type !== "oauth" || Boolean(connector.auth.client) || Boolean(clients[connector.id]);

  function connectorOf(id: string): ConnectorDefinition {
    const connector = isConnectorId(id) ? connectors[id] : undefined;
    if (!connector) throw new ConnectionError(400, CODES.inputInvalid, `Unknown connector "${id}". Available: ${Object.keys(connectors).join(", ")}`);
    return connector;
  }

  function oauthOf(connector: ConnectorDefinition): OAuthConnectorAuth {
    if (connector.auth.type !== "oauth") {
      throw new ConnectionError(400, CODES.inputInvalid, `${connector.name} does not connect on a consent page`);
    }
    return connector.auth;
  }

  function tokenCall(connector: ConnectorDefinition, fields: ConnectorFields) {
    const auth = oauthOf(connector);
    const client = auth.client ? auth.client(fields) : clients[connector.id];
    if (!client) throw new ConnectionError(503, CODES.connectorUnavailable, `${connector.name} connections are not configured on this server`);
    return { auth, client, settings: split(connector, fields).settings, fetch: fetcher, signal: timeout() };
  }

  async function present(rows: Row[]): Promise<Connection[]> {
    if (rows.length === 0) return [];
    const used = await db.select({ connectionId: spaceChannels.connectionId, spaceId: spaceChannels.spaceId, spaceName: spaces.name, scope: spaceChannels.scope })
      .from(spaceChannels)
      .innerJoin(spaces, eq(spaces.id, spaceChannels.spaceId))
      .where(inArray(spaceChannels.connectionId, rows.map((row) => row.id)))
      .orderBy(asc(spaceChannels.createdAt));
    const channelsOf = new Map<string, ConnectionChannel[]>();
    for (const { connectionId, ...channel } of used) channelsOf.set(connectionId, [...(channelsOf.get(connectionId) ?? []), channel]);
    const health = channelsOf.size > 0 && options.health
      ? await options.health([...channelsOf.keys()]).catch(() => new Map<string, ChannelHealth | null>())
      : new Map<string, ChannelHealth | null>();
    return rows.map((row) => toConnection(row, channelsOf.get(row.id), health.get(row.id) ?? null));
  }

  const presentOne = async (row: Row) => (await present([row]))[0] as Connection;

  async function findOwned(userId: string, id: string): Promise<Row> {
    const [row] = z.uuid().safeParse(id).success
      ? await db.select().from(userConnections).where(and(eq(userConnections.id, id), eq(userConnections.userId, userId))).limit(1)
      : [];
    if (!row) throw new ConnectionError(404, CODES.notFound, `Connection ${id} not found`);
    return row;
  }

  async function resolveFields(userId: string, connector: ConnectorDefinition, input: { fields?: Record<string, unknown>; connection?: string }): Promise<ConnectorFields> {
    const keys = new Set(connector.fields.map((field) => field.key));
    const unknown = Object.keys(input.fields ?? {}).filter((key) => !keys.has(key));
    if (unknown.length > 0) {
      throw new ConnectionError(400, CODES.inputInvalid, `Unknown ${connector.name} fields: ${unknown.join(", ")}. Fields: ${[...keys].join(", ") || "none"}`);
    }
    let stored: ConnectorFields = {};
    if (input.connection) {
      const row = await findOwned(userId, input.connection);
      if (row.connector !== connector.id) throw new ConnectionError(400, CODES.inputInvalid, `Connection ${input.connection} is not a ${connector.name} connection`);
      stored = fieldsOf(row, open(row));
    }
    const fields: ConnectorFields = {};
    for (const field of connector.fields) {
      const given = input.fields?.[field.key];
      if (given !== undefined && typeof given !== "string") throw new ConnectionError(400, CODES.inputInvalid, `${field.key} must be a string`);
      const value = given?.trim() || stored[field.key] || field.options?.[0] || "";
      if (input.connection && !field.secret && value !== stored[field.key]) {
        throw new ConnectionError(400, CODES.inputInvalid, `${field.key} identifies the connection and cannot change when reconnecting: connect ${connector.name} anew instead`);
      }
      if (!value) throw new ConnectionError(400, CODES.inputInvalid, `${field.key} is required`);
      if (value.length > FIELD_MAX_LENGTH || (field.options && !field.options.includes(value)) || (field.pattern && !field.pattern.test(value))) {
        throw new ConnectionError(400, CODES.inputInvalid, `${field.key} is not valid${field.options ? `: use one of ${field.options.join(", ")}` : ""}`);
      }
      fields[field.key] = value;
    }
    return fields;
  }

  async function requireListener(row: Row, connector: ConnectorDefinition, heardBy: ConnectorId) {
    const listening = connectorOf(heardBy);
    const app = connector.app?.(row.settings) ?? null;
    const candidates = app === null ? [] : await db.selectDistinct({ settings: userConnections.settings })
      .from(userConnections)
      .innerJoin(spaceChannels, eq(spaceChannels.connectionId, userConnections.id))
      .where(and(eq(userConnections.userId, row.userId), eq(userConnections.connector, heardBy), eq(userConnections.status, "active"), isNull(spaceChannels.scope)));
    if (candidates.some((candidate) => listening.app?.(candidate.settings) === app)) return;
    throw new ConnectionError(
      409,
      CODES.listenerMissing,
      `${connector.name} sends these events to its app${app ? ` ${app}` : ""}, and no Space hears them: connect the app as ${listening.name} and add it to a Space as a channel for all chats (events outside chats go there), then run this again.`,
    );
  }

  async function requireReauth(row: Row, error: string) {
    const updated = await db
      .update(userConnections)
      .set({ status: "needs_reauth", error: error.slice(0, 1000), renewAt: null, refreshClaim: null, refreshClaimedAt: null, updatedAt: sql`now()` })
      .where(and(eq(userConnections.id, row.id), eq(userConnections.status, "active"), eq(userConnections.secret, row.secret)))
      .returning({ id: userConnections.id });
    if (updated.length > 0) options.onChanged?.(row.userId, row);
  }

  async function enabledScopes(connector: ConnectorDefinition, fields: ConnectorFields, accessToken?: string): Promise<string[] | null> {
    if (!connector.enabledScopes) return null;
    try {
      return await connector.enabledScopes({ fields, fetch: fetcher, signal: timeout(), accessToken });
    } catch {
      return null;
    }
  }

  /** A list missing a scope the connection already holds is not trusted. */
  async function trustedScopes(connector: ConnectorDefinition, fields: ConnectorFields, granted: readonly string[]) {
    const enabled = await enabledScopes(connector, fields);
    const optional = (scope: string) => !connector.scopes.required.includes(scope);
    return enabled && !granted.some((scope) => optional(scope) && !enabled.includes(scope)) ? enabled : null;
  }

  /** Feishu's consent page dead-ends on a scope the app lacks. */
  async function assertScopesEnabled(connector: ConnectorDefinition, fields: ConnectorFields, scopes: readonly string[], granted: readonly string[]) {
    const enabled = await trustedScopes(connector, fields, granted);
    if (!enabled) return;
    const off = scopes.filter((scope) => !connector.scopes.required.includes(scope) && !enabled.includes(scope));
    if (off.length === 0) return;
    throw new ConnectionError(
      409,
      CODES.scopesNotEnabled,
      `The ${connector.name} app has not turned on ${off.join(", ")}. Turn them on in its developer console, publish a version, then connect again.`,
      { scopes: off },
    );
  }

  const reauthError = (connector: ConnectorDefinition) =>
    new ConnectionError(409, CODES.reauthRequired, `${connector.name} no longer accepts this sign-in. Connect it again.`);

  const releaseClaim = (row: Row, claim: string) => db.update(userConnections).set({ refreshClaim: null, refreshClaimedAt: null })
    .where(and(eq(userConnections.id, row.id), eq(userConnections.refreshClaim, claim)));

  async function renewTokens(connector: ConnectorDefinition, row: Row, sealed: Sealed): Promise<OAuthTokens> {
    const fields = fieldsOf(row, sealed);
    if (connector.auth.type === "credentials") {
      const issued = await connector.auth.issue({ fields, fetch: fetcher, signal: timeout() });
      return { ...issued, refreshToken: null, refreshExpiresAt: null, scopes: await enabledScopes(connector, fields, issued.accessToken) };
    }
    const tokens = await refreshOAuthTokens(tokenCall(connector, fields), sealed.refreshToken as string, row.scopes);
    return tokens.refreshToken === sealed.refreshToken && tokens.refreshExpiresAt === null
      ? { ...tokens, refreshExpiresAt: row.refreshExpiresAt?.getTime() ?? null }
      : tokens;
  }

  async function refreshAvatar(row: Row, connector: ConnectorDefinition, accessToken: string): Promise<void> {
    try {
      const account = await connector.identify({ accessToken, settings: row.settings, fetch: fetcher, signal: timeout() });
      if (account.accountId !== row.accountId || !account.avatarUrl || account.avatarUrl === row.avatarUrl) return;
      const [updated] = await db.update(userConnections)
        .set({ avatarUrl: account.avatarUrl, updatedAt: sql`now()` })
        .where(and(eq(userConnections.id, row.id), eq(userConnections.secret, row.secret)))
        .returning();
      if (updated) options.onChanged?.(updated.userId, updated);
    } catch {}
  }

  /** One process renews a row at a time: services that rotate refresh tokens accept each one only once. */
  async function currentTokens(initial: Row, connector: ConnectorDefinition, due: (row: Row) => boolean): Promise<{ row: Row; sealed: Sealed; avatar?: Promise<void> }> {
    let row = initial;
    for (;;) {
      if (row.status !== "active") throw reauthError(connector);
      const sealed = open(row);
      const renewable = connector.auth.type === "credentials" || sealed.refreshToken !== null;
      if (!renewable || !due(row)) return { row, sealed };
      if (row.refreshClaim) {
        if (Date.now() - (row.refreshClaimedAt?.getTime() ?? 0) > REFRESH_CLAIM_STALE_MS) await releaseClaim(row, row.refreshClaim);
        else await sleep(CLAIM_POLL_MS);
        row = await findOwned(row.userId, row.id);
        continue;
      }
      const claim = randomBytes(16).toString("hex");
      const claimed = await db
        .update(userConnections)
        .set({ refreshClaim: claim, refreshClaimedAt: sql`now()` })
        .where(and(eq(userConnections.id, row.id), eq(userConnections.status, "active"), isNull(userConnections.refreshClaim), eq(userConnections.secret, row.secret)))
        .returning({ id: userConnections.id });
      if (claimed.length === 0) {
        row = await findOwned(row.userId, row.id);
        continue;
      }
      let tokens: OAuthTokens;
      try {
        tokens = await renewTokens(connector, row, sealed);
      } catch (error) {
        if (error instanceof OAuthGrantError || error instanceof CredentialsRejectedError) {
          await requireReauth(row, `${connector.name} rejected the renewal: ${error.message}`);
          throw reauthError(connector);
        }
        await releaseClaim(row, claim);
        if (error instanceof ConnectionError) throw error;
        throw new ConnectionError(502, CODES.providerError, `Could not renew the ${connector.name} sign-in. Try again.`);
      }
      const [saved] = await db.update(userConnections).set({
        secret: seal(row, tokens, sealed.fields),
        expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
        refreshExpiresAt: tokens.refreshExpiresAt ? new Date(tokens.refreshExpiresAt) : null,
        renewAt: renewAt(tokens),
        scopes: tokens.scopes ?? row.scopes,
        refreshClaim: null,
        refreshClaimedAt: null,
        updatedAt: sql`now()`,
      }).where(and(eq(userConnections.id, row.id), eq(userConnections.refreshClaim, claim))).returning();
      if (!saved) throw new ConnectionError(404, CODES.notFound, `Connection ${row.id} not found`);
      const rescoped = saved.scopes.length !== row.scopes.length || saved.scopes.some((scope) => !row.scopes.includes(scope));
      if (rescoped) options.onChanged?.(saved.userId, saved);
      const avatar = refreshAvatar(saved, connector, tokens.accessToken);
      return { row: saved, sealed: { ...sealed, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }, avatar };
    }
  }

  const expiring = (row: Row) => row.expiresAt !== null && row.expiresAt.getTime() - Date.now() <= REFRESH_LEAD_MS;

  async function call<T>(row: Row, connector: ConnectorDefinition, run: (context: ConnectorContext, current: Row) => Promise<T>, timeoutMs?: number): Promise<T> {
    let current = row;
    try {
      let tokens = await currentTokens(row, connector, expiring);
      current = tokens.row;
      const execute = () => run({ accessToken: tokens.sealed.accessToken, settings: tokens.row.settings, fetch: fetcher, signal: timeout(timeoutMs) }, current);
      try {
        return await execute();
      } catch (error) {
        const renewable = connector.auth.type === "credentials" || tokens.sealed.refreshToken !== null;
        if (!renewable || !(error instanceof ServiceResponseError) || error.status !== 401) throw error;
        const stale = tokens.row.secret;
        tokens = await currentTokens(tokens.row, connector, (latest) => latest.secret === stale);
        current = tokens.row;
        return await execute();
      }
    } catch (error) {
      throw await failure(error, current, connector);
    }
  }

  async function failure(error: unknown, row: Row, connector: ConnectorDefinition): Promise<ConnectionError> {
    if (error instanceof ConnectionError) return error;
    if (!(error instanceof ServiceResponseError)) return new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Try again.`);
    if (error.status === 401) {
      await requireReauth(row, `${connector.name} rejected the access token`);
      return reauthError(connector);
    }
    const { rejected, upstream } = error.detail;
    if (error.status === 403) return new ConnectionError(403, CODES.accessDenied, `${connector.name} refused the request: ${error.message}`, { upstream });
    if (error.status === 429) return new ConnectionError(429, CODES.rateLimited, `${connector.name} is rate limiting this connection. Retry later.`, { retryAfterSec: error.retryAfterSec, upstream });
    if (rejected) return new ConnectionError(400, CODES.providerRejected, `${connector.name} rejected the request: ${error.message}`, { upstream });
    return new ConnectionError(502, CODES.providerError, `${connector.name} answered ${error.status}: ${error.message}`, { upstream });
  }

  /** Saves a sign-in the service already confirmed, such as a scanned code. */
  async function adopt(input: { id?: string; userId: string; connector: ConnectorDefinition; accessToken: string; settings: ConnectorFields; connection?: string }): Promise<Connection> {
    const account = await identify(input.connector, input.accessToken, input.settings);
    await assertSameAccount(input.userId, input.connection, input.connector, account);
    const tokens = { accessToken: input.accessToken, expiresAt: null, refreshToken: null, refreshExpiresAt: null, scopes: null };
    return save(input.userId, input.connector, account, tokens, { settings: input.settings, secrets: {} }, [], input.id);
  }

  async function identify(connector: ConnectorDefinition, accessToken: string, settings: ConnectorFields): Promise<ConnectedAccount> {
    try {
      return await connector.identify({ accessToken, settings, fetch: fetcher, signal: timeout() });
    } catch (error) {
      if (error instanceof ConnectionError) throw error;
      throw new ConnectionError(502, CODES.providerError, `${connector.name} did not return the account (${messageOf(error)}). Connect again.`);
    }
  }

  async function assertSameAccount(userId: string, id: string | undefined, connector: ConnectorDefinition, account: ConnectedAccount) {
    if (!id) return;
    const row = await findOwned(userId, id);
    if (row.connector === connector.id && row.accountId === account.accountId && (connector.id !== "github" || row.settings.userId === account.settings?.userId)) return row;
    throw new ConnectionError(409, CODES.accountMismatch, `That signed in to ${connector.name} as ${account.label}, not ${row.label}. Sign in as ${row.label} to connect it again, or connect ${account.label} as a new connection.`);
  }

  async function save(userId: string, connector: ConnectorDefinition, account: ConnectedAccount, tokens: OAuthTokens, { settings, secrets }: SplitFields, scopes: string[], id?: string): Promise<Connection> {
    const key = { ...(id ? { id } : {}), userId, connector: connector.id, accountId: account.accountId };
    const values = {
      label: account.label,
      avatarUrl: account.avatarUrl,
      scopes,
      settings: { ...settings, ...account.settings },
      secret: seal(key, tokens, secrets),
      expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
      refreshExpiresAt: tokens.refreshExpiresAt ? new Date(tokens.refreshExpiresAt) : null,
      renewAt: renewAt(tokens),
      status: "active" as const,
      error: null,
      refreshClaim: null,
      refreshClaimedAt: null,
      exclusiveKey: connector.exclusive ? exclusiveKeyOf(connector.id, account.accountId) : null,
      signedInAt: new Date(),
      updatedAt: new Date(),
    };
    const sameAccount = [userConnections.userId, userConnections.connector, userConnections.accountId];
    try {
      const insert = db.insert(userConnections).values({ ...key, ...values });
      const [row] = await (id
        ? insert.onConflictDoNothing({ target: sameAccount }).returning()
        : insert.onConflictDoUpdate({
          target: sameAccount,
          set: values,
          setWhere: connector.id === "github" ? sql`${userConnections.settings}->>'userId' = ${values.settings.userId}` : undefined,
        }).returning());
      if (row) return presentOne(row as Row);
      if (!id && connector.id === "github") {
        throw new ConnectionError(409, CODES.accountMismatch, "This installation is connected as another GitHub user. Disconnect it before switching accounts.");
      }
      const [existing] = await db.select().from(userConnections)
        .where(and(eq(userConnections.userId, userId), eq(userConnections.connector, connector.id), eq(userConnections.accountId, account.accountId)))
        .limit(1);
      return presentOne(existing as Row);
    } catch (error) {
      // Not revoked: the service revokes the whole grant, which the other user's connection shares.
      if (!isExclusiveConflict(error)) throw error;
      throw new ConnectionError(409, CODES.alreadyLinked, `This ${connector.name} account is connected to another Cohub account. Disconnect it there first.`);
    }
  }

  // Share concurrent checks, never reuse an authorization after the request has finished.
  const accessChecks = new Map<string, Promise<boolean>>();
  async function checkRepository(id: string, repo: string, repositoryId: number) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some((part) => part === "." || part === "..")) return false;
    const [row] = await db.select().from(userConnections)
      .where(and(eq(userConnections.id, id), eq(userConnections.connector, "github"))).limit(1);
    if (row?.status !== "active") return false;
    try {
      const result = await call(row, connectors.github, (context) => repository(context, repo));
      return result.id === repositoryId;
    } catch (error) {
      if (error instanceof ConnectionError && [400, 403, 404, 409].includes(error.status)) return false;
      throw error;
    }
  }

  return {
    catalog(): Connector[] {
      catalog ??= Object.values(connectors).map((connector) => describeConnector(connector, available(connector)));
      return catalog;
    },

    async list(userId: string): Promise<Connection[]> {
      const rows = await db.select().from(userConnections).where(eq(userConnections.userId, userId)).orderBy(asc(userConnections.createdAt));
      return present(rows);
    },

    async get(userId: string, id: string): Promise<Connection> {
      return presentOne(await findOwned(userId, id));
    },

    /** `mobile` returns the consent to the service's own mobile app, at the returned `appRedirectUri`. */
    async authorize(input: { userId: string; connector: string; scopes?: string[]; fields?: Record<string, unknown>; connection?: string; state: string; redirectUri: string; mobile?: boolean }) {
      const connector = connectorOf(input.connector);
      if (input.mobile && (connector.auth.type !== "oauth" || !connector.auth.appRedirectUri)) {
        throw new ConnectionError(400, CODES.inputInvalid, `${connector.name} does not sign in through its mobile app`);
      }
      if (connector.auth.type === "qr") {
        if (input.connection) await findOwned(input.userId, input.connection);
        const rows = await db.select().from(userConnections)
          .where(and(eq(userConnections.userId, input.userId), eq(userConnections.connector, connector.id)));
        try {
          const started = await connector.auth.start({ known: rows.map((row) => open(row).accessToken), fetch: fetcher });
          return { url: started.url, codeVerifier: null, scopes: [], fields: {}, scan: started.code, appRedirectUri: undefined };
        } catch {
          throw new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Try again.`);
        }
      }
      oauthOf(connector);
      const unsupported = (input.scopes ?? []).filter((scope) => !connector.scopes.supported.includes(scope));
      if (unsupported.length > 0) {
        throw new ConnectionError(400, CODES.inputInvalid, `Unsupported ${connector.name} scopes: ${unsupported.join(", ")}. Supported: ${connector.scopes.supported.join(", ")}`);
      }
      const fields = await resolveFields(input.userId, connector, input);
      const client = tokenCall(connector, fields);
      // Connecting again keeps what was granted: a service may drop scopes a new authorization leaves out.
      const target = input.connection ? await findOwned(input.userId, input.connection) : null;
      const granted = target?.scopes;
      if (target && connector.id === "github") {
        client.client = { ...client.client, installationUrl: undefined };
        fields.installationId = target.accountId;
      }
      const scopes = resolveScopes(connector, granted ? [...granted, ...(input.scopes ?? [])] : input.scopes);
      await assertScopesEnabled(connector, fields, scopes, granted ?? []);
      const appRedirectUri = input.mobile ? client.auth.appRedirectUri?.(client.client.clientId) : undefined;
      return { ...buildAuthorizationUrl(client.auth, client.client, { settings: client.settings, state: input.state, redirectUri: appRedirectUri ?? input.redirectUri, scopes }), scopes, fields, scan: null, appRedirectUri };
    },

    /** Asks the service how a QR sign-in is going, and saves the connection once it confirms the scan. */
    async scan(input: { userId: string; connector: string; code: string; cursor?: string; verifyCode?: string; connection?: string }): Promise<ConnectionScan> {
      const connector = connectorOf(input.connector);
      if (connector.auth.type !== "qr") throw new ConnectionError(400, CODES.inputInvalid, `${connector.name} does not connect by QR code`);
      let scan: QrScan;
      try {
        scan = await connector.auth.poll({ code: input.code, cursor: input.cursor, verifyCode: input.verifyCode, fetch: fetcher });
      } catch {
        throw new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Try again.`);
      }
      if (scan.state === "known") {
        const rows = await db.select().from(userConnections)
          .where(and(eq(userConnections.userId, input.userId), eq(userConnections.connector, connector.id)));
        return rows.length === 1 ? { state: "completed", connection: await presentOne(rows[0] as Row) } : { state: "failed", reason: CODES.alreadyLinked };
      }
      if (scan.state !== "confirmed") return scan;
      try {
        return { state: "completed", connection: await adopt({ userId: input.userId, connector, accessToken: scan.accessToken, settings: scan.settings, connection: input.connection }) };
      } catch (error) {
        if (error instanceof ConnectionError && error.code === CODES.accountMismatch) return { state: "failed", reason: CODES.accountMismatch };
        throw error;
      }
    },

    /** Stores a sign-in confirmed elsewhere under a chosen id. For moving accounts in, not for requests. */
    async adopt(input: { id: string; userId: string; connector: string; accessToken: string; settings: ConnectorFields }): Promise<Connection> {
      return adopt({ ...input, connector: connectorOf(input.connector) });
    },

    async connect(input: { userId: string; connector: string; code: string; codeVerifier: string | null; redirectUri: string; scopes: string[]; fields: ConnectorFields; connection?: string }): Promise<Connection> {
      const connector = connectorOf(input.connector);
      let tokens: OAuthTokens;
      try {
        tokens = await exchangeAuthorizationCode(tokenCall(connector, input.fields), input);
      } catch (error) {
        if (error instanceof ConnectionError) throw error;
        if (error instanceof OAuthGrantError) throw new ConnectionError(400, CODES.authorizationInvalid, `${connector.name} did not accept the authorization (${error.message}). Connect again.`);
        throw new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Connect again.`);
      }
      const fields = split(connector, input.fields);
      if (connector.id === "github" && input.fields.installationId) fields.settings.installationId = input.fields.installationId;
      const account = await identify(connector, tokens.accessToken, fields.settings);
      const target = await assertSameAccount(input.userId, input.connection, connector, account);
      if (connector.id === "google") {
        if (!tokens.scopes || !connector.scopes.required.every((scope) => tokens.scopes?.includes(scope))) {
          throw new ConnectionError(400, CODES.authorizationInvalid, "Google did not confirm the required permissions. Connect again.");
        }
        if (!tokens.refreshToken && target) {
          tokens.refreshToken = open(target).refreshToken;
          tokens.refreshExpiresAt = target.refreshExpiresAt?.getTime() ?? null;
        }
        if (!tokens.refreshToken) throw new ConnectionError(400, CODES.authorizationInvalid, "Google did not grant offline access. Connect again.");
      }
      return save(input.userId, connector, account, tokens, fields, tokens.scopes ?? input.scopes);
    },

    async create(input: { userId: string; connector: string; fields?: Record<string, unknown>; connection?: string; id?: string }): Promise<Connection> {
      const connector = connectorOf(input.connector);
      if (connector.auth.type !== "credentials") {
        throw new ConnectionError(400, CODES.inputInvalid, `${connector.name} connects on its own page: start an authorization instead`);
      }
      const fields = await resolveFields(input.userId, connector, input);
      let issued: IssuedToken;
      try {
        issued = await connector.auth.issue({ fields, fetch: fetcher, signal: timeout() });
      } catch (error) {
        const refused = error instanceof CredentialsRejectedError
          || (error instanceof ServiceResponseError && error.status < 500 && error.status !== 429);
        if (refused) throw new ConnectionError(400, CODES.credentialsRejected, `${connector.name} rejected the credentials: ${(error as Error).message}`);
        throw new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Try again.`);
      }
      const parts = split(connector, fields);
      const account = await identify(connector, issued.accessToken, parts.settings);
      await assertSameAccount(input.userId, input.connection, connector, account);
      const enabled = await enabledScopes(connector, fields, issued.accessToken) ?? [];
      return save(input.userId, connector, account, { ...issued, refreshToken: null, refreshExpiresAt: null, scopes: null }, parts, enabled, input.id);
    },

    async rename(userId: string, id: string, name: string | null): Promise<Connection> {
      const row = await findOwned(userId, id);
      const value = name?.trim() || null;
      if (value && value.length > CONNECTION_NAME_MAX_LENGTH) throw new ConnectionError(400, CODES.inputInvalid, `name is at most ${CONNECTION_NAME_MAX_LENGTH} characters`);
      const [updated] = await db.update(userConnections).set({ name: value }).where(eq(userConnections.id, row.id)).returning();
      return presentOne(updated as Row);
    },

    async remove(userId: string, id: string, options: { unbindChannels?: boolean } = {}): Promise<{ spaceIds: string[] }> {
      const row = await findOwned(userId, id);
      // The row lock orders this against a Space binding the connection at the same moment.
      const spaceIds = await db.transaction(async (tx) => {
        await tx.select({ id: userConnections.id }).from(userConnections).where(eq(userConnections.id, row.id)).for("update");
        const used = await tx.select({ spaceId: spaceChannels.spaceId, spaceName: spaces.name }).from(spaceChannels)
          .innerJoin(spaces, eq(spaces.id, spaceChannels.spaceId))
          .where(eq(spaceChannels.connectionId, row.id));
        if (used.length > 0 && !options.unbindChannels) {
          throw new ConnectionError(409, CODES.inUse, `${used.map((channel) => channel.spaceName).join(", ")} ${used.length === 1 ? "uses" : "use"} this connection as a channel. Remove it there first, or disconnect it from every Space as well.`);
        }
        if (used.length > 0) await tx.delete(spaceChannels).where(eq(spaceChannels.connectionId, row.id));
        await tx.delete(userConnections).where(eq(userConnections.id, row.id));
        return used.map((channel) => channel.spaceId);
      });
      const connector = connectors[row.connector];
      if (connector?.auth.type === "oauth") {
        try {
          const sealed = open(row);
          await revokeOAuthToken(tokenCall(connector, fieldsOf(row, sealed)), sealed.refreshToken ?? sealed.accessToken);
        } catch {
        }
      }
      return { spaceIds };
    },

    async run(input: { ownerConfirmed?: boolean; channelSpace?: string; userId: string; id: string; action: string; input: unknown; file?: ConnectorUpload | null; answer?: "result" | "file" }): Promise<unknown> {
      const row = await findOwned(input.userId, input.id);
      const connector = connectorOf(row.connector);
      const action = Object.hasOwn(connector.actions, input.action) ? connector.actions[input.action] : undefined;
      if (!action) {
        throw new ConnectionError(404, CODES.actionNotFound, `${connector.name} has no action "${input.action}". Actions: ${Object.keys(connector.actions).join(", ")}`);
      }
      if (action.ownerOnly && (!input.ownerConfirmed || input.channelSpace)) {
        throw new ConnectionError(403, CODES.accessDenied, "This action requires the connection owner. Review the request and run it from your own CLI with confirmed: true.");
      }
      const parsed = action.input.safeParse(input.input ?? {});
      if (!parsed.success) throw new ConnectionError(400, CODES.inputInvalid, `Invalid input for ${input.action}: ${z.prettifyError(parsed.error)}`);
      const checkScopes = (current: Row) => {
        if (connector.auth.type !== "oauth") return;
        const missing = action.scopes.filter((scope) => !current.scopes.includes(scope));
        if (missing.length) throw new ConnectionError(403, CODES.scopeMissing, missingScopesMessage(connector, row.id, input.action, missing), { scopes: missing });
      };
      checkScopes(row);
      if (input.answer === "file" && action.file !== "download") {
        throw new ConnectionError(400, CODES.inputInvalid, `${input.action} does not answer with a file: run it without asking for one (no --output, no download())`);
      }
      if (input.answer === "result" && action.file === "download") {
        throw new ConnectionError(400, CODES.inputInvalid, `${input.action} answers with a file: ask for it with --output <path> or download()`);
      }
      const file = input.file ?? null;
      if (action.file === "upload" && !file) throw new ConnectionError(400, CODES.inputInvalid, `${input.action} takes a file: send it as multipart "file"`);
      if (action.file !== "upload" && file) throw new ConnectionError(400, CODES.inputInvalid, `${input.action} takes no file`);
      if (file && file.bytes.byteLength > CONNECTION_ACTION_FILE_MAX_BYTES) {
        throw new ConnectionError(413, CODES.inputInvalid, `The file is larger than ${CONNECTION_ACTION_FILE_MAX_BYTES / 1024 / 1024} MB`);
      }
      if (action.heardBy) await requireListener(row, connector, action.heardBy);
      let grant = {};
      if (input.channelSpace && connector.id === "feishu") {
        const [own] = await db.select({ scope: spaceChannels.scope, actions: spaceChannels.actions }).from(spaceChannels)
          .where(and(eq(spaceChannels.connectionId, row.id), eq(spaceChannels.spaceId, input.channelSpace)));
        if (!own?.scope?.length || !mailChannelActions.has(input.action) || !own.actions.includes(input.action)) {
          throw new ConnectionError(403, CODES.accessDenied, "Mailbox action not granted");
        }
        if (input.action !== "list_mailboxes") {
          const data = parsed.data as { mailbox?: string };
          if (!data.mailbox && own.scope.length === 1) data.mailbox = own.scope[0];
          if (!data.mailbox || !own.scope.includes(data.mailbox)) throw new ConnectionError(403, CODES.accessDenied, "Select a mailbox granted to this channel");
        }
        grant = { channelScope: own.scope };
      }
      if (input.channelSpace && connector.id === "github") {
        const channels = await db.select({ spaceId: spaceChannels.spaceId, scope: spaceChannels.scope, actions: spaceChannels.actions })
          .from(spaceChannels).where(eq(spaceChannels.connectionId, row.id));
        const own = channels.find((channel) => channel.spaceId === input.channelSpace);
        if (!own?.actions.includes(input.action)) throw new ConnectionError(403, CODES.accessDenied, "GitHub action not granted");
        grant = { channelScope: own.scope, excludedRepositories: channels.flatMap((channel) => channel !== own ? channel.scope ?? [] : []) };
      }
      const result = await call(row, connector, (context, current) => {
        if (current !== row) checkScopes(current);
        return action.run({ ...context, ...grant }, parsed.data, file);
      }, action.file ? FILE_TIMEOUT_MS : undefined);
      void db.update(userConnections).set({ lastUsedAt: sql`now()` })
        .where(and(eq(userConnections.id, row.id), or(isNull(userConnections.lastUsedAt), lt(userConnections.lastUsedAt, new Date(Date.now() - LAST_USED_RESOLUTION_MS)))))
        .catch(() => undefined);
      return result;
    },

    async listChats(userId: string, id: string): Promise<ListedChat[]> {
      const row = await findOwned(userId, id);
      const connector = connectorOf(row.connector);
      const list = connector.chats;
      if (!list || row.status !== "active") return [];
      if (connector.id === "feishu" && !row.scopes.includes("mail:user_mailbox:readonly")) return [];
      return call(row, connector, list);
    },

    async repositoryAccess(userId: string, id: string): Promise<ConnectionRepositoryAccess | null> {
      const row = await findOwned(userId, id);
      const connector = connectorOf(row.connector);
      if (!connector.repositoryAccess || row.status !== "active") return null;
      return call(row, connector, connector.repositoryAccess);
    },

    async appScopes(userId: string, id: string): Promise<string[] | null> {
      const row = await findOwned(userId, id);
      return trustedScopes(connectorOf(row.connector), fieldsOf(row, open(row)), row.scopes);
    },

    mayHearRepository(id: string, repo: string, repositoryId: number) {
      const key = `${id}:${repositoryId}:${repo}`;
      let pending = accessChecks.get(key);
      if (!pending) {
        pending = checkRepository(id, repo, repositoryId).finally(() => accessChecks.delete(key));
        accessChecks.set(key, pending);
      }
      return pending;
    },

    /** What the gateway's listener signs in with. Only for connectors it can listen on. */
    async listenerSignIn(id: string): Promise<ListenerSignIn | null> {
      const [row] = await db.select().from(userConnections).where(eq(userConnections.id, id)).limit(1);
      if (row?.status !== "active" || !isChannelConnectorId(row.connector) || row.connector === "github" || row.connector === "feishu") return null;
      const sealed = open(row);
      return {
        userId: row.userId,
        connector: row.connector,
        accountId: row.accountId,
        credentials: { ...fieldsOf(row, sealed), accessToken: sealed.accessToken },
      };
    },

    /** The service refused the sign-in a listener started with; stale reports are ignored. */
    async refuse(id: string, reason: string, signedInAt: number): Promise<void> {
      const [row] = await db.select().from(userConnections).where(eq(userConnections.id, id)).limit(1);
      if (row?.signedInAt.getTime() === signedInAt) await requireReauth(row, reason);
    },

    async renewDue(onError?: (connection: Pick<Row, "id" | "userId" | "connector">, error: unknown) => void) {
      const now = new Date();
      const counts = { due: 0, renewed: 0, failed: 0 };
      let after: string | undefined;
      for (;;) {
        const rows = await db.select().from(userConnections)
          .where(and(eq(userConnections.status, "active"), lte(userConnections.renewAt, now), after ? gt(userConnections.id, after) : undefined))
          .orderBy(asc(userConnections.id))
          .limit(RENEW_BATCH);
        await inPool(rows, RENEW_CONCURRENCY, async (row) => {
          counts.due += 1;
          try {
            const renewed = await currentTokens(row, connectorOf(row.connector), (latest) => latest.renewAt !== null && latest.renewAt <= now);
            counts.renewed += 1;
            await renewed.avatar;
          } catch (error) {
            counts.failed += 1;
            onError?.(row, error);
          }
        });
        if (rows.length < RENEW_BATCH) return counts;
        after = rows.at(-1)?.id;
      }
    },
  };
}
