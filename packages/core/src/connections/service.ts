import { createHash } from "node:crypto";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { userConnections } from "@cohub/db";
import { CONNECTION_ERROR_CODES as CODES, isConnectorId, type Connection, type Connector, type ConnectorId } from "@cohub/protocol";
import * as z from "zod";
import type { SecretBox } from "../security/secret-box.js";
import { ServiceResponseError, type ConnectorDefinition, type OAuthClientCredentials } from "./connector.js";
import { ConnectionError } from "./errors.js";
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
type StoredCredential = { accessToken: string; refreshToken: string | null };

const REFRESH_LEAD_MS = 5 * 60 * 1000;
const REFRESH_CLAIM_STALE_MS = 60 * 1000;
const CLAIM_POLL_MS = 250;
const REQUEST_TIMEOUT_MS = 15_000;
const LAST_USED_RESOLUTION_MS = 60 * 1000;
const EXCLUSIVE_KEY_CONSTRAINT = "v2_uq_user_connections_exclusive_key";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const claimOf = (refreshToken: string) => createHash("sha256").update(refreshToken).digest("hex");
const secretContext = (row: Pick<Row, "userId" | "connector" | "accountId">) => `${row.userId}\0${row.connector}\0${row.accountId}`;

function isExclusiveConflict(error: unknown): boolean {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const record = current as { code?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    if (record.code === "23505") return (record.constraint_name ?? record.constraint) === EXCLUSIVE_KEY_CONSTRAINT;
    current = record.cause;
  }
  return false;
}

function toConnection(row: Row): Connection {
  return {
    id: row.id,
    connector: row.connector,
    accountId: row.accountId,
    label: row.label,
    avatarUrl: row.avatarUrl,
    scopes: row.scopes,
    status: row.status,
    error: row.error,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type ConnectionsOptions = {
  db: ConnectionsDb;
  box: SecretBox;
  clients: Partial<Record<ConnectorId, OAuthClientCredentials>>;
  fetch?: typeof fetch;
  connectors?: Record<ConnectorId, ConnectorDefinition>;
  onChanged?: (userId: string) => void;
};

export type Connections = ReturnType<typeof createConnections>;

export function createConnections(options: ConnectionsOptions) {
  const { db, box, clients } = options;
  const connectors = options.connectors ?? CONNECTORS;
  const fetcher = options.fetch ?? fetch;
  let catalog: Connector[] | undefined;

  const open = (row: Row) => JSON.parse(box.open(row.secret, secretContext(row))) as StoredCredential;
  const seal = (row: Pick<Row, "userId" | "connector" | "accountId">, tokens: OAuthTokens) =>
    box.seal(JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken } satisfies StoredCredential), secretContext(row));

  function resolve(id: string): { connector: ConnectorDefinition; client: OAuthClientCredentials } {
    const connector = isConnectorId(id) ? connectors[id] : undefined;
    if (!connector) throw new ConnectionError(400, CODES.inputInvalid, `Unknown connector "${id}". Available: ${Object.keys(connectors).join(", ")}`);
    const client = clients[connector.id];
    if (!client) throw new ConnectionError(503, CODES.connectorUnavailable, `${connector.name} connections are not configured on this server`);
    return { connector, client };
  }

  async function findOwned(userId: string, id: string): Promise<Row> {
    const [row] = z.uuid().safeParse(id).success
      ? await db.select().from(userConnections).where(and(eq(userConnections.id, id), eq(userConnections.userId, userId))).limit(1)
      : [];
    if (!row) throw new ConnectionError(404, CODES.notFound, `Connection ${id} not found`);
    return row;
  }

  async function requireReauth(row: Row, error: string) {
    const updated = await db
      .update(userConnections)
      .set({ status: "needs_reauth", error: error.slice(0, 1000), refreshClaim: null, refreshClaimedAt: null, updatedAt: sql`now()` })
      .where(and(eq(userConnections.id, row.id), eq(userConnections.status, "active"), eq(userConnections.secret, row.secret)))
      .returning({ id: userConnections.id });
    if (updated.length > 0) options.onChanged?.(row.userId);
  }

  const reauthError = (connector: ConnectorDefinition) =>
    new ConnectionError(409, CODES.reauthRequired, `${connector.name} no longer accepts this sign-in. Connect it again.`);

  async function accessToken(initial: Row, connector: ConnectorDefinition, client: OAuthClientCredentials): Promise<{ token: string; secret: string }> {
    let row = initial;
    for (;;) {
      if (row.status !== "active") throw reauthError(connector);
      const credential = open(row);
      if (!row.expiresAt || row.expiresAt.getTime() - Date.now() > REFRESH_LEAD_MS || !credential.refreshToken) {
        return { token: credential.accessToken, secret: row.secret };
      }
      if (row.refreshClaim) {
        if (Date.now() - (row.refreshClaimedAt?.getTime() ?? 0) > REFRESH_CLAIM_STALE_MS) {
          await db.update(userConnections).set({ refreshClaim: null, refreshClaimedAt: null })
            .where(and(eq(userConnections.id, row.id), eq(userConnections.refreshClaim, row.refreshClaim)));
        } else {
          await sleep(CLAIM_POLL_MS);
        }
        row = await findOwned(row.userId, row.id);
        continue;
      }
      const claim = claimOf(credential.refreshToken);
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
        tokens = await refreshOAuthTokens(connector, client, credential.refreshToken, fetcher, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      } catch (error) {
        if (error instanceof OAuthGrantError) {
          await requireReauth(row, `${connector.name} rejected the refresh: ${error.message}`);
          throw reauthError(connector);
        }
        await db.update(userConnections).set({ refreshClaim: null, refreshClaimedAt: null })
          .where(and(eq(userConnections.id, row.id), eq(userConnections.refreshClaim, claim)));
        throw new ConnectionError(502, CODES.providerError, `Could not refresh the ${connector.name} sign-in. Try again.`);
      }
      const secret = seal(row, tokens);
      const saved = await db.update(userConnections).set({
        secret,
        expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
        scopes: tokens.scopes ?? row.scopes,
        refreshClaim: null,
        refreshClaimedAt: null,
        updatedAt: sql`now()`,
      }).where(and(eq(userConnections.id, row.id), eq(userConnections.refreshClaim, claim))).returning({ id: userConnections.id });
      if (saved.length === 0) throw new ConnectionError(404, CODES.notFound, `Connection ${row.id} not found`);
      return { token: tokens.accessToken, secret };
    }
  }

  async function failure(error: unknown, row: Row, connector: ConnectorDefinition): Promise<ConnectionError> {
    if (error instanceof ConnectionError) return error;
    if (!(error instanceof ServiceResponseError)) return new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Try again.`);
    if (error.status === 401) {
      await requireReauth(row, `${connector.name} rejected the access token`);
      return reauthError(connector);
    }
    if (error.status === 403) return new ConnectionError(403, CODES.accessDenied, `${connector.name} refused the request: ${error.message}`);
    if (error.status === 429) return new ConnectionError(429, CODES.rateLimited, `${connector.name} is rate limiting this connection. Retry later.`, error.retryAfterSec);
    return new ConnectionError(502, CODES.providerError, `${connector.name} answered ${error.status}: ${error.message}`);
  }

  return {
    catalog(): Connector[] {
      catalog ??= Object.values(connectors).map((connector) => describeConnector(connector, Boolean(clients[connector.id])));
      return catalog;
    },

    async list(userId: string): Promise<Connection[]> {
      const rows = await db.select().from(userConnections).where(eq(userConnections.userId, userId)).orderBy(asc(userConnections.createdAt));
      return rows.map(toConnection);
    },

    async get(userId: string, id: string): Promise<Connection> {
      return toConnection(await findOwned(userId, id));
    },

    authorize(input: { connector: string; scopes?: string[]; state: string; redirectUri: string }) {
      const { connector, client } = resolve(input.connector);
      const unsupported = (input.scopes ?? []).filter((scope) => !connector.oauth.scopes.supported.includes(scope));
      if (unsupported.length > 0) {
        throw new ConnectionError(400, CODES.inputInvalid, `Unsupported ${connector.name} scopes: ${unsupported.join(", ")}. Supported: ${connector.oauth.scopes.supported.join(", ")}`);
      }
      const scopes = resolveScopes(connector, input.scopes);
      return { ...buildAuthorizationUrl(connector, client, { state: input.state, redirectUri: input.redirectUri, scopes }), scopes };
    },

    async connect(input: { userId: string; connector: string; code: string; codeVerifier: string | null; redirectUri: string; scopes: string[] }): Promise<Connection> {
      const { connector, client } = resolve(input.connector);
      let tokens: OAuthTokens;
      try {
        tokens = await exchangeAuthorizationCode(connector, client, input, fetcher, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      } catch (error) {
        if (error instanceof OAuthGrantError) throw new ConnectionError(400, CODES.authorizationInvalid, `${connector.name} did not accept the authorization (${error.message}). Connect again.`);
        throw new ConnectionError(502, CODES.providerError, `${connector.name} could not be reached. Connect again.`);
      }
      const account = await connector.identify({ accessToken: tokens.accessToken, fetch: fetcher, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        .catch(() => { throw new ConnectionError(502, CODES.providerError, `${connector.name} did not return the account. Connect again.`); });
      const key = { userId: input.userId, connector: connector.id, accountId: account.accountId };
      const values = {
        label: account.label,
        avatarUrl: account.avatarUrl,
        scopes: tokens.scopes ?? input.scopes,
        secret: seal(key, tokens),
        expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
        status: "active" as const,
        error: null,
        refreshClaim: null,
        refreshClaimedAt: null,
        exclusiveKey: connector.exclusive ? `${connector.id}:${account.accountId}` : null,
        updatedAt: new Date(),
      };
      try {
        const [row] = await db
          .insert(userConnections)
          .values({ ...key, ...values })
          .onConflictDoUpdate({ target: [userConnections.userId, userConnections.connector, userConnections.accountId], set: values })
          .returning();
        return toConnection(row as Row);
      } catch (error) {
        // Not revoked: the service revokes the whole grant, which the other user's connection shares.
        if (!isExclusiveConflict(error)) throw error;
        throw new ConnectionError(409, CODES.alreadyLinked, `This ${connector.name} account is connected to another Cohub account. Disconnect it there first.`);
      }
    },

    async remove(userId: string, id: string): Promise<void> {
      const row = await findOwned(userId, id);
      await db.delete(userConnections).where(eq(userConnections.id, row.id));
      const connector = connectors[row.connector];
      const client = clients[row.connector];
      if (!connector || !client) return;
      try {
        const credential = open(row);
        await revokeOAuthToken(connector, client, credential.refreshToken ?? credential.accessToken, fetcher, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      } catch {
      }
    },

    async run(input: { userId: string; id: string; action: string; input: unknown }): Promise<unknown> {
      const row = await findOwned(input.userId, input.id);
      const { connector, client } = resolve(row.connector);
      const action = Object.hasOwn(connector.actions, input.action) ? connector.actions[input.action] : undefined;
      if (!action) {
        throw new ConnectionError(404, CODES.actionNotFound, `${connector.name} has no action "${input.action}". Actions: ${Object.keys(connector.actions).join(", ")}`);
      }
      const parsed = action.input.safeParse(input.input ?? {});
      if (!parsed.success) throw new ConnectionError(400, CODES.inputInvalid, `Invalid input for ${input.action}: ${z.prettifyError(parsed.error)}`);
      const missing = action.scopes.filter((scope) => !row.scopes.includes(scope));
      if (missing.length > 0) {
        throw new ConnectionError(403, CODES.scopeMissing, `${input.action} needs the ${missing.join(", ")} scope. Connect ${connector.name} again and grant it.`);
      }
      let current = row;
      try {
        const access = await accessToken(row, connector, client);
        current = { ...row, secret: access.secret };
        const result = await action.run({ accessToken: access.token, fetch: fetcher, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }, parsed.data);
        void db.update(userConnections).set({ lastUsedAt: sql`now()` })
          .where(and(eq(userConnections.id, row.id), or(isNull(userConnections.lastUsedAt), lt(userConnections.lastUsedAt, new Date(Date.now() - LAST_USED_RESOLUTION_MS)))))
          .catch(() => undefined);
        return result;
      } catch (error) {
        throw await failure(error, current, connector);
      }
    },
  };
}
