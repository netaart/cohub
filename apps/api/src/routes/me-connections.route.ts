import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ConnectionError } from "@cohub/core/connections";
import {
  CONNECTION_ERROR_CODES as CODES,
  isConnectorId,
  type ConnectionAuthorizationInput,
  type ConnectionCreateInput,
  type ConnectionsResponse,
} from "@cohub/protocol";
import { forgetConnectionListening } from "../channel-health.js";
import { connectionActivity, connectionChats } from "../connection-activity.js";
import { receiveConnectionWebhook } from "../connection-webhooks.js";
import {
  CONNECTION_CALLBACK_PATH,
  completeConnectionAuthorization,
  connections,
  createConnection,
  getConnectionAuthorization,
  grantConnectionAuthorization,
  publishConnectionsChanged,
  receiveConnectionCallback,
  redirectUri,
  startConnectionAuthorization,
  submitConnectionAuthorizationCode,
} from "../connections.js";
import { connectionActionBodyLimit, connectionActionResponse, readConnectionActionRequest } from "../lib/connection-actions.js";
import { mayUseConnections } from "../lib/connection-authority.js";
import { requireValidId, type RequestPrincipal } from "../lib/middleware.js";
import { announceChannels } from "../channel-events.js";
import { channelsChanged, revokeSpaceChannel } from "../space-channels.js";

const router = new Hono();

function actor(c: Context, options: { agent: boolean }): string | Response {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "user") return principal.user.uuid;
  const execution = principal?.type === "execution" ? principal.execution : null;
  if (options.agent && execution?.actorUserId && mayUseConnections(execution)) return execution.actorUserId;
  if (!principal) return c.json({ message: "unauthorized" }, 401);
  return c.json({ message: "This credential cannot use the user's connections", code: CODES.accessDenied }, 403);
}

async function respond<T>(c: Context, run: () => Promise<T>, status: 200 | 201 = 200) {
  try {
    return c.json(await run() as object, status);
  } catch (error) {
    if (!(error instanceof ConnectionError)) throw error;
    if (error.retryAfterSec) c.header("Retry-After", String(error.retryAfterSec));
    return c.json({ message: error.message, code: error.code, ...(error.scopes ? { scopes: error.scopes } : {}) }, error.status);
  }
}

async function listResponse(userId: string): Promise<ConnectionsResponse> {
  return { connections: await connections.list(userId), connectors: connections.catalog(), redirectUri };
}

function parseCreateInput(value: unknown): ConnectionCreateInput | string {
  const body = value as Partial<ConnectionCreateInput> | null;
  if (!isConnectorId(body?.connector)) return "connector is required";
  if (body.fields !== undefined && (!body.fields || typeof body.fields !== "object" || Array.isArray(body.fields))) return "fields must be an object of strings";
  if (body.connection !== undefined && typeof body.connection !== "string") return "connection must be a connection id";
  return { connector: body.connector, fields: body.fields, connection: body.connection };
}

function parseAuthorizationInput(value: unknown): ConnectionAuthorizationInput | string {
  const body = value as Partial<ConnectionAuthorizationInput> | null;
  const base = parseCreateInput(body);
  if (typeof base === "string") return base;
  if (body?.scopes !== undefined && (!Array.isArray(body.scopes) || !body.scopes.every((scope) => typeof scope === "string"))) return "scopes must be an array of strings";
  if (body?.returnTo !== undefined && typeof body.returnTo !== "string") return "returnTo must be a URL string";
  if (body?.mobile !== undefined && typeof body.mobile !== "boolean") return "mobile must be a boolean";
  return { ...base, scopes: body?.scopes, returnTo: body?.returnTo, mobile: body?.mobile };
}

router.get("/connections", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, () => listResponse(userId));
});

router.post("/connections", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const input = parseCreateInput(await c.req.json().catch(() => null));
  if (typeof input === "string") return c.json({ message: input, code: CODES.inputInvalid }, 400);
  return respond(c, () => createConnection(userId, input), 201);
});

router.post("/connections/authorizations", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const input = parseAuthorizationInput(await c.req.json().catch(() => null));
  if (typeof input === "string") return c.json({ message: input, code: CODES.inputInvalid }, 400);
  return respond(c, () => startConnectionAuthorization(userId, input), 201);
});

router.get("/connections/authorizations/:id", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, () => getConnectionAuthorization(userId, c.req.param("id")));
});

router.post("/connections/authorizations/:id/code", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const body = await c.req.json().catch(() => null) as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!/^\d{4,8}$/.test(code)) return c.json({ message: "code must be the digits the service shows", code: CODES.inputInvalid }, 400);
  return respond(c, () => submitConnectionAuthorizationCode(userId, c.req.param("id"), code));
});

router.post("/connections/authorizations/:id/complete", async (c) => {
  const userId = actor(c, { agent: false });
  if (userId instanceof Response) return userId;
  return respond(c, () => completeConnectionAuthorization(userId, c.req.param("id")));
});

router.post("/connections/authorizations/:id/grant", async (c) => {
  const userId = actor(c, { agent: false });
  if (userId instanceof Response) return userId;
  const body = await c.req.json().catch(() => null) as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (!/^[\w.~-]{1,512}$/.test(code)) return c.json({ message: "code must be the authorization code the app received", code: CODES.inputInvalid }, 400);
  return respond(c, () => grantConnectionAuthorization(userId, c.req.param("id"), code));
});

router.patch("/connections/:id", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== "object" || body === null || !("name" in body) || (body.name !== null && typeof body.name !== "string")) {
    return c.json({ message: "name must be a string, or null to clear it", code: CODES.inputInvalid }, 400);
  }
  return respond(c, async () => {
    const connection = await connections.rename(userId, c.req.param("id"), body.name as string | null);
    await publishConnectionsChanged(userId);
    announceChannels(connection.channels.map((channel) => channel.spaceId), []);
    return connection;
  });
});

router.delete("/connections/:id", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const id = c.req.param("id");
  return respond(c, async () => {
    const { spaceIds } = await connections.remove(userId, id, { unbindChannels: c.req.query("unbindChannels") === "true" });
    channelsChanged(spaceIds, spaceIds.length > 0 ? [id] : []);
    void forgetConnectionListening(id);
    await publishConnectionsChanged(userId);
    return listResponse(userId);
  });
});

router.delete("/connections/:id/channels/:spaceId", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const spaceId = c.req.param("spaceId");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found", code: CODES.notFound }, 404);
  return respond(c, async () => {
    const connection = await connections.get(userId, c.req.param("id"));
    if (!(await revokeSpaceChannel(userId, spaceId, connection.id))) {
      throw new ConnectionError(404, CODES.notFound, "This connection is not a channel of that Space");
    }
    return connections.get(userId, connection.id);
  });
});

router.get("/connections/:id/chats", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, async () => ({ chats: await connectionChats(userId, c.req.param("id")) }));
});

router.get("/connections/:id/repository-access", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, async () => ({ access: await connections.repositoryAccess(userId, c.req.param("id")) }));
});

router.get("/connections/:id/app-scopes", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, async () => ({ scopes: await connections.appScopes(userId, c.req.param("id")) }));
});

router.get("/connections/:id/activity", async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  return respond(c, () => connectionActivity(userId, c.req.param("id")));
});

router.post("/connections/:id/actions/:action", connectionActionBodyLimit, async (c) => {
  const userId = actor(c, { agent: true });
  if (userId instanceof Response) return userId;
  const request = await readConnectionActionRequest(c);
  if (request instanceof Response) return request;
  return connectionActionResponse(c, () => connections.run({ userId, id: c.req.param("id"), action: c.req.param("action"), ...request }));
});

export const connectionsCallbackRouter = new Hono();

connectionsCallbackRouter.get(CONNECTION_CALLBACK_PATH.replace("/api/connections", ""), async (c) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(await receiveConnectionCallback({
    state: c.req.query("state"),
    installationId: c.req.query("installation_id"),
    code: c.req.query("code"),
    error: c.req.query("error"),
  }), 302);
});

const WEBHOOK_MAX_BYTES = 1024 * 1024;

connectionsCallbackRouter.post(
  "/webhooks/:connector",
  bodyLimit({ maxSize: WEBHOOK_MAX_BYTES, onError: (c) => c.json({ message: "Delivery too large" }, 413) }),
  async (c) => {
    const answer = await receiveConnectionWebhook(c.req.param("connector"), {
      body: new Uint8Array(await c.req.arrayBuffer()),
      headers: c.req.raw.headers,
    });
    return answer.body === null ? c.body(null, answer.status) : c.json(answer.body, answer.status);
  },
);

export default router;
