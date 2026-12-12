import * as z from "zod";
import { defineAction, type ConnectorActionDefinition } from "../connector.js";
import { feishuData, pageOf } from "./api.js";
import { batchOf, currentUserId, invalid, pageInput } from "./refs.js";

type TaskTime = { timestamp?: string; is_all_day?: boolean };
type FeishuTask = {
  guid?: string;
  summary?: string;
  description?: string;
  due?: TaskTime;
  completed_at?: string;
  members?: { id?: string; role?: string }[];
  url?: string;
};

const instant = (timestamp: string | undefined) => (timestamp && timestamp !== "0" ? new Date(Number(timestamp)) : null);

function dueOf(due: TaskTime | undefined) {
  const at = instant(due?.timestamp);
  if (!at) return null;
  return due?.is_all_day ? at.toISOString().slice(0, 10) : at.toISOString();
}

const taskOf = (task: FeishuTask) => ({
  taskId: task.guid ?? null,
  summary: task.summary ?? null,
  description: task.description || null,
  due: dueOf(task.due),
  completedAt: instant(task.completed_at)?.toISOString() ?? null,
  assignees: (task.members ?? []).filter((member) => member.role === "assignee").map((member) => member.id),
  url: task.url ?? null,
});

const taskTime = (value: string) => ({ timestamp: String(Date.parse(value)), is_all_day: !value.includes("T") });

const taskPath = (taskId: string) => `/task/v2/tasks/${encodeURIComponent(taskId)}`;

const taskId = z.string().min(1).describe("Task guid");
const summary = z.string().min(1).max(3000);
const description = z.string().max(3000);
const due = z.union([z.iso.datetime({ offset: true }), z.iso.date()]).describe("ISO 8601 with an offset, or YYYY-MM-DD for a whole day");

export const tasksActions: Record<string, ConnectorActionDefinition> = {
  list_tasks: defineAction({
    description: "Tasks assigned to the user. Tasks the user only created or follows are not listed.",
    effect: "read",
    scopes: ["task:task:read"],
    input: z.object({ completed: z.boolean().optional().describe("true for only completed, false for only open; default both"), ...pageInput(100) }),
    async run(context, input) {
      const page = pageOf(await feishuData(context, "/task/v2/tasks", {
        query: { type: "my_tasks", completed: input.completed, page_size: input.pageSize, page_token: input.pageToken, user_id_type: "open_id" },
      }));
      return { ...page, items: (page.items as FeishuTask[]).map(taskOf) };
    },
  }),
  create_task: defineAction({
    description: "Create a task, assigned to the user unless assignees are given.",
    effect: "write",
    scopes: ["task:task:write"],
    input: z.object({
      summary,
      description: description.optional(),
      due: due.optional(),
      assignees: batchOf(z.string().min(1), 50, "assignees").optional().describe("open_ids"),
    }),
    async run(context, input) {
      const assignees = input.assignees ?? [await currentUserId(context)];
      const data = await feishuData(context, "/task/v2/tasks", {
        method: "POST",
        query: { user_id_type: "open_id" },
        body: {
          summary: input.summary,
          description: input.description,
          due: input.due === undefined ? undefined : taskTime(input.due),
          members: assignees.map((id) => ({ id, type: "user", role: "assignee" })),
        },
      });
      return taskOf((data.task ?? {}) as FeishuTask);
    },
  }),
  update_task: defineAction({
    description: "Change a task's summary, description or due. Fields left out keep their values; a null due clears it.",
    effect: "write",
    scopes: ["task:task:write"],
    input: z.object({ taskId, summary: summary.optional(), description: description.optional(), due: due.nullable().optional() }),
    async run(context, input) {
      const task = {
        summary: input.summary,
        description: input.description,
        due: input.due === undefined ? undefined : input.due && taskTime(input.due),
      };
      const fields = Object.entries(task).filter(([, value]) => value !== undefined).map(([field]) => field);
      if (fields.length === 0) throw invalid("Nothing to update: give summary, description or due");
      const data = await feishuData(context, taskPath(input.taskId), {
        method: "PATCH",
        query: { user_id_type: "open_id" },
        body: { task, update_fields: fields },
      });
      return taskOf((data.task ?? {}) as FeishuTask);
    },
  }),
  complete_task: defineAction({
    description: "Mark a task complete, or reopen it with completed false.",
    effect: "write",
    scopes: ["task:task:write"],
    input: z.object({ taskId, completed: z.boolean().optional().describe("Default true") }),
    async run(context, input) {
      const data = await feishuData(context, taskPath(input.taskId), {
        method: "PATCH",
        query: { user_id_type: "open_id" },
        body: { task: { completed_at: input.completed === false ? "0" : String(Date.now()) }, update_fields: ["completed_at"] },
      });
      return taskOf((data.task ?? {}) as FeishuTask);
    },
  }),
};
