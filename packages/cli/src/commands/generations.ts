import { openAsBlob } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { Command } from "commander";
import {
  ASK_WAIT_DEFAULT_MS,
  ASK_WAITING_EXIT_CODE,
  GenerationPolicyError,
  assertGenerationRequestAllowedByPolicy,
  formatAskOutcome,
  formatAskWaiting,
  isHttpErrorCode,
  type Ask,
  mimeTypeForPath,
  parseGenerationPolicyFromEnv,
  type CreateGenerationTaskResponse,
  type GenerationContentBlock,
  type GenerationTaskResult,
} from "@neta-art/cohub";
import { probeMediaInfo, type MediaInfo } from "@neta-art/cohub/media";
import { createClient } from "../client.js";
import { resolveSpace } from "../space.js";
import { uploadOnce } from "../upload-cache.js";
import { json as outJson, jsonRequested, ok, error, handleHttp, reportError, spinner } from "../output.js";

type GenerationSource =
  | { type: "url"; url: string }
  | { type: "base64"; mediaType: string; data: string };

type MediaInputType = "image" | "video" | "audio" | "3d";

const frameMediaRoles = new Set(["first_frame", "last_frame"]);
const referenceMediaRoles = new Set(["reference_image", "reference_video", "reference_audio"]);

const rolesByMediaType: Record<MediaInputType, ReadonlySet<string>> = {
  image: new Set([...frameMediaRoles, "reference_image"]),
  video: new Set(["reference_video"]),
  audio: new Set(["reference_audio"]),
  "3d": new Set(["motion"]),
};

const mediaRoles = new Set(Object.values(rolesByMediaType).flatMap((roles) => [...roles]));

const taskReferenceOperations = new Map([
  ["animation", "rigging"],
  ["text-to-3d-refine", "text-to-3d"],
]);

function parseValue(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

type TextInput = { role: string; text: string };

function parseTextInputs(values: string[]): TextInput[] {
  return values.map((value) => {
    const index = value.indexOf("=");
    if (index < 0) return error("Invalid --text", "Pass --text <role>=<text>.");
    const role = value.slice(0, index).trim();
    if (!role) return error("Invalid --text", "Pass a role: --text <role>=<text>.");
    const text = value.slice(index + 1);
    if (!text) return error("Invalid --text", 'Pass text after "=": --text <role>=<text>.');
    return { role, text };
  });
}

function parseParams(param?: string[], parameters?: string): Record<string, unknown> | undefined {
  const result = parameters ? JSON.parse(parameters) as Record<string, unknown> : {};
  for (const item of param ?? []) {
    const index = item.indexOf("=");
    if (index <= 0) throw new Error(`Invalid --param value: ${item}`);
    result[item.slice(0, index)] = parseValue(item.slice(index + 1));
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

async function pathExists(path: string): Promise<boolean> {
  return Boolean(await stat(path).catch(() => null));
}

type MediaInput = { type: MediaInputType; value: string; role?: string };

async function parseMediaInput(type: MediaInputType, rawValue: string): Promise<MediaInput> {
  const separator = rawValue.indexOf("=");
  if (separator <= 0) return { type, value: rawValue };

  const role = rawValue.slice(0, separator).trim();
  if (!mediaRoles.has(role)) return { type, value: rawValue };
  if (await pathExists(rawValue)) return { type, value: rawValue };
  if (!rolesByMediaType[type].has(role)) {
    return error("Invalid media role", `${role} cannot be used with --${type}`);
  }

  const value = rawValue.slice(separator + 1).trim();
  if (!value) return error("Invalid media input", `--${type} ${role}= requires a path or URL`);
  return { type, value, role };
}

function formatEstimate(amountUsd: number, listAmountUsd: number | null): string {
  const usd = (value: number) => `$${value.toFixed(value > 0 && value < 0.01 ? 4 : 2)}`;
  return listAmountUsd !== null && listAmountUsd > amountUsd ? `≈ ${usd(amountUsd)} (list ${usd(listAmountUsd)})` : `≈ ${usd(amountUsd)}`;
}

/** Uploads a local input and returns its durable URL; `null` keeps it inline. */
type InputUploader = ((path: string, mediaType: string) => Promise<string>) | null;

/**
 * Local inputs upload to an unlisted public URL so tasks store a reference, not
 * megabytes of base64. Inline data remains for `--inline`, types the upload
 * does not accept, and failed uploads.
 */
async function mediaContent(
  { type, value, role }: MediaInput,
  upload: InputUploader,
): Promise<GenerationContentBlock> {
  const block = (source: GenerationSource) =>
    ({ type, source, ...(role ? { meta: { role } } : {}) }) as GenerationContentBlock;
  if (/^https?:\/\//.test(value)) return block({ type: "url", url: value });

  const mediaType = mimeTypeForPath(value) ?? (type === "3d" ? "application/octet-stream" : undefined);
  if (mediaType && (type === "3d" || /^(image|video|audio)\//.test(mediaType)) && upload) {
    try {
      return block({ type: "url", url: await upload(value, mediaType) });
    } catch (uploadError) {
      const reason = uploadError instanceof Error ? uploadError.message : String(uploadError);
      process.stderr.write(`  Could not upload ${value} (${reason}); sending it inline.\n`);
    }
  }
  const data = await readFile(value);
  return block({
    type: "base64",
    mediaType: mediaType ?? "application/octet-stream",
    data: data.toString("base64"),
  });
}

function validateMediaRoleModes(inputs: MediaInput[]): void {
  const roles = inputs.flatMap(({ role }) => (role ? [role] : []));
  const hasFrameRole = roles.some((role) => frameMediaRoles.has(role));
  const hasReferenceRole = roles.some((role) => referenceMediaRoles.has(role));
  if (hasFrameRole && hasReferenceRole) {
    error(
      "Invalid media role mix",
      "Use first_frame/last_frame or reference_image/reference_video/reference_audio, not both.",
    );
  }
}

async function saveOutputs(output: GenerationContentBlock[], outputPath: string): Promise<string[]> {
  const outputs = output.filter((block) => block.type === "text" || "source" in block);
  if (outputs.length === 0) return [];

  const info = await stat(outputPath).catch(() => null);
  const isSingleFile = outputs.length === 1 && !(info?.isDirectory() ?? false);
  const targetPath = isSingleFile ? outputPath : await resolveOutputDirectory(outputPath, info);

  if (isSingleFile) await mkdir(dirname(targetPath), { recursive: true });
  else await mkdir(targetPath, { recursive: true });

  const savedPaths: string[] = [];
  for (const [i, block] of outputs.entries()) {
    if (block.type === "text") {
      const target = isSingleFile ? targetPath : join(targetPath, `generation-${i + 1}.txt`);
      await writeFile(target, block.text, "utf-8");
      savedPaths.push(target);
      continue;
    }

    const source = block.source as GenerationSource;
    const target = isSingleFile ? targetPath : join(targetPath, outputName(block, source.type === "url" ? source.url : undefined, i));
    if (source.type === "url") {
      const response = await fetch(source.url);
      if (!response.ok) throw new Error(`Failed to download ${source.url}: HTTP ${response.status}`);
      await writeFile(target, Buffer.from(await response.arrayBuffer()));
      savedPaths.push(target);
    } else {
      await writeFile(target, Buffer.from(source.data, "base64"));
      savedPaths.push(target);
    }
  }
  return savedPaths;
}

async function resolveOutputDirectory(outputPath: string, info: Awaited<ReturnType<typeof stat>> | null): Promise<string> {
  if (info?.isDirectory() || (!info && !extname(outputPath))) return outputPath;

  const ext = extname(outputPath);
  const stem = ext ? basename(outputPath, ext) : basename(outputPath);
  const parent = dirname(outputPath);
  const base = join(parent, `${stem}-outputs`);

  for (let i = 0; ; i += 1) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const candidateInfo = await stat(candidate).catch(() => null);
    if (!candidateInfo || candidateInfo.isDirectory()) return candidate;
  }
}

function outputName(block: GenerationContentBlock, url: string | undefined, index: number): string {
  const fromUrl = url ? basename(new URL(url).pathname) : "";
  const label = slugOutputLabel(block);
  if (fromUrl?.includes(".")) return `generation-${index + 1}-${label}-${fromUrl}`;
  const ext = { text: "txt", image: "png", video: "mp4", audio: "bin", "3d": "glb" }[block.type];
  return `generation-${index + 1}-${label}.${ext}`;
}

function metaRole(block: GenerationContentBlock): string | undefined {
  const role = block.meta?.role;
  return typeof role === "string" && role.length > 0 ? role : undefined;
}

function humanizeRole(role: string): string {
  return role.replaceAll("_", " ").replaceAll("-", " ");
}

function slugify(value: string): string {
  return value.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-|-$/g, "") || "output";
}

function formatOutputLabel(block: GenerationContentBlock): string {
  const role = metaRole(block);
  if (!role) return block.type;
  const label = humanizeRole(role);
  return block.type === "image" && ["first_frame", "last_frame", "reference_image"].includes(role)
    ? label
    : `${block.type} (role: ${role})`;
}

function slugOutputLabel(block: GenerationContentBlock): string {
  return slugify(metaRole(block) ?? block.type);
}

const PROBE_TIMEOUT_MS = 3_000;

type OutputMedia = MediaInfo & { index: number };

/** Size, duration, and frames of image, video, and audio URL outputs, probed in parallel; best effort. */
async function probeOutputs(output: GenerationContentBlock[]): Promise<OutputMedia[]> {
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const probed = await Promise.all(output.map(async (block, index) => {
    if (block.type !== "image" && block.type !== "video" && block.type !== "audio") return null;
    if (block.source.type !== "url") return null;
    const info = await probeMediaInfo(block.source.url, { type: block.type, signal });
    return Object.keys(info).length > 0 ? { index, ...info } : null;
  }));
  return probed.filter((media): media is OutputMedia => media !== null);
}

function mediaSummary(info: MediaInfo | undefined): string {
  const parts = [
    info?.width && info.height ? `${info.width}×${info.height}` : null,
    info?.durationMs ? `${(info.durationMs / 1000).toFixed(1)}s` : null,
  ].filter(Boolean);
  return parts.length > 0 ? ` ${parts.join(" · ")}` : "";
}

function printGeneration(output: GenerationContentBlock[], media: OutputMedia[]): void {
  const byIndex = new Map(media.map((info) => [info.index, info]));
  for (const [index, block] of output.entries()) {
    if (block.type === "text") {
      console.log(block.text);
    } else if (block.source.type === "url") {
      const info = byIndex.get(index);
      console.log(`${formatOutputLabel(block)}${mediaSummary(info)}: ${block.source.url}`);
      // The last frame chains into the next clip as its first_frame.
      if (info?.lastFrameUrl) console.log(`  last frame: ${info.lastFrameUrl}`);
    } else {
      console.log(`${formatOutputLabel(block)}: base64 ${block.source.mediaType} (${block.source.data.length} chars)`);
    }
  }
}

function resumeHint(taskRunId: string): string {
  return `Use \`cohub tasks get ${taskRunId} --json\` to inspect the task later.`;
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return restSeconds > 0 ? `${minutes}m ${restSeconds}s` : `${minutes}m`;
}

function parseCount(value?: string): number {
  if (value === undefined) return 1;
  const count = /^\d+$/.test(value.trim()) ? Number.parseInt(value, 10) : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 1) return error("Invalid count", "--count must be a positive integer");
  return count;
}

function billingDetails(result: GenerationTaskResult): string {
  return [
    result.requestId ? `request ID: ${result.requestId}` : null,
    result.cost !== undefined ? `official cost: ${result.cost}` : null,
    result.billing ? `billing: ${result.billing.status}` : null,
    result.billing ? `effective amount: ${result.billing.amountUsd}` : null,
    result.billing?.discountMultiplier !== undefined
      ? `multiplier: ${result.billing.discountMultiplier}`
      : null,
    result.billing?.quota?.covered
      ? `quota: ${result.billing.quota.covered}/${result.billing.quota.requested} ${result.billing.quota.tokenType}`
      : null,
    result.billing?.reason ? `billing reason: ${result.billing.reason}` : null,
  ].filter(Boolean).join(", ");
}

function parseTimeoutMs(value?: string): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value.trim())) return error("Invalid timeout", "--timeout-ms must be a positive integer");
  const timeoutMs = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return error("Invalid timeout", "--timeout-ms must be a positive integer");
  return timeoutMs;
}

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function parseMeta(value?: string): Record<string, unknown> | undefined {
  if (!value) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    return error("Invalid meta", "--meta must be a JSON object");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return error("Invalid meta", "--meta must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

export function registerGenerations(program: Command): void {
  program
    .command("generate")
    .description("Generate multimodal outputs")
    .argument("[prompt]", "Prompt text, if required by the selected model operation")
    .requiredOption("-m, --model <model>", "Multimodal model ID from `cohub models ls --model-type multimodal`")
    .option(
      "--text <role=text>",
      "Text input with a role from the model's text inputs (`cohub models show <model>`); repeatable, split at the first =, text sent unchanged",
      collect,
      [],
    )
    .option(
      "--image <path-or-url>",
      "Image input file path or URL; prefix with first_frame=, last_frame=, or reference_image= when needed; repeatable",
      collect,
      [],
    )
    .option(
      "--video <path-or-url>",
      "Video input file path or URL; prefix with reference_video= when needed; repeatable",
      collect,
      [],
    )
    .option(
      "--audio <path-or-url>",
      "Audio input file path or URL; prefix with reference_audio= when needed; repeatable",
      collect,
      [],
    )
    .option(
      "--3d <path-or-url>",
      "3D model or motion input file path or URL (GLB, glTF, OBJ, FBX, STL); prefix with motion= when needed; repeatable",
      collect,
      [],
    )
    .option("--param <key=value>", "Generation parameter; repeatable, values may be JSON/number/boolean", collect, [])
    .option("--parameters <json>", "Generation parameters as a JSON object")
    .option("--meta <json>", "Meta as a JSON object")
    .option("-o, --output <path>", "Save generated output to a file or directory")
    .option("--inline", "Send local input files inline instead of uploading them to an unlisted public URL")
    .option("--async", "Queue the generation task and return immediately")
    .option("--estimate", "Print the estimated cost without generating or uploading anything")
    .option("-n, --count <n>", "Run the request as this many independent generations, each billed on its own")
    .option("--timeout-ms <ms>", "Maximum time to wait in synchronous mode (default: 30 minutes, or the model's own limit when longer)")
    .option("--json", "Output as JSON")
    .addHelpText("after", `

Local input files upload to an unlisted public URL before the task is created;
pass --inline to keep them inside the task instead. A --3d URL from one of your
generations in the last 3 days carries its provider task, which follow-up
operations such as Meshy animation need.

Examples:
  cohub models ls --model-type multimodal
  cohub -s <space-id> generate "A calm lake at sunrise" -m <model> -o lake.png
  COHUB_SPACE_ID=<space-id> cohub generate "Restyle this image" -m <model> --image input.png
  cohub -s <space-id> generate "Smooth transition" -m seedance-2-0-fast --image first_frame=https://example.com/first.png --image last_frame=https://example.com/last.png
  cohub -s <space-id> generate "Use these references" -m seedance-2-0-fast --image reference_image=https://example.com/a.png --image reference_image=https://example.com/b.png
  cohub -s <space-id> generate "Lip-sync to the reference take" -m seedance-2-0-fast --image reference_image=https://example.com/portrait.png --audio reference_audio=https://example.com/speech.mp3
  cohub -s <space-id> generate -m meshy --param operation=animation --3d <rigging-output-url> --param action_id=92
  cohub -s <space-id> generate -m song2 --text "prompt=upbeat synthwave" --text "lyrics=[Verse] Neon lights" --param seed=42
  cohub -s <space-id> generate "A calm lake" -m <model> --count 4 -o lakes/
  cohub -s <space-id> generate "A calm lake" -m <model> --async
  cohub -s <space-id> generate "A calm lake" -m seedance-2-0 --param duration=10 --estimate
`)
    .action(async (prompt: string | undefined, opts: {
      model: string;
      text: string[];
      image: string[];
      video: string[];
      audio: string[];
      "3d": string[];
      param: string[];
      parameters?: string;
      meta?: string;
      output?: string;
      async?: boolean;
      estimate?: boolean;
      inline?: boolean;
      count?: string;
      timeoutMs?: string;
      json?: boolean;
    }) => {
      try {
        const texts = parseTextInputs(opts.text);
        const inputs = await Promise.all([
          ...opts.image.map((value) => parseMediaInput("image", value)),
          ...opts.video.map((value) => parseMediaInput("video", value)),
          ...opts.audio.map((value) => parseMediaInput("audio", value)),
          ...opts["3d"].map((value) => parseMediaInput("3d", value)),
        ]);
        validateMediaRoleModes(inputs);
        const parameters = parseParams(opts.param, opts.parameters);
        if (prompt === undefined && texts.length === 0 && inputs.length === 0) {
          const operation = parameters?.operation;
          if (
            !parameters ||
            Array.isArray(parameters) ||
            !Object.hasOwn(parameters, "operation") ||
            typeof operation !== "string" ||
            !operation.trim() ||
            !Object.keys(parameters).some((name) => name !== "operation" && name.trim())
          ) {
            return error("Missing prompt", "Pass a prompt, a --text <role>=<text>, or a media input.");
          }
        }
        const spaceId = await resolveSpace(program, { home: true });
        const sessionId = envValue("COHUB_SESSION_ID");
        for (const { value } of inputs) {
          if (!/^https?:\/\//.test(value) && !(await pathExists(value))) {
            return error("Input not found", value);
          }
        }

        const count = parseCount(opts.count);
        if (count > 1 && parameters?.seed !== undefined) {
          return error("Fixed seed", "A fixed seed makes every generation identical; drop --param seed or use --count 1.");
        }
        try {
          assertGenerationRequestAllowedByPolicy({
            policy: parseGenerationPolicyFromEnv(process.env),
            model: opts.model,
            parameters,
          });
        } catch (policyError) {
          if (policyError instanceof GenerationPolicyError) return error("Generation settings", policyError.message);
          throw policyError;
        }

        const producer = taskReferenceOperations.get(String(parameters?.operation));
        if (producer && inputs.some(({ type, value }) => type === "3d" && !/^https?:\/\//.test(value))) {
          return error(
            "Local 3D input",
            `${parameters?.operation} needs the ${producer} result URL from the last 3 days; a local file has no provider task.`,
          );
        }

        const meta = parseMeta(opts.meta);
        const client = createClient();
        if (opts.estimate) {
          const estimated = await client.generations.estimate({
            spaceId,
            model: opts.model,
            content: [
              ...(prompt === undefined ? [] : [{ type: "text" as const, text: prompt }]),
              ...texts.map(({ role, text }) => ({ type: "text" as const, text, meta: { role } })),
              ...inputs.map(({ type, value, role }) => ({
                type,
                ...(/^https?:\/\//.test(value) ? { source: { type: "url" as const, url: value } } : {}),
                ...(role ? { meta: { role } } : {}),
              })),
            ],
            parameters,
            meta,
            ...(count > 1 ? { count } : {}),
          });
          if (jsonRequested(opts)) return outJson(estimated);
          if (estimated.amountUsd === null) return error("No estimate", `${opts.model} cannot be priced before it runs.`);
          console.log(formatEstimate(estimated.amountUsd, estimated.listAmountUsd));
          return;
        }
        // Validate everything first, so rejected requests never upload files.
        const upload: InputUploader = opts.inline ? null : async (path, mimeType) => {
          const { url, reused } = await uploadOnce({ spaceId, path, mimeType }, async () => (await client.publicAssets.uploadGenerationInput({
            spaceId,
            sessionId,
            file: await openAsBlob(path, { type: mimeType }),
            mimeType,
            filename: basename(path),
          })).publicUrl);
          if (!reused) process.stderr.write(`  Uploaded ${path} to an unlisted public URL; use --inline to keep inputs private.\n`);
          return url;
        };
        const content: GenerationContentBlock[] = [
          ...(prompt === undefined ? [] : [{ type: "text" as const, text: prompt }]),
          ...texts.map(({ role, text }) => ({ type: "text" as const, text, meta: { role } })),
          ...await Promise.all(inputs.map((input) => mediaContent(input, upload))),
        ];
        const submit = () => client.generations.create({
          spaceId,
          sessionId,
          turnId: envValue("COHUB_TURN_ID"),
          model: opts.model,
          content,
          parameters,
          meta,
          ...(count > 1 ? { count } : {}),
        });
        let created: CreateGenerationTaskResponse | undefined;
        while (!created) {
          try {
            created = await submit();
          } catch (submitError) {
            const ask = needsConfirmation(submitError);
            if (!ask || !sessionId) throw submitError;
            if (ask.continuation.kind === "suspend" && ask.status === "pending") {
              if (jsonRequested(opts)) outJson({ ask });
              else console.log(formatAskWaiting(ask.id, true));
              process.exitCode = ASK_WAITING_EXIT_CODE;
              return;
            }
            process.stderr.write(`  ${formatAskWaiting(ask.id, true)}\n`);
            const settled = await client.space(spaceId).session(sessionId).getAsk(ask.id, { wait: true, timeoutMs: ASK_WAIT_DEFAULT_MS });
            if (settled.status === "pending") return error("Still waiting", `Answer ask ${ask.id}, then run the command again.`);
            if (settled.status !== "answered") return error("Not confirmed", formatAskOutcome(settled));
          }
        }

        const effectiveCount = created.effectiveCount ?? count;
        if (effectiveCount > 1) {
          return await waitForGenerations(client, created, effectiveCount, opts);
        }

        if (opts.async) {
          if (jsonRequested(opts)) return outJson(created);
          const reserved = created.reservation ? `\n    reserved: ${created.reservation.amountUsd} USD` : "";
          return ok(`Generation queued — task ID: ${created.taskRunId}${reserved}\n    ${resumeHint(created.taskRunId)}`);
        }

        const spin = spinner();
        let pollCount = 0;
        const waitStartedAt = Date.now();
        if (!jsonRequested(opts)) {
          process.stderr.write(`  Generation queued — task ID: ${created.taskRunId}\n`);
          process.stderr.write(`  ${resumeHint(created.taskRunId)}\n`);
          spin.start("Generating...");
        }
        const result = await client.generations.wait(created.taskRunId, {
          timeoutMs: parseTimeoutMs(opts.timeoutMs),
          onPoll: () => {
            pollCount += 1;
            spin.update(`Generating... ${formatElapsed(Date.now() - waitStartedAt)}, ${pollCount} polls`);
          },
        });
        if (!jsonRequested(opts)) spin.stop(`Generation completed — task ID: ${created.taskRunId}, ${formatElapsed(Date.now() - waitStartedAt)}, ${pollCount} polls`);

        const [savedPaths, outputMedia] = await Promise.all([
          opts.output ? saveOutputs(result.output, opts.output) : Promise.resolve([]),
          probeOutputs(result.output),
        ]);
        if (jsonRequested(opts)) {
          return outJson({
            ...result,
            taskRunId: created.taskRunId,
            ...(outputMedia.length > 0 ? { outputMedia } : {}),
            ...(savedPaths.length > 0 ? { savedPaths } : {}),
          });
        }
        printGeneration(result.output, outputMedia);
        const details = billingDetails(result);
        if (details) process.stderr.write(`  ${details}\n`);
        if (savedPaths.length > 0) ok(`Saved to ${savedPaths.join(", ")}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

const needsConfirmation = (submitError: unknown) =>
  isHttpErrorCode(submitError, "generation_needs_confirmation") ? (submitError.body as { ask?: Ask } | undefined)?.ask ?? null : null;

type GenerationOutcome =
  | ({ taskRunId: string; outputMedia?: OutputMedia[] } & GenerationTaskResult)
  | { taskRunId: string; error: string };

async function waitForGenerations(
  client: ReturnType<typeof createClient>,
  created: CreateGenerationTaskResponse,
  count: number,
  opts: { async?: boolean; json?: boolean; output?: string; timeoutMs?: string },
): Promise<void> {
  const taskRunIds = created.taskRunIds ?? [created.taskRunId];
  const total = taskRunIds.length;
  if (total < count) process.stderr.write(`  Queued ${total} of ${count} generations.\n`);
  if (opts.async) {
    if (jsonRequested(opts)) outJson(created);
    else {
      const reserved = created.reservation ? `\n    reserved: ${created.reservation.amountUsd} USD` : "";
      ok(`${total} generations queued — task IDs:\n    ${taskRunIds.join("\n    ")}${reserved}\n    Use \`cohub tasks get <task-id> --json\` to inspect them later.`);
    }
    if (total < count) reportError(`${count - total} of ${count} generations could not be queued`);
    return;
  }

  const spin = spinner();
  const startedAt = Date.now();
  const timeoutMs = parseTimeoutMs(opts.timeoutMs);
  let finished = 0;
  const progress = () => `Generating ${finished}/${total}... ${formatElapsed(Date.now() - startedAt)}`;
  if (!jsonRequested(opts)) {
    process.stderr.write(`  ${total} generations queued — task IDs: ${taskRunIds.join(", ")}\n`);
    spin.start(progress());
  }
  const outcomes: GenerationOutcome[] = [];
  for (const taskRunId of taskRunIds) {
    try {
      const result = await client.generations.wait(taskRunId, {
        timeoutMs: timeoutMs && Math.max(1, startedAt + timeoutMs - Date.now()),
        onPoll: () => spin.update(progress()),
      });
      outcomes.push({ taskRunId, ...result });
    } catch (waitError) {
      outcomes.push({ taskRunId, error: waitError instanceof Error ? waitError.message.split("\n")[0] ?? "" : String(waitError) });
    }
    finished += 1;
    spin.update(progress());
  }
  const failed = outcomes.filter((outcome) => "error" in outcome).length + count - total;
  if (!jsonRequested(opts)) spin.stop(`${count - failed} of ${count} generations completed, ${formatElapsed(Date.now() - startedAt)}`);

  const succeeded = outcomes.flatMap((outcome) => ("error" in outcome ? [] : [outcome]));
  const [savedPaths] = await Promise.all([
    opts.output ? saveOutputs(succeeded.flatMap((outcome) => outcome.output), opts.output) : Promise.resolve([]),
    Promise.all(succeeded.map(async (outcome) => {
      const media = await probeOutputs(outcome.output);
      if (media.length > 0) outcome.outputMedia = media;
    })),
  ]);
  if (jsonRequested(opts)) {
    outJson({ results: outcomes, ...(savedPaths.length > 0 ? { savedPaths } : {}) });
  } else {
    for (const [index, outcome] of outcomes.entries()) {
      console.log(`[${index + 1}/${total}] task ${outcome.taskRunId}${"error" in outcome ? ` failed: ${outcome.error}` : ""}`);
      if ("error" in outcome) continue;
      printGeneration(outcome.output, outcome.outputMedia ?? []);
      const details = billingDetails(outcome);
      if (details) process.stderr.write(`  ${details}\n`);
    }
    if (savedPaths.length > 0) ok(`Saved to ${savedPaths.join(", ")}`);
  }
  if (failed > 0) reportError(`${failed} of ${count} generations failed`);
}

function collect(value: string, previous: string[]): string[] {
  previous.push(value);
  return previous;
}
