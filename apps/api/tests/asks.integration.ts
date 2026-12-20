import assert from "node:assert/strict";
import { mock, test } from "node:test";

process.env.LOG_LEVEL = "silent";

const SPACE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const ASK_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

type AgentCredential = "execution" | "app_session" | "preview_session";
let agentCredential: AgentCredential | null = null;
const dismissed: Array<[string, string, string]> = [];

mock.module("../src/lib/middleware.js", { exports: {
  useAuth: () => ({ uuid: USER_ID }),
  requireValidId: (id: string | null | undefined) => Boolean(id),
  authzDenied: (c: { json: (body: unknown, status: number) => Response }) => c.json({ message: "forbidden" }, 403),
  getExecutionPrincipal: () => agentCredential === "execution" ? { actorUserId: USER_ID } : null,
  getAppSessionPrincipal: () => agentCredential === "app_session" ? { userUuid: USER_ID } : null,
  getPreviewSessionPrincipal: () => agentCredential === "preview_session" ? { userUuid: USER_ID } : null,
} });
mock.module("../src/permissions.js", { exports: { hasPermission: async () => true } });
mock.module("../src/space-sessions.js", { exports: { getSpaceSessionById: async () => ({ id: SESSION_ID, spaceId: SPACE_ID }) } });
mock.module("../src/caller-turn.js", { exports: { readCallerTurn: async () => null } });
mock.module("../src/lib/request-source.js", { exports: { getRequestSource: () => undefined } });
mock.module("../src/asks.js", { exports: { askService: {
  dismiss: async (sessionId: string, askId: string, viewerId: string) => {
    dismissed.push([sessionId, askId, viewerId]);
    return { id: askId, status: "cancelled" };
  },
} } });

const { default: router } = await import("../src/routes/spaces/asks.route.js");
const { Hono } = await import("hono");
const app = new Hono().route("/", router);

const cancel = () => app.request(`/${SPACE_ID}/sessions/${SESSION_ID}/asks/${ASK_ID}/cancel`, { method: "POST" });

test("a person can cancel an ask", async () => {
  agentCredential = null;
  dismissed.length = 0;
  const response = await cancel();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ask: { id: ASK_ID, status: "cancelled" } });
  assert.deepEqual(dismissed, [[SESSION_ID, ASK_ID, USER_ID]]);
});

test("agent credentials cannot cancel an ask", async () => {
  for (const credential of ["execution", "app_session", "preview_session"] as const) {
    agentCredential = credential;
    dismissed.length = 0;
    const response = await cancel();
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { code: "ask_cancel_requires_person", message: "Asks are cancelled by a person, not an agent" });
    assert.equal(dismissed.length, 0);
  }
});
