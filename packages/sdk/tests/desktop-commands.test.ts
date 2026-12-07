import assert from "node:assert/strict";
import { test } from "node:test";
import { DESKTOP_COMMAND_MAX_TIMEOUT_MS } from "@cohub/protocol/desktop-command";
import { DesktopCommandsApi } from "../src/apis/desktop-commands.js";
import type { HttpTransport } from "../src/transport.js";

const terminalRecord = {
  version: 1 as const,
  commandId: "cmd-1",
  status: "applied" as const,
  command: {
    type: "preview.show" as const,
    preview: {
      kind: "work" as const,
      appId: "123e4567-e89b-42d3-a456-426614174000",
    },
  },
  actorUserId: "user-1",
  targetClientId: "client-1",
  source: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  settledAt: "2026-01-01T00:00:01.000Z",
};

const createApi = () => {
  let requests = 0;
  const transport = {
    async request() {
      requests += 1;
      return { command: terminalRecord };
    },
  } as unknown as HttpTransport;
  return { api: new DesktopCommandsApi(transport), requests: () => requests };
};

test("DesktopCommandsApi.wait accepts the maximum duration and rejects invalid timeouts before requesting", async () => {
  const { api, requests } = createApi();
  const result = await api.wait("cmd-1", { timeoutMs: DESKTOP_COMMAND_MAX_TIMEOUT_MS });
  assert.equal(result.status, "applied");
  assert.equal(requests(), 1);

  for (const timeoutMs of [0, -1, DESKTOP_COMMAND_MAX_TIMEOUT_MS + 1, Number.POSITIVE_INFINITY]) {
    await assert.rejects(() => api.wait("cmd-1", { timeoutMs }), RangeError, String(timeoutMs));
  }
  assert.equal(requests(), 1);
});
