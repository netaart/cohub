#!/usr/bin/env node
// Claude Code / CodeBuddy-compatible stream-json fixture: Turns one after another on its input. CODEBUDDY_CONFIG_DIR selects
// CodeBuddy's layout; STREAM_JSON_FIXTURE_SPAWNS names a file each Turn process appends its pid to.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
if (args[0] === "--help") {
  const variant = process.env.STREAM_JSON_FIXTURE_HELP;
  const flags = ["--input-format", "--output-format", "--include-partial-messages", "--session-id", "--resume", "--strict-mcp-config", "--effort", ...(variant === "legacy" ? [] : ["--tools <tools...>"])];
  process.stdout.write(`  --permission-mode <mode>  Permission mode (choices: "acceptEdits",\n                            "bypassPermissions", "default", "plan")\n`);
  const models = variant === "no-models" ? "" : "fixture-a, fixture-b";
  process.stdout.write(`${flags.map((flag) => `  ${flag}  option\n`).join("")}  --model <model>  Model for the session. Currently supported: (${models})\n`);
  process.exit(0);
}
if (!args.includes("--session-id") && !args.includes("--resume")) {
  // Model discovery: answer `initialize` like Claude Code, gateway models included.
  if (process.env.STREAM_JSON_FIXTURE_HELP === "no-initialize") process.exit(1);
  if (process.env.STREAM_JSON_FIXTURE_HELP === "no-prompt-tool" && args.includes("--permission-prompt-tool")) {
    process.stderr.write("error: unknown option '--permission-prompt-tool'\n");
    process.exit(1);
  }
  for await (const line of createInterface({ input: process.stdin })) {
    const { request_id } = JSON.parse(line);
    const models = [
      { value: "default", displayName: "Default (recommended)", supportsEffort: true, supportedEffortLevels: ["low", "high", "max", "ultra"] },
      { value: "opus", displayName: "Opus", supportsEffort: true, supportedEffortLevels: ["low", "high", "max"] },
      { value: "gw-model", displayName: "gateway-model", description: "From gateway", supportsEffort: false },
    ];
    process.stdout.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response: { models } } })}\n`);
  }
  process.exit(0);
}
if (process.env.STREAM_JSON_FIXTURE_SPAWNS) appendFileSync(process.env.STREAM_JSON_FIXTURE_SPAWNS, `${process.pid}\n`);
const codebuddy = process.env.CODEBUDDY_CONFIG_DIR;
const flag = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const id = flag("--session-id") ?? flag("--resume");
const directory = codebuddy
  ? join(codebuddy, "projects", process.cwd().replace(/[/\\:]/g, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-"))
  : join(process.env.CLAUDE_CONFIG_DIR, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const file = join(directory, `${id}.jsonl`);
const write = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
// Like Claude Code, an empty transcript is no conversation to resume.
if (flag("--resume") && (!existsSync(file) || !readFileSync(file, "utf8").trim())) {
  write({ type: "result", subtype: "error_during_execution", is_error: true, errors: [`No conversation found with session ID: ${id}`] });
  process.exit(1);
}
const history = existsSync(file) ? readFileSync(file, "utf8") : "";
mkdirSync(directory, { recursive: true });
let last = history.trim() ? JSON.parse(history.trim().split("\n").at(-1)).uuid ?? null : null;
const record = (value) => { appendFileSync(file, `${JSON.stringify({ sessionId: id, parentUuid: last, timestamp: new Date().toISOString(), ...value })}\n`); last = value.uuid ?? last; };
let waiting = false;
let asked = null;
let replying = Promise.resolve();
let spent = 0;
let background = null;
let model = flag("--model"), effort = flag("--effort");
for await (const line of createInterface({ input: process.stdin })) {
  const prompt = JSON.parse(line);
  // `approve:<tool>` asks for permission like Claude Code and replies with the answer it got.
  if (prompt.type === "control_response" && prompt.response?.request_id === asked?.id) {
    const { behavior, updatedPermissions, updatedInput, message } = prompt.response.response;
    const answered = updatedInput?.answers ? ` answers:${JSON.stringify(updatedInput.answers)}` : "";
    const answer = `${behavior} ${flag("--permission-prompt-tool")} ${flag("--permission-mode")}${updatedPermissions ? " remembered" : ""}${flag("--allowedTools") ? ` allowed:${flag("--allowedTools")}` : ""}${answered}${asked.tool === "AskUserQuestion" && message ? `: ${message}` : ""}`;
    write({ type: "assistant", message: { id: "m3", content: [{ type: "text", text: answer }] } });
    write({ type: "result", subtype: "success", is_error: false, result: answer, session_id: id });
    if (asked.uuid) write({ type: "command_lifecycle", command_uuid: asked.uuid, state: "completed", session_id: id });
    continue;
  }
  if (prompt.type === "control_request" && prompt.request?.subtype === "interrupt" && waiting) {
    write({ type: "result", subtype: "error_during_execution", is_error: true, result: "Request interrupted by user", session_id: id });
    if (waiting.uuid) write({ type: "command_lifecycle", command_uuid: waiting.uuid, state: "cancelled", session_id: id });
    waiting = false;
    continue;
  }
  if (prompt.type === "control_request" && !codebuddy && ["set_model", "apply_flag_settings"].includes(prompt.request?.subtype)) {
    if (prompt.request.subtype === "set_model") model = prompt.request.model === "default" ? null : prompt.request.model;
    else effort = prompt.request.settings?.effortLevel ?? effort;
    write({ type: "control_response", response: { subtype: "success", request_id: prompt.request_id, response: {} } });
    continue;
  }
  if (prompt.type === "control_request" && prompt.request?.subtype === "stop_task") {
    if (background?.task === prompt.request.task_id) background.stop();
    write({ type: "control_response", response: { subtype: "success", request_id: prompt.request_id, response: {} } });
    continue;
  }
  const said = JSON.stringify(prompt);
  const lifecycle = (state) => { if (!codebuddy && prompt.uuid) write({ type: "command_lifecycle", command_uuid: prompt.uuid, state, session_id: id }); };
  lifecycle("queued");
  await replying;
  lifecycle("started");
  if (said.includes("background")) {
    const k = prompt.uuid, call = `toolu_${k}`, task = `b-${k}`, failing = said.includes("fails");
    const status = failing ? "failed" : "completed", summary = `Background command "sleep 1" ${failing ? "failed with exit code 3" : "completed (exit code 0)"}`;
    const notice = `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${call}</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`;
    const output = join(directory, "tasks", `${task}.output`);
    mkdirSync(join(directory, "tasks"), { recursive: true });
    writeFileSync(output, `out ${k}\n`);
    const launch = { type: "tool_use", id: call, name: "Bash", input: { command: "sleep 1", run_in_background: true } };
    const launched = `Command running in background with ID: ${task}`;
    record({ type: "user", uuid: k, promptId: `p-${k}`, promptSource: "sdk", message: prompt.message });
    write({ type: "system", subtype: "init", session_id: id, model: "fixture-model", cwd: process.cwd() });
    write({ type: "assistant", message: { id: `mb1-${k}`, content: [launch] } });
    record({ type: "assistant", uuid: `ab1-${k}`, message: { id: `mb1-${k}`, role: "assistant", content: [launch], stop_reason: "tool_use" } });
    write({ type: "system", subtype: "task_started", task_id: task, tool_use_id: call, description: "sleep 1", task_type: "local_bash", is_backgrounded: true, session_id: id });
    write({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: call, content: launched }] } });
    record({ type: "user", uuid: `rb1-${k}`, promptId: `p-${k}`, toolUseResult: { backgroundTaskId: task }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: launched }] } });
    write({ type: "assistant", message: { id: `mb2-${k}`, content: [{ type: "text", text: "started" }] } });
    record({ type: "assistant", uuid: `ab2-${k}`, message: { id: `mb2-${k}`, role: "assistant", content: [{ type: "text", text: "started" }], stop_reason: "end_turn" } });
    spent += 0.5;
    write({ type: "result", subtype: "success", is_error: false, result: "started", session_id: id, total_cost_usd: spent });
    lifecycle("completed");
    const end = (state, reported) => {
      background = null;
      write({ type: "system", subtype: "task_updated", task_id: task, patch: { status: state }, session_id: id });
      write({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: call, status: reported, output_file: output, summary, session_id: id });
      write({ type: "system", subtype: "background_tasks_changed", tasks: [], session_id: id });
    };
    const report = () => {
      end(status, status);
      record({ type: "user", uuid: `nb-${k}`, promptId: `pn-${k}`, promptSource: "system", origin: { kind: "task-notification" }, message: { role: "user", content: notice } });
      write({ type: "system", subtype: "init", session_id: id, model: "fixture-model" });
      replying = new Promise((resolve) => setTimeout(() => {
        write({ type: "stream_event", event: { type: "message_start", message: { id: `mb3-${k}` } } });
        write({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fini" } } });
        write({ type: "assistant", message: { id: `mb3-${k}`, content: [{ type: "text", text: "finished" }] } });
        record({ type: "assistant", uuid: `ab3-${k}`, message: { id: `mb3-${k}`, role: "assistant", content: [{ type: "text", text: "finished" }], stop_reason: "end_turn" } });
        spent += 0.25;
        write({ type: "result", subtype: "success", is_error: false, result: "finished", session_id: id, total_cost_usd: spent, origin: { kind: "task-notification" } });
        resolve();
      }, said.includes("slowly") ? 400 : 0));
    };
    const timer = said.includes("lingers") ? null : setTimeout(report, Number(process.env.STREAM_JSON_FIXTURE_REPORT_MS ?? 300));
    background = { task, stop: () => { clearTimeout(timer); end("killed", "stopped"); } };
    continue;
  }
  const promptUuid = prompt.uuid ?? "u1";
  record({ type: "user", uuid: promptUuid, promptId: `p-${promptUuid}`, promptSource: "sdk", message: prompt.message });
  write({ type: "system", subtype: "init", session_id: id, model: "fixture-model" });
  const tool = /approve:(\w+)/.exec(said)?.[1];
  if (tool) {
    asked = { id: `request-${tool}`, uuid: codebuddy ? null : prompt.uuid, tool };
    const input = tool === "Bash" ? { command: "make clean", description: "Clean the build" }
      : tool === "AskUserQuestion" ? { questions: [
        { question: "Which format?", header: "Format", options: [{ label: "Summary", description: "Brief" }, { label: "Detailed", description: "Full" }], multiSelect: false },
        { question: "Which sections?", header: "Sections", options: [{ label: "Intro", description: "" }, { label: "Outro", description: "" }], multiSelect: true },
      ] }
      : { url: "https://example.com" };
    write({ type: "control_request", request_id: asked.id, request: { subtype: "can_use_tool", tool_name: tool, tool_use_id: `toolu-${tool}`, requires_user_interaction: tool === "AskUserQuestion", input, decision_reason: "This command requires approval",
      permission_suggestions: [{ type: "addRules", rules: [{ toolName: tool, ruleContent: "make *" }], behavior: "allow", destination: "localSettings" }] } });
    continue;
  }
  if (said.includes("crash") || said.includes("wait")) {
    write({ type: "stream_event", event: { type: "message_start", message: { id: "m0" } } });
    write({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "partial " } } });
    write({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "reply" } } });
    if (said.includes("crash")) process.exit(1);
    waiting = { uuid: codebuddy ? null : prompt.uuid };
    continue;
  }
  const tools = flag("--tools") ? ` tools:${flag("--tools")}${args.includes("--strict-mcp-config") ? " no-mcp" : ""}` : "";
  const options = `${model ? ` model:${model}` : ""}${effort ? ` effort:${effort}` : ""}`;
  const answer = `${history.includes("historical fact") && history.includes("aGlzdG9yaWNhbCBpbWFnZQ") ? "history retained" : "no history"} ${flag("--permission-mode")}${tools}${options}`;
  write({ type: "stream_event", event: { type: "message_start", message: { id: "m1" } } });
  write({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Run" } } });
  write({ type: "assistant", message: { id: "m1", content: [{ type: "text", text: "Running" }] } });
  write({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } });
  write({ type: "assistant", parent_tool_use_id: "t1", message: { id: "sub", content: [{ type: "text", text: "sub-agent" }] } });
  write({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });
  write({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: answer }] } });
  record({ type: "assistant", uuid: `a-${promptUuid}`, message: { id: `m2-${promptUuid}`, role: "assistant", content: [{ type: "text", text: answer }], stop_reason: "end_turn" } });
  write({ type: "result", subtype: "success", is_error: false, result: answer, session_id: id, usage: { input_tokens: 3, output_tokens: 2 } });
  lifecycle("completed");
}
