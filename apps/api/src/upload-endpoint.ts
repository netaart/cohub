import type { ExecutionAuthPrincipal } from "./auth.js";
import { getSpaceSandboxBySpaceId } from "./space-sandboxes.js";

export async function resolveUploadEndpoint(execution: ExecutionAuthPrincipal | null) {
  if (!execution) return "public";
  const sandbox = await getSpaceSandboxBySpaceId(execution.spaceId);
  return sandbox?.provider === "cloud" ? "internal" : "public";
}
