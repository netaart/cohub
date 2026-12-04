import { Hono, type Context } from "hono";
import {
  ByokRequestError,
  deleteByokProvider,
  grantByokProvider,
  leaveByokProvider,
  byokProviderName,
  listByokProviders,
  requireByokOwnerUsername,
  revokeByokGrant,
} from "@cohub/core/byok";
import { byokProviders } from "@cohub/db";
import { listByokKinds } from "@cohub/model-runtime/byok";
import {
  BYOK_LOGIN_METHODS,
  BYOK_PROVIDER_NAME_PATTERN,
  isByokProviderKind,
  type ByokLoginInput,
  type ByokProvidersResponse,
} from "@cohub/protocol";
import { and, eq } from "drizzle-orm";
import { cancelByokLogin, completeByokLogin, getByokLogin, notifyByokShared, publishByokChanged, refreshVisibleByokLimits, startByokLogin } from "../byok.js";
import { db } from "../db/index.js";
import type { AuthUser, RequestPrincipal } from "../lib/middleware.js";
import { isPlatformProviderName } from "../llm/models.js";

const router = new Hono();

function owner(c: Context): AuthUser | Response {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "user") return principal.user;
  return principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401);
}

async function providersResponse(userId: string): Promise<ByokProvidersResponse> {
  return { ...(await listByokProviders(db, userId)), kinds: listByokKinds() };
}

/** Run a change, tell everyone affected, and answer with the caller's lists. */
async function respond(c: Context, userId: string, change: () => Promise<Iterable<string>>) {
  try {
    const affected = await change();
    await publishByokChanged(affected);
    return c.json(await providersResponse(userId));
  } catch (error) {
    if (error instanceof ByokRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
}

function parseLoginInput(value: unknown): ByokLoginInput | string {
  const body = value as Partial<ByokLoginInput> | null;
  if (!isByokProviderKind(body?.kind)) return `kind must be one of: ${listByokKinds().map((item) => item.kind).join(", ")}`;
  if (typeof body.name !== "string" || !BYOK_PROVIDER_NAME_PATTERN.test(body.name)) {
    return "name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit";
  }
  if (body.method !== undefined && !BYOK_LOGIN_METHODS.includes(body.method)) return `method must be one of: ${BYOK_LOGIN_METHODS.join(", ")}`;
  return { kind: body.kind, name: body.name, method: body.method ?? "device" };
}

router.get("/byok/providers", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  refreshVisibleByokLimits(user.uuid);
  return c.json(await providersResponse(user.uuid));
});

router.delete("/byok/providers/:name", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => deleteByokProvider(db, user.uuid, c.req.param("name")));
});

router.post("/byok/providers/:name/grants", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { username?: unknown } | null;
  if (typeof body?.username !== "string" || !body.username.trim()) return c.json({ message: "username is required" }, 400);
  const username = body.username;
  return respond(c, user.uuid, async () => {
    const grant = await grantByokProvider(db, { ownerId: user.uuid, name: c.req.param("name"), username });
    if (grant.created) {
      await notifyByokShared({ ownerId: user.uuid, granteeId: grant.granteeId, providerId: grant.providerId, provider: grant.catalogName });
    }
    return [user.uuid, grant.granteeId];
  });
});

router.delete("/byok/providers/:name/grants/:userId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const granteeId = c.req.param("userId");
  return respond(c, user.uuid, async () => {
    await revokeByokGrant(db, { ownerId: user.uuid, name: c.req.param("name"), granteeId });
    return [user.uuid, granteeId];
  });
});

router.delete("/byok/shared/:name{.+}", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, async () => {
    const { ownerId } = await leaveByokProvider(db, { userId: user.uuid, name: c.req.param("name") });
    return [user.uuid, ownerId];
  });
});

router.post("/byok/logins", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const input = parseLoginInput(await c.req.json().catch(() => null));
  if (typeof input === "string") return c.json({ message: input }, 400);
  let username: string;
  try {
    username = await requireByokOwnerUsername(db, user.uuid);
  } catch (error) {
    if (error instanceof ByokRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
  const catalogName = byokProviderName(username, input.name);
  if (await isPlatformProviderName(catalogName)) {
    return c.json({ message: `Provider name "${catalogName}" is reserved by the platform` }, 409);
  }
  const [existing] = await db
    .select({ kind: byokProviders.kind })
    .from(byokProviders)
    .where(and(eq(byokProviders.userId, user.uuid), eq(byokProviders.name, input.name)))
    .limit(1);
  if (existing && existing.kind !== input.kind) {
    return c.json({ message: `Provider name "${input.name}" is already used by another kind of provider` }, 409);
  }
  return c.json(await startByokLogin(user.uuid, input), 201);
});

router.get("/byok/logins/:id", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const login = await getByokLogin(user.uuid, c.req.param("id"));
  return login ? c.json(login) : c.json({ message: "Sign-in not found" }, 404);
});

router.post("/byok/logins/:id/callback", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { url?: unknown } | null;
  if (typeof body?.url !== "string" || !body.url.trim()) return c.json({ message: "url is required" }, 400);
  try {
    const login = await completeByokLogin(user.uuid, c.req.param("id"), body.url);
    return login ? c.json(login) : c.json({ message: "Sign-in not found" }, 404);
  } catch (error) {
    if (error instanceof ByokRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.delete("/byok/logins/:id", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const login = await cancelByokLogin(user.uuid, c.req.param("id"));
  return login ? c.json(login) : c.json({ message: "Sign-in not found" }, 404);
});

export default router;
