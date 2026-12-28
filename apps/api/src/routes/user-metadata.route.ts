import { userMetadata, userProfiles } from "@cohub/db";
import { isMetadataNamespace } from "@cohub/protocol/public-identifiers";
import { and, eq, isNull, ne, sum } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import { db } from "../db/index.js";
import { useAccountPrincipal } from "../lib/middleware.js";
import { ensureCurrentUserProfile } from "../user-profiles.js";

const MAX_NAMESPACE_BYTES = 16 * 1024;
const MAX_USER_BYTES = 64 * 1024;
const MAX_DEPTH = 5;
type Fields = Record<string, unknown>;

const isJsonbText = (text: string) => !text.includes("\0") && !/\p{Surrogate}/u.test(text);

function canStore(value: unknown, depth = 0): boolean {
  if (typeof value === "string") return isJsonbText(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (value === null || typeof value !== "object") return true;
  if (depth >= MAX_DEPTH) return false;

  for (const [key, item] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) return false;
    if (!isJsonbText(key) || !canStore(item, depth + 1)) return false;
  }
  return true;
}

const fields = z.custom<Fields>(z.util.isObject).refine(canStore).optional();
const patchSchema = z.strictObject({ public: fields, private: fields })
  .refine((patch) => Object.keys(patch).length > 0);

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

function metadataTarget(c: Context) {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const namespace = c.req.param("namespace");
  if (!isMetadataNamespace(namespace)) return c.json({ message: "Invalid metadata namespace" }, 400);
  c.header("Cache-Control", "private, no-store");
  return { user, namespace };
}

router.get("/:namespace", async (c) => {
  const target = metadataTarget(c);
  if (target instanceof Response) return target;
  const [row] = await db.select(columns).from(userMetadata)
    .innerJoin(userProfiles, activeOwner).where(match(target.user.uuid, target.namespace));
  return c.json(row ?? { public: {}, private: {} });
});

const patchBodyLimit = bodyLimit({
  maxSize: MAX_USER_BYTES,
  onError: (c) => c.json({ message: "Metadata patch too large" }, 413),
});

router.patch("/:namespace", patchBodyLimit, async (c) => {
  const target = metadataTarget(c);
  if (target instanceof Response) return target;
  const { user, namespace } = target;
  const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ message: "Invalid metadata patch" }, 400);
  const patch = parsed.data;
  const userUuid = user.uuid;
  const active = and(eq(userProfiles.userUuid, userUuid), isNull(userProfiles.deactivatedAt));
  const [existing] = await db.select({ id: userProfiles.userUuid }).from(userProfiles).where(active);
  if (!existing) await ensureCurrentUserProfile(user);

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
