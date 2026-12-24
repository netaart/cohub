import { normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";
import { isSignedAppSessionToken, verifyAppSessionToken, type AppSessionPrincipal } from "./app-sessions.js";
import { isAppBrowserTokenLive } from "./lib/app-browser-epoch.js";

export type InternalCaller = {
  subject: { uuid: string; appSession?: AppSessionPrincipal };
  appSession: AppSessionPrincipal | null;
};

/** An ended or foreign App token yields null: it must never fall back to the account's own access. */
export async function resolveInternalCaller(userId: string, authToken?: string | null): Promise<InternalCaller | null> {
  const appSession = authToken ? verifyAppSessionToken(authToken) : null;
  if (authToken && isSignedAppSessionToken(authToken) && !(appSession && await isAppBrowserTokenLive(appSession))) return null;
  if (appSession && appSession.userUuid !== userId) return null;
  return { subject: appSession ? { uuid: userId, appSession } : { uuid: userId }, appSession };
}

export const internalCallerAttribution = (caller: InternalCaller): UsageAttribution | null =>
  caller.appSession
    ? normalizeUsageAttribution({ kind: "app", id: caller.appSession.appId, versionId: caller.appSession.appVersionId })
    : null;
