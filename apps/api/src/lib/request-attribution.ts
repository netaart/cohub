import { normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";
import type { Context } from "hono";
import type { RequestPrincipal } from "./middleware.js";

export function getRequestAttribution(c: Context): UsageAttribution | null {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "app_session") {
    return normalizeUsageAttribution({ kind: "app", id: principal.appSession.appId, versionId: principal.appSession.appVersionId });
  }
  return principal?.type === "execution" ? principal.execution.attribution : null;
}
