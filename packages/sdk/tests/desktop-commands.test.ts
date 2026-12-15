import assert from "node:assert/strict";
import { test } from "node:test";
import { DESKTOP_COMMAND_MAX_TIMEOUT_MS, type DesktopCommandRecord } from "@cohub/protocol/desktop-command";
import { DesktopCommandsApi } from "../src/apis/desktop-commands.js";
import type { HttpTransport } from "../src/transport.js";

const command = { type: "desktop.open" as const, target: { kind: "app" as const, appId: "123e4567-e89b-42d3-a456-426614174000" } };
const record = (status: DesktopCommandRecord["status"]): DesktopCommandRecord => ({
  version: 1,
  commandId: "cmd-1",
  status,
  command,
  actorUserId: "user-1",
  targetClientId: "client-1",
  source: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  settledAt: status === "pending" ? null : "2026-01-01T00:00:01.000Z",
});

const createApi = (statuses: DesktopCommandRecord["status"][]) => {
  const requests: Array<{ path: string; body?: unknown }> = [];
  const transport = {
    async request(path: string, init?: { body?: string }) {
      requests.push({ path, ...(init?.body ? { body: JSON.parse(init.body) } : {}) });
      return { command: record(statuses[Math.min(requests.length - 1, statuses.length - 1)] ?? "applied") };
    },
  } as unknown as HttpTransport;
  return { api: new DesktopCommandsApi(transport), requests };
};

test("timeouts outside the allowed range fail before any request", async () => {
  const { api, requests } = createApi(["applied"]);
  assert.equal((await api.get("cmd-1", { wait: true, timeoutMs: DESKTOP_COMMAND_MAX_TIMEOUT_MS })).status, "applied");
  for (const timeoutMs of [0, -1, DESKTOP_COMMAND_MAX_TIMEOUT_MS + 1, Number.POSITIVE_INFINITY]) {
    await assert.rejects(() => api.open(command, { timeoutMs }), RangeError, String(timeoutMs));
  }
  assert.equal(requests.length, 1);
});
