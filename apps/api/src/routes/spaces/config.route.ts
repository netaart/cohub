import { SANDBOX_SPECS, getIdleBaseAt, getSandboxSpecRank, isSandboxSpecId, resolveSpaceSandboxAutoDestroyPolicy, type SandboxSpecId } from "@cohub/sandbox-controller";
import { createLogger } from "@cohub/infra/logging";
import { Hono } from "hono";
import { db } from "../../db/index.js";
import { spaces } from "@cohub/db";
import { eq, sql, type SQL } from "drizzle-orm";
import { useAuth, getOptionalAuth, requireValidId, authzDenied } from "../../lib/middleware.js";
import { getSandboxImageCatalog, resolveSpaceSandboxPreferences } from "../../space-sandbox-preferences.js";
import { parseSandboxPreferences } from "../../sandbox-preferences.js";
import { scheduleSandboxAutoDestroy } from "../../sandbox-idle-scheduler.js";
import type { SpaceSandboxAutoDestroyInput } from "../../space-create.js";
import { getSpaceSandboxBySpaceId, markSandboxSpecPendingRestart, resizeSpaceSandboxToSpec } from "../../space-sandboxes.js";
import { hasPermission } from "../../permissions.js";
import { dispatchSpaceListChanged } from "../../space-list-events.js";
import { parseSpaceGuestInput, readSpaceGuestConfig } from "../../space-guest.js";
import { type SpaceConfigInput, createSandboxSpecRequiredResponse, getSpaceSandboxProvider, isRecord, normalizeSpaceSandboxAutoDestroyInput } from "./space-config.js";
import { serializeSpaceForResponse } from "./space-response.js";

const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono();

const jsonObjectOrEmpty = (value: SQL) => sql`case when jsonb_typeof(${value}) = 'object' then ${value} else '{}'::jsonb end`;

const updateSpaceConfig = (spaceId: string, { sandbox, guest }: SpaceConfigInput) => {
  let config = jsonObjectOrEmpty(sql`${spaces.meta}->'config'`);
  if (sandbox) {
    const current = jsonObjectOrEmpty(sql`${spaces.meta} #> '{config,sandbox}'`);
    config = sql`jsonb_set(${config}, '{sandbox}', ${current} || ${JSON.stringify(sandbox)}::jsonb)`;
  }
  if (guest === null) config = sql`(${config} - 'guest')`;
  else if (guest) config = sql`jsonb_set(${config}, '{guest}', ${JSON.stringify(guest)}::jsonb)`;
  return db.update(spaces).set({
    meta: sql`jsonb_set(coalesce(${spaces.meta}, '{}'::jsonb), '{config}', ${config})`,
    updatedAt: new Date(),
    ...(sandbox ? { lastActivityAt: new Date() } : {}),
  }).where(eq(spaces.id, spaceId)).returning();
};

router.get("/:id/config", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "space.view", { spaceId }))) return authzDenied(c);

  const [space] = await db.select().from(spaces).where(eq(spaces.id, spaceId)).limit(1);
  if (!space) return c.json({ message: "space not found" }, 404);

  const [resolved, sandbox] = await Promise.all([
    resolveSpaceSandboxPreferences(spaceId),
    getSpaceSandboxBySpaceId(spaceId),
  ]);
  const appliedMeta = isRecord(sandbox?.meta) ? sandbox.meta : {};
  const pendingRestart = resolved.applicable && Boolean(sandbox) && (
    sandbox?.desiredImage !== resolved.imageRef.split("/").pop() || appliedMeta.appliedSpec !== resolved.effective.spec
  );
  return c.json({
    config: {
      sandbox: {
        provider: getSpaceSandboxProvider(space),
        autoDestroy: resolveSpaceSandboxAutoDestroyPolicy(space.meta),
        spec: resolved.effective.spec,
        image: resolved.effective.image,
        preferences: {
          requested: resolved.requested,
          effective: resolved.effective,
          applied: { image: appliedMeta.appliedImage ?? null, spec: appliedMeta.appliedSpec ?? null },
          overrides: resolved.overrides,
          origins: resolved.origins,
          sources: resolved.sources,
          warnings: resolved.warnings,
          images: Object.keys(getSandboxImageCatalog()),
          pendingRestart,
          applicable: resolved.applicable,
        },
        appliedSpec: isRecord(sandbox?.meta) && isSandboxSpecId(sandbox.meta.appliedSpec) ? sandbox.meta.appliedSpec : null,
        specPendingRestart: isRecord(sandbox?.meta) ? sandbox.meta.specPendingRestart === true : false,
        allowedSpec: resolved.allowedSpec,
        specs: SANDBOX_SPECS,
      },
      guest: readSpaceGuestConfig(space.meta),
    },
  });
});

router.patch("/:id/config", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "space.edit", { spaceId }))) return authzDenied(c);

  const [space] = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, spaceId)).limit(1);
  if (!space) return c.json({ message: "space not found" }, 404);

  const body = await c.req.json<SpaceConfigInput>().catch(() => null);
  if (!body) return c.json({ message: "invalid body" }, 400);

  const guest = body.guest === undefined ? undefined : await parseSpaceGuestInput(spaceId, body.guest);
  if (body.guest !== undefined && guest === undefined) {
    return c.json({ code: "guest_app_invalid", message: "guest page must be a published public App in this Space" }, 400);
  }
  if (!body.sandbox && guest !== undefined) {
    const [updated] = await updateSpaceConfig(spaceId, { guest });
    if (!updated) return c.json({ message: "failed to update space config" }, 500);
    await dispatchSpaceListChanged(spaceId);
    return c.json({ space: await serializeSpaceForResponse(updated, user) });
  }

  let autoDestroy: SpaceSandboxAutoDestroyInput | undefined;
  let nextSpec: SandboxSpecId;
  let resolved: Awaited<ReturnType<typeof resolveSpaceSandboxPreferences>>;
  try {
    if (body.sandbox?.autoDestroy !== undefined) autoDestroy = normalizeSpaceSandboxAutoDestroyInput(body.sandbox.autoDestroy);
    const image = body.sandbox?.image;
    if (image != null) {
      parseSandboxPreferences({ image });
      if (!getSandboxImageCatalog()[image]) throw new Error("Sandbox image is unavailable");
    }
    resolved = await resolveSpaceSandboxPreferences(spaceId, {
      ...(image !== undefined ? { image } : {}),
      ...(body.sandbox?.spec !== undefined ? { spec: body.sandbox.spec } : {}),
    });
    nextSpec = resolved.effective.spec;
  } catch (error) {
    return c.json({ message: error instanceof Error ? error.message : "invalid space config" }, 400);
  }

  const allowedSpec = resolved.allowedSpec;
  if (body.sandbox?.spec && getSandboxSpecRank(body.sandbox.spec) > getSandboxSpecRank(allowedSpec)) {
    return createSandboxSpecRequiredResponse(c, body.sandbox.spec);
  }

  const [updated] = await updateSpaceConfig(spaceId, {
    sandbox: { autoDestroy, spec: body.sandbox?.spec, image: body.sandbox?.image },
    guest,
  });
  if (!updated) return c.json({ message: "failed to update space config" }, 500);

  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  if (autoDestroy) {
    const baseAt = (sandbox && getIdleBaseAt(sandbox)) ?? updated.createdAt;
    await scheduleSandboxAutoDestroy({ spaceId, policy: autoDestroy, baseAt }).catch((error) => logger.error("[SandboxAutoDestroy] failed to reschedule policy", { spaceId, error }));
  }

  const imageChanged = Boolean(sandbox) && sandbox?.desiredImage !== resolved.imageRef.split("/").pop();
  const specResult = body.sandbox?.spec !== undefined && !imageChanged ? await resizeSpaceSandboxToSpec({ spaceId, specId: nextSpec }).catch(async (error) => {
    logger.warn("[SandboxSpec] failed to resize sandbox", { spaceId, specId: nextSpec, error });
    await markSandboxSpecPendingRestart({ spaceId, specId: nextSpec, reason: "resize_failed" }).catch((markError) => {
      logger.warn("[SandboxSpec] failed to mark pending restart", { spaceId, specId: nextSpec, error: markError });
    });
    return { resized: false, pendingRestart: true, message: error instanceof Error ? error.message : String(error) };
  }) : { resized: false, pendingRestart: imageChanged };

  await dispatchSpaceListChanged(spaceId);
  return c.json({ space: await serializeSpaceForResponse(updated, user), sandbox: specResult });
});

export default router;
