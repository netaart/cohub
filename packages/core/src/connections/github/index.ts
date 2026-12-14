import { CONNECTION_ERROR_CODES as CODES, type ConnectionEventType } from "@cohub/protocol";
import type { ConnectorDefinition } from "../connector.js";
import { ConnectionError } from "../errors.js";
import { githubActions } from "./actions.js";
import { github, repositories } from "./api.js";
import { githubWebhook } from "./webhook.js";

const events = {
  "pull_request.opened": "A pull request was opened.",
  "pull_request.updated": "New commits were pushed to a pull request.",
  "pull_request.review_requested": "A review was requested.",
  "pull_request.closed": "A pull request was closed without merging.",
  "pull_request.merged": "A pull request was merged.",
  "review.submitted": "A reviewer submitted a review.",
  "review.commented": "A reviewer left an inline comment.",
  "issue.opened": "An issue was opened.",
  "issue.labeled": "A label was added to an issue.",
  "issue.commented": "Someone commented on an issue or pull request.",
  "ci.completed": "A workflow run or check suite completed. Check data.event and data.conclusion.",
} satisfies Record<ConnectionEventType<"github">, string>;

type Account = { id: number; login: string; avatar_url: string };
type Installation = { id: number; account: Account; suspended_at: string | null };

export const githubConnector: ConnectorDefinition = {
  id: "github", name: "GitHub", fields: [], exclusive: true,
  auth: {
    type: "oauth", tokenRequest: "json", pkce: false,
    endpoints: () => ({ authorizeUrl: "https://github.com/login/oauth/authorize", tokenUrl: "https://github.com/login/oauth/access_token" }),
  },
  scopes: { required: [], default: [], supported: [] },
  async identify(context) {
    const [user, result] = await Promise.all([
      github<Account>(context, "/user"),
      github<{ installations: Installation[]; total_count: number }>(context, "/user/installations?per_page=100"),
    ]);
    const hint = context.settings.installationId;
    const installation = hint ? result.installations.find((item) => String(item.id) === hint)
      : result.total_count === 1 ? result.installations[0] : undefined;
    if (!installation || installation.suspended_at) {
      throw new ConnectionError(403, CODES.accessDenied, "Choose an active GitHub App installation available to your GitHub account");
    }
    const { account, id } = installation;
    return {
      accountId: String(id), label: account.login, avatarUrl: account.avatar_url,
      settings: { installationId: String(id), owner: account.login, ownerId: String(account.id), userId: String(user.id), login: user.login },
    };
  },
  async chats(context) {
    const result = await repositories(context, 1, 100);
    return result.repositories.map(({ full_name }) => ({ id: full_name.toLowerCase(), name: full_name, direct: false }));
  },
  actions: githubActions,
  events: Object.fromEntries(Object.entries(events).map(([type, description]) => [type, { description, scopes: [] }])),
  webhook: githubWebhook,
};
