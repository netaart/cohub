import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Command } from "commander";
import { registerGenerations } from "../../src/commands/generations.js";

const SPACE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const baselineBody = readFileSync(new URL("../fixtures/generate-baseline.body.txt", import.meta.url), "utf8");

type CapturedRequest = { url: string; body: string };
type CapturedRun = { requests: CapturedRequest[]; stderr: string[]; exitCode?: number };
type GenerationBody = {
  content: Array<{ type: string; text?: string; meta?: { role?: string }; source?: { type: string; url?: string } }>;
  parameters?: Record<string, unknown>;
};

const environment = ["ENV", "COHUB_BASE_URL", "COHUB_EXECUTION_TOKEN", "COHUB_SPACE_ID", "COHUB_SESSION_ID", "COHUB_TURN_ID"] as const;
let savedEnvironment: Partial<Record<(typeof environment)[number], string>> = {};

beforeEach(() => {
  savedEnvironment = Object.fromEntries(environment.map((key) => [key, process.env[key]]));
  process.env.COHUB_BASE_URL = "https://api.test";
  process.env.COHUB_EXECUTION_TOKEN = "test-token";
  for (const key of ["ENV", "COHUB_SPACE_ID", "COHUB_SESSION_ID", "COHUB_TURN_ID"] as const) delete process.env[key];
});

afterEach(() => {
  for (const key of environment) {
    const value = savedEnvironment[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

class ExitSignal extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

async function runGenerate(argv: string[]): Promise<CapturedRun> {
  const run: CapturedRun = { requests: [], stderr: [] };
  const originalFetch = globalThis.fetch;
  const originalExit = process.exit;
  const originalLog = console.log;
  const originalWrite = process.stderr.write;
  globalThis.fetch = async (input, init) => {
    run.requests.push({ url: String(input), body: String(init?.body ?? "") });
    return Response.json({ taskRunId: "task-1" });
  };
  process.exit = ((code?: number) => {
    run.exitCode = code ?? 0;
    throw new ExitSignal(run.exitCode);
  }) as typeof process.exit;
  console.log = () => {};
  process.stderr.write = ((chunk: string | Uint8Array) => {
    run.stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    const program = new Command("cohub").option("-s, --space <id>");
    registerGenerations(program);
    await program.parseAsync(["node", "cohub", "-s", SPACE_ID, "generate", ...argv]);
  } catch (error) {
    if (!(error instanceof ExitSignal)) throw error;
  } finally {
    globalThis.fetch = originalFetch;
    process.exit = originalExit;
    console.log = originalLog;
    process.stderr.write = originalWrite;
  }
  return run;
}

function generationBody(run: CapturedRun): GenerationBody {
  assert.equal(run.requests.length, 1);
  assert.equal(run.requests[0]?.url, "https://api.test/api/generations");
  return JSON.parse(run.requests[0]?.body ?? "") as GenerationBody;
}

test("generate keeps the request body unchanged without --text", async () => {
  const run = await runGenerate([
    "A calm lake at sunrise",
    "--model",
    "test-model",
    "--image",
    "https://cdn.example.test/input.png",
    "--param",
    "seed=42",
    "--param",
    "duration=5",
    "--meta",
    '{"source":"baseline"}',
    "--async",
  ]);

  assert.equal(run.requests[0]?.body, baselineBody);
});

test("generate turns the prompt and --text values into ordered text blocks before media", async () => {
  const cases: Array<[string, string[], GenerationBody["content"]]> = [
    ["several --text blocks in order", ["--text", "prompt=upbeat synthwave", "--text", "lyrics=[Verse] Neon lights", "--text", "abc=X:1"], [
      { type: "text", text: "upbeat synthwave", meta: { role: "prompt" } },
      { type: "text", text: "[Verse] Neon lights", meta: { role: "lyrics" } },
      { type: "text", text: "X:1", meta: { role: "abc" } },
    ]],
    ["equals signs and newlines stay in the value", ["--text", "lyrics=[Verse]\nLine one = still text\nLine two"], [
      { type: "text", text: "[Verse]\nLine one = still text\nLine two", meta: { role: "lyrics" } },
    ]],
    ["roles are trimmed", ["--text", "  lyrics  =[Verse] Neon lights"], [
      { type: "text", text: "[Verse] Neon lights", meta: { role: "lyrics" } },
    ]],
    ["the positional prompt comes first without a role, media last", ["A calm lake", "--text", "prompt=cinematic", "--image", "https://cdn.example.test/input.png", "--audio", "https://cdn.example.test/input.mp3"], [
      { type: "text", text: "A calm lake" },
      { type: "text", text: "cinematic", meta: { role: "prompt" } },
      { type: "image", source: { type: "url", url: "https://cdn.example.test/input.png" } },
      { type: "audio", source: { type: "url", url: "https://cdn.example.test/input.mp3" } },
    ]],
  ];
  for (const [label, argv, content] of cases) {
    const body = generationBody(await runGenerate([...argv, "--model", "song2", "--param", "seed=7", "--async"]));
    assert.deepEqual(body.content, content, label);
    assert.deepEqual(body.parameters, { seed: 7 }, label);
  }
});

test("generate rejects a missing prompt or invalid --text values before sending", async () => {
  const cases = [
    ["missing equals sign", "lyrics"],
    ["empty role", "=abc"],
    ["whitespace-only role", " =abc"],
    ["empty text", "lyrics="],
  ];
  for (const [label, value] of cases) {
    const run = await runGenerate(["A calm lake", "--model", "song2", "--text", value, "--async"]);

    assert.equal(run.requests.length, 0, `${label}: sent a request`);
    const stderr = run.stderr.join("");
    assert.match(stderr, /Invalid --text/, `${label}: missing error`);
    assert.match(stderr, /--text <role>=<text>/, `${label}: error does not say what to pass`);
  }
  const run = await runGenerate(["--model", "song2", "--async"]);
  assert.equal(run.requests.length, 0);
  assert.match(run.stderr.join(""), /Missing prompt/);
});

test("generate requires a named operation and an additional parameter when content is empty", async () => {
  for (const args of [
    ["--param", "draft_id=task_exampleDraftId"],
    ["--param", "operation=draft-to-video"],
    ["--parameters", '{"operation":" ","draft_id":"task_exampleDraftId"}'],
    ["--parameters", '{"operation":123,"draft_id":"task_exampleDraftId"}'],
  ]) {
    const run = await runGenerate(["--model", "kling-4.5-preview", "--async", ...args]);
    assert.equal(run.requests.length, 0, args.join(" "));
    assert.match(run.stderr.join(""), /Missing prompt/);
  }
});

test("generate sends draft parameters and empty content over HTTP", async (t) => {
  const requests: CapturedRequest[] = [];
  const receiver = createServer(async (request, response) => {
    let body = "";
    request.setEncoding("utf8");
    for await (const chunk of request) body += chunk;
    requests.push({ url: request.url ?? "", body });
    response.writeHead(405).end("Method Not Allowed");
  });
  t.after(() => new Promise<void>((resolve, reject) => receiver.close((error) => error ? reject(error) : resolve())));
  await once(receiver.listen(0, "127.0.0.1"), "listening");
  const address = receiver.address();
  assert.ok(address && typeof address !== "string");

  const run = promisify(execFile);
  const cliRoot = fileURLToPath(new URL("../../", import.meta.url));
  const parameters = { operation: "draft-to-video", draft_id: "task_exampleDraftId" };
  for (const args of [
    ["--param", `operation=${parameters.operation}`, "--param", `draft_id=${parameters.draft_id}`],
    ["--parameters", JSON.stringify(parameters)],
  ]) {
    await assert.rejects(run(process.execPath, [
      "--import", "tsx", "src/index.ts", "-s", SPACE_ID,
      "generate", "--model", "kling-4.5-preview", "--async", ...args,
    ], {
      cwd: cliRoot,
      env: {
        COHUB_BASE_URL: `http://127.0.0.1:${address.port}`,
        COHUB_EXECUTION_TOKEN: process.env.COHUB_EXECUTION_TOKEN,
        SystemRoot: process.env.SystemRoot,
      },
      timeout: 10_000,
    }), { code: 1, stderr: /Method Not Allowed/ });
  }
  assert.equal(requests.length, 2);
  for (const { url, body } of requests) {
    assert.equal(url, "/api/generations");
    assert.deepEqual(JSON.parse(body), { spaceId: SPACE_ID, model: "kling-4.5-preview", content: [], parameters });
  }
});
