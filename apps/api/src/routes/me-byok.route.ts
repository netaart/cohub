import { Hono, type Context } from "hono";
import { deleteByokProvider, listByokProviders } from "@cohub/core/byok";
import { byokProviders } from "@cohub/db";
import { listByokKinds } from "@cohub/model-runtime/byok";
import {
  BYOK_PROVIDER_NAME_PATTERN,
  isByokProviderKind,
  type ByokLoginInput,
  type ByokProvidersResponse,
} from "@cohub/protocol";
import { and, eq } from "drizzle-orm";
import { cancelByokLogin, getByokLogin, publishByokChanged, startByokLogin } from "../byok.js";
import { db } from "../db/index.js";
import type { AuthUser, RequestPrincipal } from "../lib/middleware.js";
import { isPlatformProviderName } from "../llm/models.js";

const router = new Hono();
const RESERVED_NAMES = new Set(["cohub", "local"]);

function owner(c: Context): AuthUser | Response {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "user") return principal.user;
  return principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401);
}

function parseLoginInput(value: unknown): ByokLoginInput | string {
  const body = value as Partial<ByokLoginInput> | null;
  if (!isByokProviderKind(body?.kind)) return `kind must be one of: ${listByokKinds().map((item) => item.kind).join(", ")}`;
  if (typeof body.name !== "string" || !BYOK_PROVIDER_NAME_PATTERN.test(body.name)) {
    return "name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit";
  }
  return { kind: body.kind, name: body.name };
}

router.get("/byok/providers", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const response: ByokProvidersResponse = { providers: await listByokProviders(db, user.uuid), kinds: listByokKinds() };
  return c.json(response);
});

router.delete("/byok/providers/:name", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const name = c.req.param("name");
  if (!(await deleteByokProvider(db, user.uuid, name))) return c.json({ message: `Provider "${name}" not found` }, 404);
  await publishByokChanged(user.uuid);
  return c.json({ ok: true });
});

router.post("/byok/logins", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const input = parseLoginInput(await c.req.json().catch(() => null));
  if (typeof input === "string") return c.json({ message: input }, 400);
  if (RESERVED_NAMES.has(input.name) || await isPlatformProviderName(input.name)) {
    return c.json({ message: `Provider name "${input.name}" is reserved by the platform` }, 409);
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

router.delete("/byok/logins/:id", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const login = await cancelByokLogin(user.uuid, c.req.param("id"));
  return login ? c.json(login) : c.json({ message: "Sign-in not found" }, 404);
});

export default router;
