import { capabilityAccess, capabilityScopes } from "@cohub/protocol";
import { capabilityOf, type ConnectorDefinition, scopesOf } from "../connector.js";
import { api, invalid, scope } from "./api.js";
import { calendarActions, calendarRead } from "./calendar.js";
import { docsActions } from "./docs.js";
import { driveActions } from "./drive.js";
import { draftActions, gmailActions, sendActions } from "./gmail.js";
import { sheetsActions } from "./sheets.js";

const required = ["openid", scope("userinfo.email"), scope("userinfo.profile")];
const implied = new Map(["drive", "documents", "spreadsheets", "calendar.events"].map((name) => [scope(name), scope(`${name}.readonly`)]));

function expand(items: string[]) {
  const result = new Set(items.map((item) => item === "email" || item === "profile" ? scope(`userinfo.${item}`) : item));
  for (const [write, read] of implied) if (result.has(write)) result.add(read);
  return result;
}

export function createGoogleConnector(gmail = true): ConnectorDefinition {
  const capabilities = [
    capabilityOf("drive", driveActions), capabilityOf("docs", docsActions), capabilityOf("sheets", sheetsActions), capabilityOf("calendar", calendarActions),
    ...(gmail ? [capabilityOf("gmail", gmailActions), capabilityOf("gmail_drafts", draftActions), capabilityOf("gmail_send", { send_email: sendActions.send_email })] : []),
  ];
  const scopes = scopesOf(required, capabilities, {});
  return {
    id: "google", name: "Google", fields: [], exclusive: true, capabilities, scopes,
    auth: {
      type: "oauth", pkce: true, tokenRequest: "form",
      endpoints: () => ({
        authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenUrl: "https://oauth2.googleapis.com/token",
        revokeUrl: "https://oauth2.googleapis.com/revoke",
      }),
      authorizeParams: { access_type: "offline", include_granted_scopes: "true", prompt: "consent select_account" },
      requestScopes(requested) {
        const selected = expand(requested);
        if (calendarRead.some((item) => selected.has(item)) && !calendarRead.every((item) => selected.has(item))) {
          throw invalid("Google Calendar requires a complete permission set. Use --access calendar:read or calendar:write.");
        }
        const redundant = new Set(requested.map((item) => implied.get(item)));
        return requested.filter((item) => !redundant.has(item));
      },
      grantScopes(granted, allowed) {
        const approved = expand(granted);
        const selected = expand(allowed);
        const held = scopes.supported.filter((item) => approved.has(item) && selected.has(item));
        const enabled = new Set(required);
        for (const capability of capabilities) {
          const level = capabilityAccess(capability, held);
          if (level) for (const item of capabilityScopes(capability, level)) enabled.add(item);
        }
        return held.filter((item) => enabled.has(item));
      },
    },
    async identify(ctx) {
      const user = await api<{ sub: string; email: string; picture?: string }>(ctx, "oauth2/v3/userinfo");
      if (!user.sub || !user.email) throw new Error("Google account ID or email missing");
      return { accountId: user.sub, label: user.email, avatarUrl: user.picture || null };
    },
    actions: { ...driveActions, ...docsActions, ...sheetsActions, ...calendarActions, ...(gmail ? { ...gmailActions, ...draftActions, ...sendActions } : {}) },
  };
}

export const googleConnector = createGoogleConnector();
