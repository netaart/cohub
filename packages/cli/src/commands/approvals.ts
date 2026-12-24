import { APPROVAL_DECISIONS, type ApprovalDecision } from "@neta-art/cohub";
import type { Command } from "commander";
import { createClient } from "../client.js";
import { error, formatLocalDateTime, handleHttp, json as outJson, jsonRequested, ok, table } from "../output.js";
import { resolveSpace } from "../space.js";

export function registerApprovals(sessionsCmd: Command, spacesCmd: Command): void {
  const approvals = sessionsCmd.command("approvals").description("Approve or decline what a local Harness asks to do");

  approvals
    .command("ls <sessionId>")
    .description("Requests waiting for a decision")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const result = await createClient().space(spaceId).getSessionApprovals(sessionId);
        if (jsonRequested(opts)) return outJson(result);
        if (result.approvals.length === 0) return console.log("  (none)");
        table(result.approvals.map((item) => ({ ...item, request: item.command ?? item.paths?.join(", ") ?? "", decisions: item.decisions.join(", ") })), [
          { key: "id", label: "ID" },
          { key: "kind", label: "KIND" },
          { key: "request", label: "REQUEST" },
          { key: "decisions", label: "DECISIONS" },
          { key: "expiresAt", label: "EXPIRES", format: formatLocalDateTime },
        ]);
        if (!result.canDecide) console.log("\nYou can see these but not decide them: deciding needs full access to this chat.");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  approvals
    .command("decide <sessionId> <approvalId> <decision>")
    .description(`Decide a request: ${APPROVAL_DECISIONS.join(", ")}`)
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, approvalId: string, decision: string, opts: { json?: boolean }) => {
      if (!(APPROVAL_DECISIONS as readonly string[]).includes(decision)) {
        return error("Invalid decision", `Use one of: ${APPROVAL_DECISIONS.join(", ")}`);
      }
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const result = await createClient().space(spaceId).decideApproval(sessionId, approvalId, decision as ApprovalDecision);
        if (jsonRequested(opts)) return outJson(result);
        ok(`Sent: ${decision}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
