import { userMetadata, userProfiles } from "@cohub/db";
import { and, eq, isNull, ne, sum } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { db } from "../db/index.js";
import { useAccountPrincipal } from "../lib/middleware.js";
import { ensureCurrentUserProfile } from "../user-profiles.js";

const MAX_NAMESPACE_BYTES = 16 * 1024;
const MAX_USER_BYTES = 64 * 1024;
type Fields = Record<string, unknown>;
type Patch = { public?: Fields; private?: Fields };

export function validNamespace(value: string) {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) && value !== "constructor" && value !== "prototype";
}

function validValue(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (!value || typeof value !== "object") return true;
  return depth < 5 && Object.entries(value).every(([key, item]) =>
    !["__proto__", "constructor", "prototype"].includes(key) && validValue(key) && validValue(item, depth + 1));
}

function validPatch(value: unknown): value is Patch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([key, fields]) =>
    (key === "public" || key === "private") && fields && typeof fields === "object" && !Array.isArray(fields) && validValue(fields));
}

function merge(fields: Fields, patch?: Fields) {
  const result = { ...fields };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) delete result[key];
    else result[key] = value;
  }
  return result;
}

const match = (userUuid: string, namespace: string) =>
  and(eq(userMetadata.userUuid, userUuid), eq(userMetadata.namespace, namespace));

const activeOwner = and(eq(userProfiles.userUuid, userMetadata.userUuid), isNull(userProfiles.deactivatedAt));

export async function publicMetadata(userUuid: string, namespace: string) {
  const [row] = await db.select({ data: userMetadata.publicData }).from(userMetadata)
    .innerJoin(userProfiles, activeOwner).where(match(userUuid, namespace));
  return { [namespace]: row?.data ?? {} };
}

const columns = { public: userMetadata.publicData, private: userMetadata.privateData };
const router = new Hono();

router.get("/:namespace", async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const namespace = c.req.param("namespace");
  if (!validNamespace(namespace)) return c.json({ message: "Invalid metadata namespace" }, 400);
  const [row] = await db.select(columns).from(userMetadata)
    .innerJoin(userProfiles, activeOwner).where(match(user.uuid, namespace));
  c.header("Cache-Control", "private, no-store");
  return c.json(row ?? { public: {}, private: {} });
});

router.patch("/:namespace", bodyLimit({ maxSize: MAX_USER_BYTES, onError: (c) => c.json({ message: "Metadata patch too large" }, 413) }), async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const namespace = c.req.param("namespace");
  if (!validNamespace(namespace)) return c.json({ message: "Invalid metadata namespace" }, 400);
  const patch = await c.req.json<unknown>().catch(() => null);
  if (!validPatch(patch)) return c.json({ message: "Invalid metadata patch" }, 400);
  const userUuid = user.uuid;
  const active = and(eq(userProfiles.userUuid, userUuid), isNull(userProfiles.deactivatedAt));
  const [existing] = await db.select({ id: userProfiles.userUuid }).from(userProfiles).where(active);
  if (!existing) await ensureCurrentUserProfile(user);

  c.header("Cache-Control", "private, no-store");
  return db.transaction(async (tx) => {
    // Serialize first writes, cross-namespace quota checks and account deactivation.
    const [profile] = await tx.select({ id: userProfiles.userUuid }).from(userProfiles).where(active).for("update");
    if (!profile) return c.json({ message: "Active profile required" }, 403);
    const where = match(userUuid, namespace);
    const [row] = await tx.select(columns).from(userMetadata).where(where);
    const publicData = merge(row?.public ?? {}, patch.public);
    const privateData = merge(row?.private ?? {}, patch.private);
    const result = { public: publicData, private: privateData };
    if (!Object.keys(publicData).length && !Object.keys(privateData).length) {
      if (row) await tx.delete(userMetadata).where(where);
      return c.json(result);
    }
    const sizeBytes = Buffer.byteLength(JSON.stringify(result)) + namespace.length;
    if (sizeBytes > MAX_NAMESPACE_BYTES) return c.json({ message: "Namespace exceeds 16 KiB" }, 413);
    const [other] = await tx.select({ bytes: sum(userMetadata.sizeBytes) }).from(userMetadata)
      .where(and(eq(userMetadata.userUuid, userUuid), ne(userMetadata.namespace, namespace)));
    if (Number(other?.bytes ?? 0) + sizeBytes > MAX_USER_BYTES) return c.json({ message: "User metadata exceeds 64 KiB" }, 413);
    const data = { publicData, privateData, sizeBytes };
    if (row) await tx.update(userMetadata).set(data).where(where);
    else await tx.insert(userMetadata).values({ userUuid, namespace, ...data });
    return c.json(result);
  });
});

export default router;
