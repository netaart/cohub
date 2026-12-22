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

type EnvPatch = { name: string; value?: string; secret?: boolean };

const upsert = (current: SpaceEnvEntry[], { name, value, secret }: EnvPatch) => {
  const stored = current.find((item) => item.name === name);
  const next = value ?? stored?.value;
  if (next === undefined) return null;
  const entry = { name, value: next, secret: secret ?? stored?.secret ?? false };
  return stored ? current.map((item) => (item === stored ? entry : item)) : [...current, entry];
};

const readPatch = (body: { value?: unknown; secret?: unknown } | null) => ({
  value: body?.value === undefined || body.value === null ? undefined : String(body.value),
  secret: typeof body?.secret === "boolean" ? body.secret : undefined,
});

const invalidSecret = (c: Context, body: { secret?: unknown } | null) =>
  body?.secret === undefined || typeof body.secret === "boolean" ? null : c.json({ message: "secret must be a boolean" }, 400);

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
  const body = await c.req.json<{ name?: unknown; value?: unknown; secret?: unknown }>().catch(() => null);
  if (typeof body?.name !== "string" || !body.name.trim() || body.value === undefined || body.value === null) {
    return c.json({ message: "name and value are required" }, 400);
  }
  const entry = { name: body.name.trim(), ...readPatch(body) };
  const invalid = reservedName(c, entry.name) ?? invalidSecret(c, body);
  if (invalid) return invalid;
  return change(c, { spaceId: auth.spaceId, name: entry.name, actor: auth.user.uuid, status: 201 }, (current) => upsert(current, entry));
});

router.put("/:id/env/:name", async (c) => {
  const auth = await authorize(c);
  if (auth instanceof Response) return auth;
  const name = c.req.param("name").trim();
  if (!name) return c.json({ message: "env name is required" }, 400);
  const body = await c.req.json<{ value?: unknown; secret?: unknown }>().catch(() => null);
  const invalid = reservedName(c, name) ?? invalidSecret(c, body);
  if (invalid) return invalid;
  const entry = { name, ...readPatch(body) };
  if (entry.value === undefined && entry.secret === undefined) return c.json({ message: "value or secret is required" }, 400);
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
