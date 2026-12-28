import { createHash } from "node:crypto";
import * as z from "zod";

export const approvalSecretPrefix = "feishu-approval:";
const id = z.string().min(1).max(256);
const delivery = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url_verification"), token: id, challenge: id }),
  z.object({
    type: z.literal("event_callback"), token: id, uuid: id,
    event: z.object({
      type: z.enum(["approval_instance", "approval_task"]), app_id: id, approval_code: id, instance_code: id,
      task_id: id.optional(), status: id, operate_time: z.union([z.string(), z.int()]).transform(String).optional(),
    }),
  }),
]);

export function approvalDelivery(name: string, body: unknown) {
  const parsed = delivery.safeParse(body);
  if (!parsed.success) return null;
  const input = parsed.data;
  const secret = approvalSecretPrefix + createHash("sha256").update(input.token).digest("hex");
  if (input.type === "url_verification") return { secret, challenge: input.challenge };
  const { event, uuid } = input;
  if (event.type === "approval_task" && !event.task_id) return null;
  const eventId = createHash("sha256").update(JSON.stringify([name, event.app_id, uuid])).digest("hex");
  return {
    secret, eventId,
    body: {
      type: event.type === "approval_task" ? "approval.task_changed" : "approval.instance_changed",
      appId: event.app_id, approvalCode: event.approval_code, instanceCode: event.instance_code,
      taskId: event.task_id, status: event.status, operateTime: event.operate_time,
    },
  };
}
