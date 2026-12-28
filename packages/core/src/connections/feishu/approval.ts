import * as z from "zod";
import { defineAction, fetchJson, requireUpload, ServiceResponseError, uploadBlob, type ConnectorContext } from "../connector.js";
import { feishuData, feishuFailure, pageOf, type FeishuEnvelope } from "./api.js";
import { batchOf, invalid, pageInput } from "./refs.js";

const root = "/approval/v4";
const id = z.string().trim().min(1);
const approvalCode = id.refine((code) => code !== "." && code !== "..").describe("Definition code from search_approvals");
const instanceCode = id.describe("Instance code from the approval list");
const taskId = id.describe("Pending task id from get_approval_instance");
const userIdType = z.enum(["open_id", "union_id", "user_id"]).default("open_id");
const locale = id.optional().describe("Response locale, e.g. zh-CN");
const comment = z.string().max(500).optional();
const form = z.array(z.looseObject({ id, type: id })).max(500).describe("Controls from get_approval with their typed values, not a JSON string");
const assignments = z.array(z.object({ key: id, value: z.array(id).min(1) })).optional().describe("Node id to user open_ids");
const confirmed = z.literal(true).describe("Only the connection owner can confirm this operation, not an agent or a channel");
const topics = { pending: "1", completed: "2", cc_unread: "17", cc_read: "18" };
const timestamp = z.string().regex(/^\d{1,10}$/).describe("Unix time in seconds").optional();
const filters = z.object({
  definitionCode: approvalCode.optional(), keyword: id.optional(), startTimestamp: timestamp, endTimestamp: timestamp,
  locale, userIdType, ...pageInput(100),
});

type Data = Record<string, unknown>;
function details(data: Data) {
  const { instance_code, definition_code, approval_code, task_id, operation_records, ...rest } = data;
  if (typeof rest.form === "string") {
    try { rest.form = JSON.parse(rest.form); } catch { /* Preserve provider-specific non-JSON forms. */ }
  }
  return {
    ...rest, instanceCode: instance_code, approvalCode: approval_code ?? definition_code, taskId: task_id, timeline: operation_records,
  };
}

function page(data: Data, key: string) {
  const result = pageOf({ ...data, items: data[key] });
  return { ...result, items: (result.items as Data[]).map(details), total: data.count ?? null };
}

function listQuery(input: z.output<typeof filters>) {
  if (Number(input.startTimestamp) > Number(input.endTimestamp)) throw invalid("startTimestamp must not exceed endTimestamp");
  return {
    page_size: input.pageSize, page_token: input.pageToken, locale: input.locale, definition_code: input.definitionCode,
    keyword: input.keyword, start_timestamp: input.startTimestamp, end_timestamp: input.endTimestamp, user_id_type: input.userIdType,
  };
}

const instance = (context: ConnectorContext, code: string, type = "open_id", language?: string) =>
  feishuData(context, `${root}/instances/detail`, { query: { instance_code: code, user_id_type: type, locale: language } });

async function checkPending(context: ConnectorContext, code: string, ids: string[] = []) {
  const data = await instance(context, code);
  const tasks = (data.tasks ?? []) as Data[];
  if (data.status !== "PENDING" || ids.some((id) => !tasks.some((task) => task.id === id && task.status === "PENDING"))) {
    throw invalid("The instance or task is no longer pending. Refresh its details before proceeding.");
  }
}

async function post(context: ConnectorContext, path: string, body: Data, type?: string) {
  const result = await feishuData(context, `${root}/${path}`, { method: "POST", query: { user_id_type: type }, body });
  return { success: true, result };
}

export const approvalDefinitions = {
  search_approvals: defineAction({
    description: "Search approval templates you can initiate.",
    effect: "read", scopes: ["approval:approval:read"],
    input: z.object({ keyword: id.optional(), locale, ...pageInput(100) }),
    async run(context, input) {
      return page(await feishuData(context, `${root}/approvals/search_launchable`, {
        method: "POST", body: { keyword: input.keyword, locale: input.locale, page_size: input.pageSize, page_token: input.pageToken },
      }), "approvals");
    },
  }),
  get_approval: defineAction({
    description: "Read a template's form controls and workflow nodes before submitting.",
    effect: "read", scopes: ["approval:approval:read"], input: z.object({ approvalCode, locale }),
    async run(context, input) {
      const data = await feishuData(context, `${root}/approvals/${encodeURIComponent(input.approvalCode)}/detail`, { query: { locale: input.locale } });
      return details({ approval_code: input.approvalCode, ...data });
    },
  }),
};

const instanceWrite = ["approval:instance:read", "approval:instance:write"];
export const approvalInstances = {
  list_initiated_approval_instances: defineAction({
    description: "List approval requests you submitted.",
    effect: "read", scopes: ["approval:instance:read"], input: filters,
    async run(context, input) {
      return page(await feishuData(context, `${root}/instances/initiated`, { query: listQuery(input) }), "instances");
    },
  }),
  get_approval_instance: defineAction({
    description: "Read a request's form, tasks, comments, current nodes and history.",
    effect: "read", scopes: ["approval:instance:read"], input: z.object({ instanceCode, locale, userIdType }),
    async run(context, input) {
      return details({ instance_code: input.instanceCode, ...await instance(context, input.instanceCode, input.userIdType, input.locale) });
    },
  }),
  create_approval_instance: defineAction({
    description: "Submit a request. Reuse the same idempotency key on retry; never repeat a submission with a new key.",
    effect: "write", scopes: ["approval:instance:write"],
    input: z.object({ approvalCode, form, nodeApprovers: assignments, nodeCcUsers: assignments, idempotencyKey: id.max(50) }),
    async run(context, input) {
      const { result } = await post(context, "instances/initiate", {
        approval_code: input.approvalCode, form: JSON.stringify(input.form), node_approver_list: input.nodeApprovers,
        node_cc_list: input.nodeCcUsers, uuid: input.idempotencyKey,
      });
      if (!result.instance_code) throw new ServiceResponseError(502, "Missing instance code. Check submitted requests before retrying.", null);
      const { instance_link, ...data } = result;
      return { ...details(data), instanceLink: instance_link ?? null };
    },
  }),
  cancel_approval_instance: defineAction({
    description: "Recall your pending request (owner confirmation required).",
    effect: "write", ownerOnly: true, scopes: instanceWrite, input: z.object({ instanceCode, confirmed }),
    async run(context, input) {
      await checkPending(context, input.instanceCode);
      return post(context, "instances/recall", { instance_code: input.instanceCode });
    },
  }),
  add_approval_cc: defineAction({
    description: "Share a pending request with CC recipients (owner confirmation required).",
    effect: "write", ownerOnly: true, scopes: instanceWrite,
    input: z.object({ instanceCode, userIds: batchOf(id, 20, "recipients"), comment, userIdType, confirmed }),
    async run(context, input) {
      await checkPending(context, input.instanceCode);
      return post(context, "instances/add_cc", { instance_code: input.instanceCode, cc_user_ids: input.userIds, comment: input.comment }, input.userIdType);
    },
  }),
  remind_approval_tasks: defineAction({
    description: "Remind the assignees of pending tasks in one request.",
    effect: "write", scopes: instanceWrite, input: z.object({ instanceCode, taskIds: batchOf(taskId, 10, "tasks"), comment }),
    async run(context, input) {
      await checkPending(context, input.instanceCode, input.taskIds);
      return post(context, "instances/remind", { instance_code: input.instanceCode, task_ids: input.taskIds, comment: input.comment });
    },
  }),
};

const task = z.object({ instanceCode, taskId, comment, confirmed });
function decision<T extends z.ZodType<z.output<typeof task> & { userIdType?: string }>>(
  path: string, description: string, input: T, body: (value: z.output<T>) => Data,
) {
  return defineAction({
    description: `${description} Owner confirmation required.`, effect: "write", ownerOnly: true,
    scopes: ["approval:task:write", "approval:instance:read"], input,
    async run(context, value) {
      const { instanceCode, taskId, comment, userIdType } = value;
      const extra = body(value);
      await checkPending(context, instanceCode, [taskId]);
      return post(context, `tasks/${path}`, { instance_code: instanceCode, task_id: taskId, comment, ...extra }, userIdType);
    },
  });
}

export const approvalTasks = {
  list_approval_tasks: defineAction({
    description: "List your pending (default), completed or CC approval tasks.",
    effect: "read", scopes: ["approval:task:read"],
    input: filters.extend({ topic: z.enum(["pending", "completed", "cc_unread", "cc_read"]).default("pending") }),
    async run(context, input) {
      return page(await feishuData(context, `${root}/tasks`, { query: { ...listQuery(input), topic: topics[input.topic] } }), "tasks");
    },
  }),
  approve_approval_task: decision("pass", "Approve a task, filling any required controls.", task.extend({ form: form.optional() }),
    ({ form }) => ({ form: JSON.stringify(form) })),
  reject_approval_task: decision("refuse", "Reject a pending task.", task, () => ({})),
  transfer_approval_task: decision("forward", "Transfer a task to another user.", task.extend({ transferUserId: id, userIdType }),
    ({ transferUserId }) => ({ transfer_user_id: transferUserId })),
  rollback_approval_task: decision("rollback", "Return a task to earlier nodes or START.", task.extend({ nodeIds: batchOf(id, 10, "nodes") }),
    ({ nodeIds }) => ({ node_ids: nodeIds })),
  add_sign_approval_task: decision("add_sign", "Add approvers before, after or alongside this task.", task.extend({
    userIds: batchOf(id, 10, "approvers"), userIdType, addSignType: z.enum(["before", "after", "parallel"]),
    approvalMethod: z.enum(["any", "all", "sequential"]).optional().describe("Only for before or after"),
  }), ({ addSignType, approvalMethod, userIds }) => {
    if (addSignType === "parallel" && approvalMethod) throw invalid("Omit approvalMethod for parallel sign-off");
    return {
      add_sign_user_ids: userIds, add_sign_type: { before: 1, after: 2, parallel: 3 }[addSignType],
      approval_method: approvalMethod && { any: 1, all: 2, sequential: 3 }[approvalMethod],
    };
  }),
};

function subscription(operation: "subscribe" | "unsubscribe") {
  return defineAction({
    description: `${operation === "subscribe" ? "Enable" : "Disable"} app-wide webhook delivery for a template. Owner only.`,
    effect: "write", ownerOnly: true, scopes: ["approval:definition"], input: z.object({ approvalCode, confirmed }),
    run: (context, input) => post(context, `approvals/${encodeURIComponent(input.approvalCode)}/${operation}`, {}),
  });
}

export const approvalSubscriptions = {
  subscribe_approval_events: subscription("subscribe"),
  unsubscribe_approval_events: subscription("unsubscribe"),
};

export const approvalFiles = {
  upload_approval_file: defineAction({
    description: "Upload one approval attachment or image. Use its code in the form control's value array for the same app.",
    effect: "write", file: "upload", ownerOnly: true, scopes: ["approval:approval:readonly"],
    input: z.object({ type: z.enum(["attachment", "image"]).default("attachment"), confirmed }),
    async run(context, input, upload) {
      const file = requireUpload(upload);
      const max = input.type === "image" ? 10 : 50;
      if (file.bytes.length > max * 1024 * 1024) throw invalid(`Approval ${input.type} exceeds ${max} MB`);
      const form = new FormData();
      form.set("name", file.name);
      form.set("type", input.type);
      form.set("content", uploadBlob(file), file.name);
      const host = context.settings.brand === "lark" ? "www.larksuite.com" : "www.feishu.cn";
      const { response, body } = await fetchJson(context, `https://${host}/approval/openapi/v2/file/upload`, {
        method: "POST", token: context.accessToken, body: form,
      });
      const envelope = body as FeishuEnvelope | null;
      if (!response.ok || envelope?.code !== 0) throw feishuFailure(response, body);
      if (!envelope.data?.code) throw new ServiceResponseError(502, "Missing approval file code", null);
      return { code: envelope.data.code };
    },
  }),
};

export const approvalResubmission = {
  resubmit_approval_task: defineAction({
    description: "Resubmit a returned task as its originator using app authority. Owner only.",
    effect: "write", ownerOnly: true, scopes: ["approval:task"], input: task.extend({ approvalCode, form, userId: id, userIdType }),
    run: (context, input) => post(context, "tasks/resubmit", {
      approval_code: input.approvalCode, instance_code: input.instanceCode, task_id: input.taskId,
      user_id: input.userId, form: JSON.stringify(input.form), comment: input.comment && JSON.stringify({ text: input.comment }),
    }, input.userIdType),
  }),
};
