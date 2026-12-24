import {
  DESKTOP_TIMEOUT_ERROR,
  formatDesktopCommandReply,
  type DesktopCommandRecord,
} from "@cohub/protocol/desktop-command";
import { type ResumeSessionDependencies, type ResumeSessionInput, resumeSession } from "../sessions/reply.js";

export const DESKTOP_REPLY_SOURCE = "desktop_reply";

export function desktopReplyDueIn(record: DesktopCommandRecord, now = Date.now()): number {
  if (!record.reply || record.settledAt) return 0;
  return Math.max(0, Date.parse(record.reply.by) - now);
}

export async function deliverDesktopReply(deps: ResumeSessionDependencies, record: DesktopCommandRecord) {
  const { reply } = record;
  if (!reply) return null;
  const outcome: DesktopCommandRecord = record.settledAt ? record : { ...record, status: "timeout", error: DESKTOP_TIMEOUT_ERROR };
  const delivery: ResumeSessionInput = {
    spaceId: reply.spaceId,
    sessionId: reply.sessionId,
    userUuid: record.actorUserId,
    settingsTurnId: reply.turnId,
    content: [{ type: "text", text: formatDesktopCommandReply(outcome) }],
    clientMessageId: `desktop:${record.commandId}:${record.createdAt}`,
    source: DESKTOP_REPLY_SOURCE,
    wake: true,
  };
  const resumed = await resumeSession(deps, delivery);
  return resumed?.mode === "blocked" ? resumeSession(deps, { ...delivery, wake: false }) : resumed;
}
