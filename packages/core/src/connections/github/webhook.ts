import { createHmac, timingSafeEqual } from "node:crypto";
import { CONNECTION_EVENT_TYPES, type ConnectionEventType } from "@cohub/protocol";
import type { ConnectorWebhook } from "../connector.js";

function parse(body: Uint8Array) {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

type Event = ConnectionEventType<"github">;
const types: ReadonlySet<string> = new Set(CONNECTION_EVENT_TYPES.github);

function typeOf(event: string, action: string, merged: boolean): Event | null {
  const type = `${event}.${action}`;
  switch (type) {
    case "pull_request.closed": return merged ? "pull_request.merged" : type;
    case "pull_request.synchronize": return "pull_request.updated";
    case "pull_request_review.submitted": return "review.submitted";
    case "pull_request_review_comment.created": return "review.commented";
    case "issue_comment.created": return "issue.commented";
    case "issues.opened": return "issue.opened";
    case "issues.labeled": return "issue.labeled";
    case "workflow_run.completed":
    case "check_suite.completed": return "ci.completed";
    default: return event === "pull_request" && types.has(type) ? type as Event : null;
  }
}

export const githubWebhook: ConnectorWebhook = {
  verify({ headers, body }, secret) {
    const signature = headers.get("x-hub-signature-256") ?? "";
    return /^sha256=[a-f0-9]{64}$/.test(signature) && timingSafeEqual(Buffer.from(signature.slice(7), "hex"), createHmac("sha256", secret).update(body).digest());
  },
  receive({ headers, body }) {
    const event = headers.get("x-github-event") ?? "";
    const id = headers.get("x-github-delivery");
    const ignored = { id, accounts: [], payload: null };
    if (event === "ping") return ignored;
    const value = parse(body);
    if (!value) return null;
    // GitHub Actions also reports a check suite for the same workflow run.
    if (event === "check_suite" && value.check_suite?.app?.slug === "github-actions") return ignored;
    const type = typeOf(event, value?.action, value?.pull_request?.merged);
    const repo = value?.repository;
    if (!type || !repo?.full_name || !repo.owner?.login || !repo.id || !value.installation?.id || !value.sender?.id) return ignored;
    if (!id || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) return null;
    const subject = value.pull_request ?? value.issue;
    const comment = value.comment ?? value.review;
    const run = value.workflow_run ?? value.check_suite;
    const data = {
      repository: repo.full_name, repositoryId: repo.id, event, action: value.action,
      number: subject?.number, title: subject?.title, url: comment?.html_url ?? subject?.html_url ?? run?.html_url,
      headSha: subject?.head?.sha ?? run?.head_sha, base: subject?.base?.ref, head: subject?.head?.ref,
      label: value.label?.name, reviewer: value.requested_reviewer?.login ?? value.requested_team?.slug,
      commentId: comment?.id, reviewState: value.review?.state, body: (comment ?? subject)?.body?.slice(0, 8000),
      runId: run?.id, conclusion: run?.conclusion,
    };
    return {
      accounts: [String(value.installation.id)], id,
      payload: { id, type, scope: [repo.full_name.toLowerCase(), repo.owner.login.toLowerCase()], actor: { id: String(value.sender.id), name: value.sender.login }, data },
    };
  },
};
