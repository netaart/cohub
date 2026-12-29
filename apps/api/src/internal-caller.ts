import { verifyUserAccessToken } from "@cohub/identity";
import { normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";
import { isSignedAppSessionToken, verifyAppSessionToken, type AppSessionPrincipal } from "./app-sessions.js";
import { config } from "./config.js";
import { isAppBrowserTokenLive } from "./lib/app-browser-epoch.js";

export type InternalCaller = {
  subject: { uuid: string; appSession?: AppSessionPrincipal };
  appSession: AppSessionPrincipal | null;
  oauthClientId: string | null;
};

/** An ended or foreign App token yields null: it must never fall back to the account's own access. */
export async function resolveInternalCaller(userId: string, authToken?: string | null): Promise<InternalCaller | null> {
  const appSession = authToken ? verifyAppSessionToken(authToken) : null;
  if (authToken && isSignedAppSessionToken(authToken) && !(appSession && await isAppBrowserTokenLive(appSession))) return null;
  if (appSession && appSession.userUuid !== userId) return null;
  let oauthClientId: string | null = null;
  if (!appSession && authToken?.startsWith("eyJ") && authToken.split(".").length === 3 && config.logtoEndpoint) {
    const authUser = await verifyUserAccessToken({ token: authToken, logtoEndpoint: config.logtoEndpoint }).catch(() => null);
    if (authUser && authUser.uuid !== userId) return null;
    oauthClientId = authUser?.clientId?.trim() || null;
  }
  return { subject: appSession ? { uuid: userId, appSession } : { uuid: userId }, appSession, oauthClientId };
}

export const internalCallerAttribution = (caller: InternalCaller): UsageAttribution | null =>
  caller.appSession
    ? normalizeUsageAttribution({ kind: "app", id: caller.appSession.appId, versionId: caller.appSession.appVersionId })
    : null;
