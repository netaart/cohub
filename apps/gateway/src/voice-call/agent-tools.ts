import type { VoiceCallAgentStatus } from "@cohub/protocol";
import type { SeeduplexTool } from "./seeduplex.js";

export const ASK_AGENT = "ask_agent";
export const CHECK_AGENT = "check_agent";
const STATUS_TASKS = 3;

export const AGENT_TOOLS: SeeduplexTool[] = [
  {
    type: "function",
    name: ASK_AGENT,
    description: "Ask the Cohub agent of this session to do real work the user wants done: create or change files, write or run code, run commands, search the web, write documents. Answer chat, knowledge questions and explanations yourself without calling it, and use check_agent for progress or results of earlier work. The agent works in the background and its reply is read out when it finishes.",
    parameters: { type: "object", properties: { task: { type: "string", description: "What the user wants done" } }, required: ["task"] },
  },
  {
    type: "function",
    name: CHECK_AGENT,
    description: "Check on work already handed to the agent: whether it is still running and what it replied. Use it when the user asks about progress or results.",
    parameters: { type: "object", properties: {} },
  },
];

export const AGENT_STARTED = "The agent started on it in this session. Its reply will be read out when it finishes.";

type AgentTask = { turnId: string; prompt: string; status: VoiceCallAgentStatus; reply: string };

export class AgentTasks {
  private readonly tasks: AgentTask[] = [];

  start(turnId: string, prompt: string) {
    this.tasks.push({ turnId, prompt, status: "running", reply: "" });
  }

  settle(turnId: string, status: VoiceCallAgentStatus, reply: string) {
    for (const task of this.tasks) {
      if (task.turnId !== turnId) continue;
      task.status = status;
      task.reply = reply;
    }
  }

  answer(name: string) {
    if (name !== CHECK_AGENT) return `Unknown tool: ${name}`;
    if (!this.tasks.length) return "Nothing has been handed to the agent during this call.";
    return this.tasks.slice(-STATUS_TASKS).map((task) => {
      const asked = `Asked: ${task.prompt}`;
      if (task.status === "running") return `${asked}\nStatus: still working`;
      if (task.status === "completed") return `${asked}\nStatus: done\nReply: ${task.reply || "(no text reply)"}`;
      return `${asked}\nStatus: ${task.status}`;
    }).join("\n\n");
  }
}
