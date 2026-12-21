import { Hono, type Context } from "hono";
import { SYSTEM_ENV_KEY_SET } from "@cohub/protocol/sandbox";
import { listSpaceEnv, SpaceEnvError, updateSpaceEnv, type SpaceEnvEntry } from "@cohub/core/space-env";
import { createLogger } from "@cohub/infra/logging";
import { db } from "../../db/index.js";
import { useAuth, requireValidId, authzDenied } from "../../lib/middleware.js";
import { hasPermission } from "../../permissions.js";
import { setSpaceEnv } from "../../space-sessions.js";
import { spaceEnvBox } from "../../space-env.js";

const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono();

async function authorize(c: Context) {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "space.edit", { spaceId }))) return authzDenied(c);
  return { user, spaceId };
}

const reservedName = (c: Context, name: string) =>
  SYSTEM_ENV_KEY_SET.has(name) ? c.json({ message: `env name "${name}" is reserved by the system` }, 400) : null;

async function change(
  c: Context,
  input: { spaceId: string; name: string; actor: string; status?: 200 | 201 },
  apply: (current: SpaceEnvEntry[]) => SpaceEnvEntry[] | null,
) {
  const outcome = { missing: false };
  try {
    const result = await updateSpaceEnv(db, spaceEnvBox, { spaceId: input.spaceId, actor: input.actor }, (current) => {
      const next = apply(current);
      outcome.missing = next === null;
      return next;
    });
    if (outcome.missing) return c.json({ message: `env "${input.name}" not found` }, 404);
    if (!result) return c.json({ message: "space not found" }, 404);
    await setSpaceEnv(input.spaceId, result.entries);
    return c.json({ env: result.entries }, input.status ?? 200);
  } catch (error) {
    if (error instanceof SpaceEnvError) return c.json({ message: error.message }, 400);
    throw error;
  }
}

const upsert = (current: SpaceEnvEntry[], entry: SpaceEnvEntry) =>
  current.some((item) => item.name === entry.name)
    ? current.map((item) => (item.name === entry.name ? entry : item))
    : [...current, entry];

router.get("/:id/env", async (c) => {
  const auth = await authorize(c);
  if (auth instanceof Response) return auth;
  const env = await listSpaceEnv(db, spaceEnvBox, auth.spaceId, {
    onUnreadable: (name, error) => logger.error("[SpaceEnv] cannot decrypt env", { spaceId: auth.spaceId, name, error }),
  });
  return c.json({ env });
});

router.post("/:id/env", async (c) => {
  const auth = await authorize(c);
  if (auth instanceof Response) return auth;
  const body = await c.req.json<{ name?: unknown; value?: unknown }>().catch(() => null);
  if (typeof body?.name !== "string" || !body.name.trim() || body.value === undefined || body.value === null) {
    return c.json({ message: "name and value are required" }, 400);
  }
  const entry = { name: body.name.trim(), value: String(body.value) };
  const reserved = reservedName(c, entry.name);
  if (reserved) return reserved;
  return change(c, { spaceId: auth.spaceId, name: entry.name, actor: auth.user.uuid, status: 201 }, (current) => upsert(current, entry));
});

router.put("/:id/env/:name", async (c) => {
  const auth = await authorize(c);
  if (auth instanceof Response) return auth;
  const name = c.req.param("name").trim();
  if (!name) return c.json({ message: "env name is required" }, 400);
  const reserved = reservedName(c, name);
  if (reserved) return reserved;
  const body = await c.req.json<{ value?: unknown }>().catch(() => null);
  if (body?.value === undefined || body.value === null) return c.json({ message: "value is required" }, 400);
  const entry = { name, value: String(body.value) };
  return change(c, { spaceId: auth.spaceId, name, actor: auth.user.uuid }, (current) => upsert(current, entry));
});

router.delete("/:id/env/:name", async (c) => {
  const auth = await authorize(c);
  if (auth instanceof Response) return auth;
  const name = c.req.param("name");
  return change(c, { spaceId: auth.spaceId, name, actor: auth.user.uuid }, (current) =>
    current.some((item) => item.name === name) ? current.filter((item) => item.name !== name) : null);
});

export default router;
