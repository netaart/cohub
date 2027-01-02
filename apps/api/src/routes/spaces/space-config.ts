import {
  DEFAULT_SANDBOX_SPEC_ID,
  DEFAULT_SPACE_SANDBOX_IDLE_TTL_SECONDS,
  MAX_SPACE_SANDBOX_IDLE_TTL_SECONDS,
  MIN_SPACE_SANDBOX_IDLE_TTL_SECONDS,
  SANDBOX_SPECS,
  isSandboxSpecId,
  type SandboxSpecId,
} from "@cohub/sandbox-controller";
import type { Context } from "hono";
import type { spaces } from "@cohub/db";
import { getSandboxImageCatalog } from "../../space-sandbox-preferences.js";
import { parseSandboxPreferences, type SandboxImageId } from "../../sandbox-preferences.js";
import type { SpaceSandboxAutoDestroyInput, SpaceSandboxProvider } from "../../space-create.js";
import { validateSpaceEnv, SpaceEnvError, type SpaceEnvEntry } from "@cohub/core/space-env";
import { featureGateResponse } from "../../lib/feature-gate.js";

export type SpaceConfigInput = {
  sandbox?: {
    provider?: SpaceSandboxProvider;
    autoDestroy?: SpaceSandboxAutoDestroyInput;
    spec?: SandboxSpecId | null;
    image?: SandboxImageId | null;
  };
  guest?: { appId: string } | null;
};

export const DEFAULT_SPACE_SANDBOX_AUTO_DESTROY: SpaceSandboxAutoDestroyInput = {
  mode: "idle",
  ttlSeconds: DEFAULT_SPACE_SANDBOX_IDLE_TTL_SECONDS,
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const normalizeSpaceSandboxAutoDestroyInput = (value: unknown): SpaceSandboxAutoDestroyInput => {
  if (!isRecord(value) || value.mode !== "idle") {
    throw new Error("sandbox.autoDestroy.mode must be idle");
  }
  const ttlSeconds = Number(value.ttlSeconds);
  if (!Number.isInteger(ttlSeconds)) {
    throw new Error("sandbox.autoDestroy.ttlSeconds must be an integer number of seconds");
  }
  if (ttlSeconds < MIN_SPACE_SANDBOX_IDLE_TTL_SECONDS || ttlSeconds > MAX_SPACE_SANDBOX_IDLE_TTL_SECONDS) {
    throw new Error(`sandbox.autoDestroy.ttlSeconds must be between ${MIN_SPACE_SANDBOX_IDLE_TTL_SECONDS} and ${MAX_SPACE_SANDBOX_IDLE_TTL_SECONDS}`);
  }
  return { mode: "idle", ttlSeconds };
};

const normalizeSpaceSandboxProvider = (value: unknown): SpaceSandboxProvider => {
  if (value === "local") return "local";
  if (value === undefined || value === null || value === "cloud") return "cloud";
  throw new Error("sandbox.provider must be 'cloud' or 'local'");
};

export const getSpaceSandboxProvider = (space: typeof spaces.$inferSelect): SpaceSandboxProvider => {
  const meta = isRecord(space.meta) ? space.meta : {};
  const config = isRecord(meta.config) ? meta.config : {};
  const sandbox = isRecord(config.sandbox) ? config.sandbox : {};
  return sandbox.provider === "local" ? "local" : "cloud";
};

const normalizeSpaceSandboxSpec = (value: unknown): SandboxSpecId => {
  if (value === undefined || value === null) return DEFAULT_SANDBOX_SPEC_ID;
  if (isSandboxSpecId(value)) return value;
  throw new Error(`sandbox.spec must be one of: ${Object.keys(SANDBOX_SPECS).join(", ")}`);
};

export const createSandboxSpecRequiredResponse = (c: Context, specId: SandboxSpecId) =>
  featureGateResponse(c, {
    source: "sandbox_spec",
    message: `${SANDBOX_SPECS[specId].label} sandboxes are available on ${SANDBOX_SPECS[specId].requiredPlan ?? "a higher plan"}.`,
    title: `Upgrade for ${SANDBOX_SPECS[specId].label} sandboxes`,
    conversionMessage: `Choose a higher plan to use ${SANDBOX_SPECS[specId].label} with ${SANDBOX_SPECS[specId].resources.limits.cpu} vCPU and ${SANDBOX_SPECS[specId].resources.limits.memory} memory.`,
  });

export const normalizeSpaceConfigInput = (input?: SpaceConfigInput | null): SpaceConfigInput => {
  const provider = normalizeSpaceSandboxProvider(input?.sandbox?.provider);
  const policy = input?.sandbox?.autoDestroy;
  const spec = input?.sandbox?.spec == null ? null : normalizeSpaceSandboxSpec(input.sandbox.spec);
  const image = input?.sandbox?.image ?? null;
  if (image !== null) {
    parseSandboxPreferences({ image });
    if (!getSandboxImageCatalog()[image]) throw new Error("Sandbox image is unavailable");
  }
  return {
    sandbox: {
      provider,
      autoDestroy: policy === undefined ? DEFAULT_SPACE_SANDBOX_AUTO_DESTROY : normalizeSpaceSandboxAutoDestroyInput(policy),
      spec,
      image,
    },
  };
};

export const validateSpaceEnvForResponse = (envs: SpaceEnvEntry[]) => {
  try {
    validateSpaceEnv(envs);
    return null;
  } catch (error) {
    if (error instanceof SpaceEnvError) return { message: error.message };
    throw error;
  }
};
