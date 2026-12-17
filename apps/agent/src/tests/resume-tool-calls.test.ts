import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

test("a resumed batch runs its open calls, the first one included, then asks the model", async () => {
  const faux = createFauxCore({});
  faux.setResponses([fauxAssistantMessage("Saved cat.png")]);
  const ran: string[] = [];
  const bash = {
    name: "bash", label: "bash", description: "", parameters: { type: "object", properties: { command: { type: "string" } } } as never,
    async execute(_id: string, params: { command: string }) {
      ran.push(params.command);
      return { content: [{ type: "text" as const, text: `ran ${params.command}` }], details: {} };
    },
  };
  const generate = "cohub generate -m qwen-image-2.1 cat -o cat.png";
  const assistant = { ...fauxAssistantMessage([fauxToolCall("bash", { command: generate }, { id: "c1" }), fauxToolCall("bash", { command: "ls" }, { id: "c2" })], { stopReason: "toolUse" }) };
  const agent = new Agent({
    initialState: { systemPrompt: "", model: faux.getModel(), tools: [bash as never], messages: [{ role: "user", content: [{ type: "text", text: "draw" }], timestamp: 0 }, assistant] },
    streamFn: faux.streamSimple,
    toolExecution: "sequential",
  });
  await agent.resumeToolCalls("continue");
  assert.deepEqual(ran, [generate, "ls"]);
  const resumed = agent.state.messages.slice(agent.state.messages.indexOf(assistant as never) + 1);
  assert.deepEqual(resumed.map((message) => [message.role, (message as { toolCallId?: string }).toolCallId]), [["toolResult", "c1"], ["toolResult", "c2"], ["assistant", undefined]]);
});
