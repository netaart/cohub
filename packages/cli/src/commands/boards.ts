import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import type {
  BoardApplyResult,
  BoardClient,
  BoardCheckpointReadResult,
  BoardCreateInput,
  BoardPatch,
  BoardPlaybackSnapshot,
  BoardReadInput,
  BoardViewer,
} from "@neta-art/cohub";
import {
  BOARD_MAX_PITCH,
  BOARD_PLAYBACK_PREROLL_MAX_MS,
  BOARD_PRESET_NAMES,
  BOARD_SCHEMA_TARGETS,
  BOARD_SCRIPT_API,
  BOARD_THEME_IDS,
  type BoardExportRegion,
  type BoardScriptCamera,
  boardJsonSchema,
  boardPresetTracks,
  boardSchemaOverview,
  isBoardPresetName,
  listBoardPresets,
} from "@neta-art/cohub/board";
import type { BoardNodeExportFormat } from "@neta-art/cohub/board/export/node";
import type { Command } from "commander";
import {
  BOARD_CREATE_INPUT_MAX_BYTES,
  BOARD_TRANSACTION_INPUT_MAX_BYTES,
  parseBoardJsonObject,
  readBoardJsonObject,
  writeBoardOutput,
} from "../board-command-support.js";
import { BOARD_SHEET_MAX_FRAMES } from "../board-sheet.js";
import { BOARD_EXPORT_IMAGE_MEMORY_MIB, BOARD_EXPORT_RENDERERS, BOARD_GPU_EXPORT_MAX_PIXELS } from "../board-export-resources.js";
import type { BoardExportFrame, BoardExportRunOptions, BoardExportRunResult } from "../board-export.js";
import type { BoardMediaFiles } from "../board-media-export.js";
import type { BoardSimulationRun } from "../board-simulate.js";
import { BOARD_SIMULATION_MODES, BOARD_SIMULATION_VIEWPORT, parseBoardSize } from "../board-simulation-options.js";
import type { BoardSimulation, BoardSimulationRender } from "../board-simulation.js";
import { settleBoardPatch } from "../board-media.js";
import { formatBoardTime, parseBoardTime, parseBoardTimes } from "../board-time.js";
import { createClient, createRealtimeClient } from "../client.js";
import { error, handleHttp, json as outJson, jsonRequested, ok, printable, table } from "../output.js";
import { boardTarget, loadPatchedBoardDocument } from "../board-document.js";
import { resolveSpace, resolveSpacePath, spaceCwd } from "../space.js";
import { registerBoardExampleCommands } from "./boards/examples.js";
import { registerBoardAuthoringCommands } from "./boards/authoring.js";

type JsonOptions = { json?: boolean };

export const parseJsonObject = parseBoardJsonObject;

export function boardSchemaField(schema: Record<string, unknown> | undefined, path: string): unknown {
  let field = schema;
  for (const part of path.split(".")) {
    const properties = field?.properties as Record<string, Record<string, unknown>> | undefined;
    if (!part || !properties || !Object.hasOwn(properties, part)) throw new Error(`Unknown schema field ${path}.`);
    field = properties[part];
  }
  return field;
}

function withJson(command: Command): Command {
  return command.option("--json", "Output as JSON");
}

function parseNumber(value: string, name: string, options: { min?: number; max?: number; integer?: boolean } = {}): number {
  if (!value.trim()) throw new Error(`${name} must be a finite number`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} must be a finite number`);
  if (options.integer && !Number.isSafeInteger(parsed)) throw new Error(`${name} must be an integer`);
  if (options.min !== undefined && parsed < options.min) throw new Error(`${name} must be at least ${options.min}`);
  if (options.max !== undefined && parsed > options.max) throw new Error(`${name} must be at most ${options.max}`);
  return parsed;
}

export function parseRect(value: string, name = "--rect"): { x: number; y: number; width: number; height: number } {
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length !== 4) throw new Error(`${name} must be x,y,width,height`);
  const [x, y, width, height] = parts.map((part, index) => parseNumber(part, `${name} ${["x", "y", "width", "height"][index]}`)) as [number, number, number, number];
  if (width <= 0 || height <= 0) throw new Error(`${name} width and height must be greater than zero`);
  return { x, y, width, height };
}

function list(value: string | undefined): string[] | undefined {
  const entries = value?.split(",").map((entry) => entry.trim()).filter(Boolean);
  return entries?.length ? entries : undefined;
}

/** Filters a saved Board locally; the checkpoint API returns the whole document. */
function selectCheckpointBoard(
  saved: BoardCheckpointReadResult,
  filter: { sections: Set<string> | null; items?: string[]; within?: string; animations?: string[] },
) {
  const { board, items, animations, ...rest } = saved;
  let picked = Object.entries(items);
  if (filter.items) picked = picked.filter(([id]) => filter.items?.includes(id));
  if (filter.within) {
    const inside = new Set([filter.within]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [id, item] of Object.entries(items)) {
        if (!inside.has(id) && typeof item.parent === "string" && inside.has(item.parent)) {
          inside.add(id);
          grew = true;
        }
      }
    }
    picked = picked.filter(([id]) => inside.has(id));
  }
  const show = (section: string) => !filter.sections || filter.sections.has(section);
  return {
    ...rest,
    ...(show("board") ? { board } : {}),
    ...(show("items") ? { items: Object.fromEntries(picked) } : {}),
    ...(show("animations") ? { animations: filter.animations ? Object.fromEntries(Object.entries(animations).filter(([id]) => filter.animations?.includes(id))) : animations } : {}),
  };
}

async function boardClient(boards: Command, target: string, spaceId?: string) {
  spaceId ??= await resolveSpace(boards);
  return createClient().space(spaceId).boards.open(await boardTarget(spaceId, target));
}

/** A patch from an inline argument, a file, or stdin (`-`). */
async function readPatch(inline: string | undefined, input: string | undefined, maxBytes: number): Promise<BoardPatch> {
  if (inline !== undefined && input !== undefined) throw new Error("Pass the patch inline or with --input, not both.");
  if (inline !== undefined) return parseBoardJsonObject(inline, "patch") as BoardPatch;
  if (input !== undefined) return (await readBoardJsonObject(input, maxBytes)) as BoardPatch;
  throw new Error("Pass a patch inline or with --input <file|->.");
}

function describeChanges(result: BoardApplyResult): string {
  const parts = [
    result.changed.board ? "board" : null,
    result.changed.items.length ? `${result.changed.items.length} item${result.changed.items.length === 1 ? "" : "s"}` : null,
    result.changed.animations.length ? `${result.changed.animations.length} animation${result.changed.animations.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "nothing";
}

function showApplied(result: BoardApplyResult): void {
  if (result.status === "validated") ok(`Valid: would change ${describeChanges(result)}`);
  else if (result.status === "unchanged") ok(`Unchanged at version ${result.version}`);
  else ok(`Applied version ${result.version}${result.replayed ? " (replayed)" : ""}: ${describeChanges(result)}`);
  for (const diagnostic of result.diagnostics) console.log(`  ! ${diagnostic.path}: ${diagnostic.message}`);
}

function showPlayback(playback: BoardPlaybackSnapshot | null): void {
  if (!playback) {
    ok("Stopped");
    return;
  }
  table([{ ...playback, position: formatBoardTime(Math.round(playback.position)) }], [
    { key: "animationId", label: "Animation" },
    { key: "status", label: "Status" },
    { key: "position", label: "Position" },
    { key: "timeScale", label: "Speed" },
  ]);
}

// ─── Export ──────────────────────────────────────────────────────────────────

type ExportOptions = JsonOptions & {
  out?: string;
  at?: string;
  animation?: string;
  camera?: boolean;
  view?: string;
  size?: string;
  scale?: string;
  padding?: string;
  frame?: string;
  items?: string;
  rect?: string;
  theme?: string;
  paper?: string;
  format?: string;
  quality?: string;
  images?: boolean;
  imageMemory?: string;
  renderer?: string;
  fps?: string;
  force?: boolean;
  async?: boolean;
  timeout?: string;
  inputs?: string;
  screen?: boolean;
  sheet?: boolean;
  patch?: string;
};

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

async function runExportTask(boards: Command, options: ExportOptions): Promise<void> {
  try {
    const spaceId = await resolveSpace(boards);
    const cwd = await spaceCwd(spaceId);
    const command = [...(cwd ? ["cd", shellQuote(cwd), "&&"] : []), ...["cohub", ...process.argv.slice(2).filter((arg) => arg !== "--async")].map(shellQuote)].join(" ");
    const { taskRunId } = await createClient().space(spaceId).runCommand({ command });
    if (jsonRequested(options)) return outJson({ taskRunId, command });
    ok(`Exporting as Task ${taskRunId}`);
    console.log(`  Follow it with: cohub tasks get ${taskRunId}`);
  } catch (cause) {
    handleHttp(cause);
  }
}

async function readSpaceText(spaceId: string, path: string): Promise<string> {
  const { readSpaceFileBytes } = await import("../board-export.js");
  return new TextDecoder().decode((await readSpaceFileBytes(createClient(), spaceId, await resolveSpacePath(spaceId, path))).bytes);
}

export function parseBoardView(value: string): BoardScriptCamera {
  const parts = value.split(",");
  if (parts.length < 3 || parts.length > 5) throw new Error("--view must be x,y,zoom[,pitch[,bearing]]");
  const [x, y, zoom, pitch = 0, bearing = 0] = parts.map((part, index) => parseNumber(part.trim(), `--view ${["x", "y", "zoom", "pitch", "bearing"][index]}`)) as number[];
  if (!((zoom as number) > 0)) throw new Error("--view zoom must be greater than zero");
  if ((pitch as number) < 0 || (pitch as number) > BOARD_MAX_PITCH) throw new Error(`--view pitch must be between 0 and ${BOARD_MAX_PITCH}`);
  return { center: { x: x as number, y: y as number }, zoom: zoom as number, ...(pitch ? { pitch } : {}), ...(bearing ? { bearing } : {}) };
}

/** One region flag at most: being told to pick beats guessing which one wins. */
function parseExportRegion(options: ExportOptions): BoardExportRegion {
  const chosen = [(options.camera || options.view) && (options.view ? "--view" : "--camera"), options.frame && "--frame", options.items && "--items", options.rect && "--rect"].filter(Boolean);
  if (chosen.length > 1) throw new Error(`Pick one region: ${chosen.join(", ")} cannot be combined.`);
  if (options.frame) return { kind: "frame", id: options.frame };
  if (options.items) {
    const ids = list(options.items);
    if (!ids) throw new Error("--items needs at least one item id.");
    return { kind: "items", ids };
  }
  if (options.rect) return { kind: "rect", rect: parseRect(options.rect) };
  return { kind: "all" };
}

const BOARD_EXPORT_FORMATS: BoardNodeExportFormat[] = ["png", "jpeg", "webp"];
const BOARD_VIDEO_FORMATS = ["mp4", "webm"] as const;
const SIMULATE_LOG_LINES = 40;
const BOARD_GET_SECTIONS = ["board", "items", "animations", "playback"];

type BoardVideoExportFormat = (typeof BOARD_VIDEO_FORMATS)[number];

function videoFormatFromPath(path: string): BoardVideoExportFormat | null {
  const lower = path.toLowerCase();
  return lower.endsWith(".webm") ? "webm" : lower.endsWith(".mp4") ? "mp4" : null;
}

function formatFromPath(path: string): BoardNodeExportFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "jpeg";
  if (lower.endsWith(".webp")) return "webp";
  return "png";
}

function parseChoice<T extends string>(value: string | undefined, name: string, choices: readonly T[]): T {
  const chosen = (value ?? choices[0]) as T;
  if (!choices.includes(chosen)) throw new Error(`${name} must be ${choices.join(" or ")}.`);
  return chosen;
}

/** `frames/%04d.png` → `frames/0012.png`; a sequence needs a `%d` placeholder. */
export function framePath(pattern: string, index: number): string {
  return pattern.replace(/%(0?)(\d*)d/, (_match, zero: string, width: string) => String(index).padStart(Number(width || 0), zero ? "0" : " "));
}

function withRenderOptions(command: Command, camera: string): Command {
  return command
    .option("--at <time>", "A moment, comma-separated moments, start:end:step, or start:end with --fps")
    .option("--fps <rate>", "Frames a second for --at start:end; a video plays at it (defaults to the --at step)")
    .option("--camera", camera)
    .option("--view <x,y,zoom>", "Look from a fixed camera, as a camera track would set it: center x,y, zoom, and optionally ,pitch,bearing; implies --camera and saves nothing")
    .option("--size <widthxheight>", "Camera output in pixels: the animation's viewport, or the simulated --viewport, by default")
    .option("--frame <item-id>", "Draw one frame as a page")
    .option("--items <ids>", "Draw comma-separated item ids")
    .option("--rect <rect>", "Draw a world rect as x,y,width,height")
    .option("--scale <factor>", "Output pixels per board unit", "2")
    .option("--padding <units>", "Padding around the content in board units")
    .option("--theme <name>", `Cohub theme: ${BOARD_THEME_IDS.join(", ")}`, "dark")
    .option("--paper <mode>", "Output paper: paper or transparent", "paper")
    .option("--format <format>", `Override the format (${BOARD_EXPORT_FORMATS.join(", ")}, ${BOARD_VIDEO_FORMATS.join(", ")})`)
    .option("--quality <q>", "JPEG/WebP quality from 0 to 1", "0.92")
    .option("--image-memory <mib>", "Decoded image memory budget in MiB", String(BOARD_EXPORT_IMAGE_MEMORY_MIB))
    .option("--no-images", "Draw placeholders instead of downloading images")
    .option("--renderer <renderer>", "auto draws Boards with scripts, shaders or 3D in Chrome and others in Node; canvas or gpu forces one", "auto")
    .option("--sheet", `Draw the --at moments side by side in one image, each under its time (up to ${BOARD_SHEET_MAX_FRAMES})`)
    .option("--patch <patch>", "Draw the Board as if this patch were applied: JSON, a file, or - for stdin; saves nothing")
    .option("--force", "Replace existing output files");
}

type RenderSpec = {
  out: string;
  times?: number[];
  sequence: boolean;
  sheet: boolean;
  video: { format: BoardVideoExportFormat; fps: number } | null;
  format: BoardNodeExportFormat;
  camera: boolean;
  size?: { width: number; height: number };
  view?: BoardScriptCamera;
  options: Omit<BoardExportRunOptions, "spaceId" | "target" | "format">;
};

function parseRenderSpec(options: ExportOptions, out: string): RenderSpec {
  const rate = options.fps ? parseNumber(options.fps, "--fps", { min: 0.01, max: 240 }) : undefined;
  const times = options.at ? parseBoardTimes(options.at, "--at", 10_000, rate) : undefined;
  const requested = options.format?.toLowerCase();
  if (requested && ![...BOARD_EXPORT_FORMATS, ...BOARD_VIDEO_FORMATS].includes(requested as never)) throw new Error(`--format must be one of ${[...BOARD_EXPORT_FORMATS, ...BOARD_VIDEO_FORMATS].join(", ")}.`);
  const video = requested ? (BOARD_VIDEO_FORMATS.includes(requested as never) ? requested as BoardVideoExportFormat : null) : videoFormatFromPath(out);
  const sheet = Boolean(options.sheet);
  if (sheet && video) throw new Error("--sheet draws an image; use a .png, .jpg or .webp output.");
  if (sheet && (times?.length ?? 0) < 2) throw new Error("--sheet needs two or more --at moments.");
  if (sheet && (times?.length ?? 0) > BOARD_SHEET_MAX_FRAMES) throw new Error(`--sheet holds up to ${BOARD_SHEET_MAX_FRAMES} moments; ${times?.length} were asked for. Use a longer --at step.`);
  const sequence = !sheet && (times?.length ?? 0) > 1;
  if (sequence && !video && !/%0?\d*d/.test(out)) throw new Error("Several moments need %d in --out, e.g. frames/%04d.png, or --sheet for one image.");
  if (video && (!times || times.length < 2)) throw new Error("Video export needs an --at range.");
  if (video && existsSync(out) && !options.force) throw new Error(`${out} already exists; use --force to replace it.`);
  if (!video) for (let index = 0; index < (sequence ? times?.length ?? 1 : 1); index++) {
    const path = sequence ? framePath(out, index) : out;
    if (!options.force && existsSync(path)) throw new Error(`${path} already exists; use --force to replace it.`);
  }
  const timeoutMs = parseBoardTime(options.timeout ?? "2m", "--timeout");
  return {
    out,
    ...(times ? { times } : {}),
    sequence,
    sheet,
    video: video ? { format: video, fps: rate ?? 1000 / ((times?.[1] as number) - (times?.[0] as number)) } : null,
    format: video ? "png" : requested ? requested as BoardNodeExportFormat : formatFromPath(out),
    camera: Boolean(options.camera || options.view),
    ...(options.size ? { size: parseBoardSize(options.size, "--size") } : {}),
    ...(options.view ? { view: parseBoardView(options.view) } : {}),
    options: {
      region: parseExportRegion(options),
      ...(times ? { times } : {}),
      ...(options.animation ? { animation: options.animation } : {}),
      scale: parseNumber(options.scale ?? "2", "--scale", { min: 0.01, max: 16 }),
      ...(options.padding === undefined ? {} : { padding: parseNumber(options.padding, "--padding", { min: 0 }) }),
      theme: parseChoice(options.theme, "--theme", BOARD_THEME_IDS),
      background: parseChoice(options.paper, "--paper", ["paper", "transparent"] as const),
      quality: parseNumber(options.quality ?? "0.92", "--quality", { min: 0, max: 1 }),
      withImages: options.images !== false,
      imageMemoryMiB: parseNumber(options.imageMemory ?? String(BOARD_EXPORT_IMAGE_MEMORY_MIB), "--image-memory", { min: 1, max: 65536, integer: true }),
      renderer: parseChoice(options.renderer, "--renderer", BOARD_EXPORT_RENDERERS),
      timeoutMs,
      ...(options.screen ? { screen: true } : {}),
    },
  };
}

type Rendered = { json: Record<string, unknown>; message: string; warnings: string[] };

type Draw = (
  format: BoardExportFrame["format"],
  onFrame: (frame: BoardExportFrame) => Promise<void>,
  mediaFiles?: BoardMediaFiles,
) => Promise<Pick<BoardExportRunResult, "media" | "warnings"> | null>;

async function writeRendered(spaceId: string, spec: RenderSpec, options: ExportOptions, signal: AbortSignal, draw: Draw): Promise<Rendered | null> {
  const { out } = spec;
  const quiet = jsonRequested(options);
  let counted = 0;
  const progress = (total: number) => {
    counted++;
    if (!quiet && (counted === total || counted % 30 === 0)) process.stderr.write(`Rendered ${counted}/${total} frames\n`);
  };
  const total = spec.times?.length ?? 1;
  if (spec.video) {
    const { encodeBoardVideo } = await import("../board-export.js");
    await mkdir(dirname(out), { recursive: true });
    const result = await encodeBoardVideo({ spaceId, format: spec.video.format, fps: spec.video.fps, output: out, force: options.force, signal, start: spec.times?.[0] ?? 0 }, (onFrame, mediaFiles) =>
      draw("rgba", async (frame) => {
        await onFrame(frame);
        progress(total);
      }, mediaFiles));
    return { json: { file: out, ...result }, message: `${result.width}×${result.height} ${spec.video.format.toUpperCase()} to ${out}`, warnings: result.warnings };
  }
  if (spec.sheet) {
    const { createBoardSheet } = await import("../board-sheet.js");
    const sheet = await createBoardSheet(total);
    const result = await draw("png", async (frame) => {
      await sheet.add(frame);
      progress(total);
    });
    if (!result || !counted) return null;
    const { bytes, width, height } = sheet.encode(spec.format as Exclude<BoardNodeExportFormat, "rgba">, spec.options.quality);
    await mkdir(dirname(out), { recursive: true });
    await writeBoardOutput(out, bytes, Boolean(options.force));
    return { json: { file: out, times: spec.times, width, height, bytes: bytes.length, warnings: result.warnings }, message: `${width}×${height} sheet of ${counted} moments to ${out}`, warnings: result.warnings };
  }
  const written: Array<{ path: string; time: number | null; width: number; height: number; bytes: number }> = [];
  const result = await draw(spec.format, async (frame) => {
    const path = spec.sequence ? framePath(out, written.length) : out;
    await mkdir(dirname(path), { recursive: true });
    await writeBoardOutput(path, frame.bytes, Boolean(options.force));
    written.push({ path, time: frame.time, width: frame.width, height: frame.height, bytes: frame.bytes.length });
    if (spec.sequence) progress(total);
  });
  const first = written[0];
  if (!result || !first) return null;
  const what = spec.sequence ? `${written.length} frames` : spec.format.toUpperCase();
  return { json: { files: written, warnings: result.warnings }, message: `${first.width}×${first.height} ${what} to ${spec.sequence ? dirname(out) || "." : out}`, warnings: result.warnings };
}

async function renderBoard(spaceId: string, target: string, spec: RenderSpec, options: ExportOptions, signal: AbortSignal, inputs?: string): Promise<Rendered | null> {
  const document = options.patch === undefined ? undefined : await loadPatchedBoardDocument(spaceId, target, options.patch);
  const quiet = jsonRequested(options);
  const { checkBoardVideoTimes, runBoardExport } = await import("../board-export.js");
  if (spec.video && !spec.options.animation) throw new Error("Video export needs --animation.");
  if (spec.video) checkBoardVideoTimes(spec.times, spec.video.fps);
  return writeRendered(spaceId, spec, options, signal, (format, onFrame, mediaFiles) => runBoardExport({
    ...spec.options,
    spaceId,
    target,
    ...(document ? { document } : {}),
    format,
    ...(spec.camera ? { camera: spec.size ?? "viewport" as const } : {}),
    ...(spec.view ? { view: spec.view } : {}),
    ...(mediaFiles ? { mediaFiles } : {}),
    signal,
    onPlan: ({ width, height, frames }) => {
      if (!quiet) process.stderr.write(`Rendering ${width}x${height}, ${frames} frame(s)\n`);
    },
    onFrame,
    ...(inputs === undefined ? {} : { inputs }),
  }));
}

async function simulateBoardRun(
  spaceId: string,
  target: string,
  input: { simulation: BoardSimulation; leader: boolean; view?: BoardScriptCamera; timeoutMs: number; patch?: string },
  render: { spec: RenderSpec; options: ExportOptions } | null,
  signal: AbortSignal,
): Promise<{ result: BoardSimulationRun; rendered?: Rendered | null }> {
  const { runBoardSimulation } = await import("../board-simulate.js");
  const document = input.patch === undefined ? undefined : await loadPatchedBoardDocument(spaceId, target, input.patch);
  const run = (drawing?: Parameters<typeof runBoardSimulation>[0]["drawing"]) => runBoardSimulation({ spaceId, target, signal, ...input, ...(document ? { document } : {}), ...(drawing ? { drawing } : {}) });
  if (!render) return { result: await run() };
  const { spec } = render;
  if (spec.video) (await import("../board-export.js")).checkBoardVideoTimes(spec.times, spec.video.fps);
  let result: BoardSimulationRun | null = null;
  const rendered = await writeRendered(spaceId, spec, render.options, signal, async (format, onFrame, mediaFiles) => {
    result = await run({
      render: simulationRender(spec),
      options: spec.options,
      format,
      onFrame,
      ...(mediaFiles ? { mediaFiles } : {}),
    });
    return result.drawn ?? null;
  });
  if (!result) throw new Error("The simulation did not run.");
  return { result, rendered };
}

async function cancellable<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error("Cancelled."));
  process.once("SIGINT", cancel);
  try {
    return await work(controller.signal);
  } finally {
    process.removeListener("SIGINT", cancel);
  }
}

function registerExportCommand(boards: Command): void {
  withJson(withRenderOptions(boards.command("export <board>")
    .description("Render a Board to an image, or an animation to a frame sequence or a video")
    .requiredOption("-o, --out <file>", "Output file; the extension picks the format. Sequences need %d, e.g. frames/%04d.png")
    .option("--animation <id>", "Animation the --at times refer to"), "Follow the animation camera, or the screen of --inputs steps")
    .option("--screen", "Also draw the scripts' screen layers: HUDs and buttons")
    .option("--timeout <time>", "Fail a frame that takes longer, naming the scripts still running", "2m")
    .option("--inputs <file>", "A Space file for scripts to run through from time 0: a recording, or simulate steps")
    .option("--async", "Run as a Task in the Space's sandbox and return at once; paths are Space paths"))
    .addHelpText("after", `
Scripts, shaders and 3D run in a shared headless Chrome, as on a screen; it stays up a few
minutes between calls, and Boards without them never start it. Without Chrome, its headless
shell downloads once (COHUB_CHROME picks another). COHUB_BOARD_BROWSER_DAEMON=0 starts one per call.
Browser frames are capped at ${BOARD_GPU_EXPORT_MAX_PIXELS / 1e6} megapixels; past it, scale goes down.

Examples:
  cohub boards export plan.board -o plan.png
  cohub boards export plan.board --animation intro --at 0:20s --fps 24 -o intro.mp4 --async
  cohub boards export plan.board --frame s2 -o slide-2.png
  cohub boards export plan.board --animation lecture --at 4.5s -o moment.png
  cohub boards export plan.board --animation lecture --at 0:6s:40ms -o frames/%04d.png
  cohub boards export plan.board --animation lecture --at 0:20s:2s --camera --sheet -o lecture.png
  cohub boards export plan.board --patch '{"items":{"title":{"style":{"fill":"blue"}}}}' -o blue.png
  cohub boards export map.board --view 1300,3400,0.7,35 -o tower.png
  cohub boards export game.board --inputs takes/level-1.json --camera --at 0:8s --fps 30 -o take.mp4

Scripts see the exported area as their view (viewchange), and emit() between them is
delivered within the same moment, in document order. Exports have no network or
device. --inputs replays a recording made with Record input in the Board's Scripts panel,
or runs the steps of \`cohub boards simulate\` ({"steps": [...]}): then --at times are on
the simulated clock, --camera frames the simulated screen, and the file's mode, viewport
and pointer apply. --view frames x,y at zoom (1 fits a 1600×900 screen at 100%) without
writing a probe animation. --frame draws the frame as a page: its fill and shaders,
without its outline and label.`)
    .action(async (target: string, options: ExportOptions) => {
      if (options.async && options.patch === "-") return error("--async runs elsewhere and cannot read this stdin; pass --patch as JSON or a Space file.");
      if (options.async) return runExportTask(boards, options);
      try {
        await cancellable(async (signal) => {
          const spec = parseRenderSpec(options, options.out as string);
          const spaceId = await resolveSpace(boards);
          const inputs = options.inputs ? await readSpaceText(spaceId, options.inputs) : undefined;
          const steps = inputs === undefined ? null : simulationSteps(inputs);
          let rendered: Rendered | null | undefined;
          if (steps) {
            if (options.animation) throw new Error("Simulate steps run on their own clock; drop --animation.");
            const { parseBoardSimulation } = await import("../board-simulation.js");
            const simulation = await simulateBoardRun(spaceId, target, {
              simulation: parseBoardSimulation(steps),
              leader: true,
              ...(spec.view ? { view: spec.view } : {}),
              ...(options.patch === undefined ? {} : { patch: options.patch }),
              timeoutMs: spec.options.timeoutMs ?? parseBoardTime("2m", "--timeout"),
            }, { spec, options }, signal);
            rendered = simulation.rendered;
            const errors = Object.entries(simulation.result.errors).map(([id, message]) => `${id}: ${message.split("\n")[0]}`);
            if (rendered) rendered.warnings.push(...errors, ...simulation.result.warnings);
            else if (errors.length) throw new Error(errors.join("\n"));
          } else {
            if (options.camera && !options.view && (!options.animation || !spec.times)) throw new Error("--camera needs --animation and --at, or --view.");
            rendered = await renderBoard(spaceId, target, spec, options, signal, inputs);
          }
          if (!rendered) return error("Nothing to export: the region contains no items.");
          if (jsonRequested(options)) return outJson(rendered.json);
          ok(`Exported ${rendered.message}`);
          for (const warning of rendered.warnings) console.log(`  ! ${warning}`);
        });
      } catch (cause) {
        handleHttp(cause);
      }
    });
}

function simulationSteps(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return value && typeof value === "object" && !Array.isArray(value) && "steps" in value ? value as Record<string, unknown> : null;
}

function simulationRender(spec: RenderSpec): BoardSimulationRender {
  return {
    ...(spec.times ? { times: spec.times } : {}),
    camera: spec.camera,
    scale: spec.options.scale,
    ...(spec.size ? { size: spec.size } : {}),
  };
}

function registerSimulateCommand(boards: Command): void {
  withJson(withRenderOptions(boards.command("simulate <board> [steps]")
    .description("Run a Board's scripts locally through input steps, and draw what the screen shows; nothing is saved")
    .option("-i, --input <file>", "Steps JSON; - for stdin")
    .option("-o, --out <file>", "Also draw the result: an image, %d frames over --at, or a video; the extension picks the format")
    .option("--mode <mode>", `Start in ${BOARD_SIMULATION_MODES.join(", ")}; ctx.env.mode follows it`)
    .option("--viewport <widthxheight>", `The screen the scripts see in ctx.view, ${BOARD_SIMULATION_VIEWPORT.width}x${BOARD_SIMULATION_VIEWPORT.height} by default`)
    .option("--pointer <pointer>", "fine (a mouse, by default) or coarse (touch: steps press with touch); sets ctx.env.pointer")
    .option("--follower", "Simulate an editor that does not write autonomous commits")
    .option("--timeout <time>", "Give up after this long and report what is still running", "2m"), "Draw the screen: the viewport, following the camera the scripts direct")
    .option("--no-screen", "Leave out the scripts' screen layers: HUDs and buttons"))
    .addHelpText("after", `
Steps are {"steps": [...]}, points in board coordinates, run on a virtual clock:
  {"wait": "500ms"}  {"tool": "draw"}  {"tap": [x, y]}  {"drag": [[x, y], ...], "pointerType": "pen"}
  {"pointer": "down", "at": [x, y]}  {"key": "Enter"}  {"select": ["id"]}
  {"input": "browser:devicemotion", "data": {...}}  {"inputs": "takes/flick.json"}
  {"peers": [{"name": "Ada", "at": [x, y], "pressed": true}]}
  {"broadcast": "burst", "to": "<script id>", "data": {...}, "from": "Ada"}
The file may also set "mode", "viewport" ("390x844") and "pointer"; flags override them,
and \`cohub boards export --inputs\` runs the same file.

Modes: edit starts with the select tool; play with the play tool, as an App visitor:
drags move unlocked items, empty space pans, script regions take every press, and keys
reach scripts that listen for them; view is read-only. A tool step switches between edit
and play ({"tool": "play"}, {"tool": "select"}); ctx.env.mode follows. The camera starts
fitted to the content and follows the camera scripts direct in play and view.
Scripts run only in the modes their \`modes\` allow.
Every source (motion, gamepad, microphone, camera, location) is on. An input step
delivers one browser event to the scripts listening, shaped as \`cohub boards schema
script\` describes; an inputs step replays a recording on the virtual clock.
A peers step sets the other viewers scripts see in ctx.peers; a broadcast step delivers
another viewer's ctx.broadcast() to a script. What the scripts broadcast is reported.

-o draws the end of the steps; with --at, frames at those simulated times (steps keep
running between them, and the clock runs on to the last). --camera draws the screen
rather than the whole Board; screen layers are drawn unless --no-screen.

Boards with scripts run in a headless Chrome, the engine of the Cohub app; shaders compile
there before the steps run, and their errors join the scripts' errors and stop the run.
Each tap and drag reports where it landed (a script's hit region, a selection handle,
an item, or empty board) and what took it (a script, move, resize, rotate, select box).
Scripts' console.log, warn and error lines print with their time (all of them in --json
"logs", up to 200 per script instance).

Examples:
  cohub boards simulate farm.board '{"steps":[{"wait":"2s"}]}' -o farm.png
  cohub boards simulate farm.board -i steps.json --json
  cohub boards simulate game.board -i steps.json --mode play --viewport 390x844 --pointer coarse --camera -o phone.png
  cohub boards simulate game.board -i steps.json --mode play --camera --at 0:6s --fps 24 -o take.mp4`)
    .action(async (target: string, inline: string | undefined, options: ExportOptions & { input?: string; follower?: boolean; mode?: string; viewport?: string; pointer?: string }) => {
      try {
        if (inline !== undefined && options.input !== undefined) throw new Error("Pass steps inline or with --input, not both.");
        const input = inline !== undefined
          ? parseBoardJsonObject(inline, "steps")
          : options.input !== undefined ? await readBoardJsonObject(options.input) : { steps: [] };
        const { parseBoardSimulation } = await import("../board-simulation.js");
        const simulation = parseBoardSimulation({
          ...input,
          ...(options.mode ? { mode: options.mode } : {}),
          ...(options.viewport ? { viewport: options.viewport } : {}),
          ...(options.pointer ? { pointer: options.pointer } : {}),
        });
        if (!options.out && (options.at || options.camera || options.size || options.sheet)) throw new Error("--at, --camera, --size and --sheet describe what -o draws; add -o.");
        const spec = options.out ? parseRenderSpec(options, options.out) : null;
        const view = options.view ? parseBoardView(options.view) : undefined;
        const spaceId = await resolveSpace(boards);
        const { result: run, rendered } = await cancellable((signal) => simulateBoardRun(spaceId, target, {
          simulation,
          leader: !options.follower,
          ...(view ? { view } : {}),
          ...(options.patch === undefined ? {} : { patch: options.patch }),
          timeoutMs: parseBoardTime(options.timeout ?? "2m", "--timeout"),
        }, spec ? { spec, options } : null, signal));
        const { drawn: _drawn, ...result } = run;
        if (jsonRequested(options)) return outJson({ ...result, ...rendered?.json, warnings: [...result.warnings, ...(rendered?.warnings ?? [])] });
        const changed = Object.keys((result.changes as { items?: object }).items ?? {}).length;
        ok(`Simulated ${formatBoardTime(result.time)}: ${result.commits} commit${result.commits === 1 ? "" : "s"}, ${changed} item${changed === 1 ? "" : "s"} changed (not saved)`);
        for (const press of result.presses) console.log(`  step ${press.step + 1}: ${describePress(press)}`);
        if (result.camera) console.log(`  camera: ${JSON.stringify(result.camera)}`);
        if (result.broadcasts.length) console.log(`  ${result.broadcasts.length} broadcast${result.broadcasts.length === 1 ? "" : "s"}: ${[...new Set(result.broadcasts.map(({ owner, type }) => `${owner} "${type}"`))].join(", ")}`);
        for (const { id, time, text } of result.logs.slice(0, SIMULATE_LOG_LINES)) console.log(printable(`  > ${formatBoardTime(time)} ${id}: ${text}`));
        if (result.logs.length > SIMULATE_LOG_LINES) console.log(`  > ${result.logs.length - SIMULATE_LOG_LINES} more lines in --json`);
        for (const [id, message] of Object.entries(result.errors)) console.log(`  ! ${id}: ${message.split("\n")[0]}`);
        for (const warning of result.warnings) console.log(`  ! ${warning}`);
        if (rendered) {
          console.log(`  Rendered ${rendered.message}`);
          for (const warning of rendered.warnings) console.log(`  ! ${warning}`);
        } else if (spec && rendered === null) console.log("  ! Nothing to render: the region contains no items.");
      } catch (cause) {
        handleHttp(cause);
      }
    });
}

function describePress({ down, taken }: { down: { on: string; owner?: string; target?: string; handle?: string; id?: string; type?: string; under?: string }; taken: string }): string {
  const where = down.on === "script" ? `script ${down.owner}/${down.target}`
    : down.on === "handle" ? `${down.handle} handle`
    : down.on === "item" ? `${down.type} ${down.id}`
    : `empty board${down.under ? ` over ${down.under}` : ""}`;
  return `pressed on ${where}, taken by ${taken}`;
}

function registerProfileCommand(boards: Command): void {
  withJson(boards.command("profile <board>")
    .description("Measure what a Board costs to draw, shader by shader, and say what to change")
    .option("--at <time>", "A moment of --animation, or a script time without one", "2s")
    .option("--animation <id>", "Animation --at refers to")
    .option("--frame <item-id>", "Profile one frame")
    .option("--items <ids>", "Profile comma-separated item ids")
    .option("--rect <rect>", "Profile a world rect as x,y,width,height")
    .option("--size <widthxheight>", "Fit the region into this many pixels, like a screen", "1600x900")
    .option("--frames <count>", "Frames to time per measurement", "5")
    .option("--rounds <count>", "Measurements per shader owner; reports their median and range", "3")
    .option("--budget <time>", "Time the measurements may take; past it, size and frames go down", "60s")
    .option("--no-images", "Draw placeholders instead of downloading images"))
    .addHelpText("after", `
Draws in a headless Chrome; without a GPU it uses software WebGL (reported as
"software"), so compare the numbers with each other rather than with a real display.
Scripts receive the profiled view as viewchange, as on a screen of --size, then run a
second of frames; each reports what an update and a draw cost in its worker.

Examples:
  cohub boards profile demo.board
  cohub boards profile demo.board --rect 0,0,1600,900 --at 8s --json`)
    .action(async (target: string, options: ExportOptions & { frames?: string; rounds?: string; budget?: string }) => {
      try {
        const { profileBoard } = await import("../board-profile.js");
        const profile = await profileBoard({
          spaceId: await resolveSpace(boards),
          target,
          time: parseBoardTime(options.at ?? "2s", "--at"),
          ...(options.animation ? { animation: options.animation } : {}),
          region: parseExportRegion(options),
          size: parseBoardSize(options.size ?? "1600x900", "--size"),
          frames: parseNumber(options.frames ?? "5", "--frames", { min: 3, max: 240, integer: true }),
          rounds: parseNumber(options.rounds ?? "3", "--rounds", { min: 1, max: 20, integer: true }),
          budgetMs: parseBoardTime(options.budget ?? "60s", "--budget"),
          withImages: options.images !== false,
        });
        if (jsonRequested(options)) return outJson(profile);
        const ms = (value: number) => `${value.toFixed(1)} ms`;
        ok(`${profile.width}×${profile.height} on ${profile.gpu} WebGL (${profile.renderer}): ${ms(profile.frame.p50)} a frame (p95 ${ms(profile.frame.p95)}), ${profile.items} items`);
        if (profile.reduced)
          console.log(`  ! ${profile.reduced.width}×${profile.reduced.height} × ${profile.reduced.frames} frames took ${ms(profile.reduced.frameMs)} a frame, past the budget; measured ${profile.width}×${profile.height} × ${profile.frames} frames instead.`);
        console.log(`  ${profile.rounds} round${profile.rounds === 1 ? "" : "s"} × ${profile.frames} frames in ${(profile.elapsedMs / 1000).toFixed(1)} s; owner cost is the median, with the range across rounds`);
        for (const owner of profile.owners) {
          const traits = [owner.filter !== "none" && `filter ${owner.filter}`, owner.sprites && `${owner.sprites} sprites`, owner.state && `state ${owner.state.width}×${owner.state.height}`].filter(Boolean);
          const range = profile.rounds > 1 ? ` (${owner.range[0].toFixed(0)}–${owner.range[1].toFixed(0)})` : "";
          console.log(`  ${owner.id.padEnd(24)} ${ms(owner.ms).padStart(9)}${range.padEnd(12)}${traits.length ? `  ${traits.join(", ")}` : ""}`);
        }
        for (const script of profile.scripts) {
          const drawn = script.width ? `, draw ${ms(script.draw.p50)} (p95 ${ms(script.draw.p95)}) at ${script.width}×${script.height}` : "";
          console.log(`  ${script.id.padEnd(24)} update ${ms(script.step.p50)} (p95 ${ms(script.step.p95)})${drawn}`);
        }
        for (const hint of profile.hints) console.log(`  ! ${hint}`);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards.command("browser-daemon", { hidden: true })
    .requiredOption("--browser <path>")
    .action(async (options: { browser: string }) => {
      const { serveBoardBrowser } = await import("../board-browser/daemon.js");
      await serveBoardBrowser(options.browser);
    });
}

// ─── Commands ────────────────────────────────────────────────────────────────

export function registerBoards(program: Command): Command {
  const boards = program
    .command("boards")
    .description("Read, write, animate and export Boards (by id or .board path)")
    .addHelpText("after", `
A Board is one JSON document: { board, items, animations }. A .board file points to one;
a copy of the file opens the same Board. .board paths are relative to the current directory
in the Space's workspace; paths inside the document, such as src, are from the Space root.
  look up    schema, examples, get
  write      create, apply (fields merge, arrays replace, null deletes)
  generate   preset, sequence, place, path print patches for apply
  check      inspect, export, simulate, profile
  present    frames, play, pause, resume, seek, next, stop, watch
  recover    history, diff
Times are milliseconds; 500ms, 12.5s and 2m also work on the command line.`);

  withJson(boards.command("create <path>")
    .description("Create a Board file, optionally with an initial document")
    .option("--title <title>", "Board title")
    .option("-i, --input <file>", "Initial document JSON; - for stdin")
    .option("--mutation-id <id>", "Stable id for safe retries"))
    .addHelpText("after", `
  cohub boards examples slides > slides.json
  cohub boards create slides.board -i slides.json`)
    .action(async (target: string, options: JsonOptions & { title?: string; input?: string; mutationId?: string }) => {
      try {
        const spaceId = await resolveSpace(boards);
        const path = await resolveSpacePath(spaceId, target);
        const read = options.input ? await readBoardJsonObject(options.input, BOARD_CREATE_INPUT_MAX_BYTES) : undefined;
        const document = read && await settleBoardPatch(spaceId, read, async () => ({}));
        const input: BoardCreateInput = {
          path,
          mutationId: options.mutationId ?? randomUUID(),
          ...(options.title ? { title: options.title } : {}),
          ...(document ? { document: document as BoardCreateInput["document"] } : {}),
        };
        const result = await createClient().space(spaceId).boards.create(input);
        if (jsonRequested(options)) return outJson({ path, id: result.id, title: result.title, version: result.version });
        ok(`Created ${path}`);
        table([{ path, id: result.id, title: result.title, version: result.version }], [
          { key: "path", label: "Path" },
          { key: "id", label: "ID" },
          { key: "title", label: "Title" },
          { key: "version", label: "Version" },
        ]);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards.command("get <board>")
    .description("Print the Board document as JSON")
    .option("--only <sections>", "board, items, animations, playback (comma-separated); the header and playback always print")
    .option("--items <ids>", "Only these items")
    .option("--within <frame-id>", "A frame and everything inside it")
    .option("--rect <rect>", "Items intersecting x,y,width,height")
    .option("--animations <ids>", "Only these animations")
    .option("--limit <n>", "Page size for items")
    .option("--cursor <cursor>", "Continue from a previous page's next")
    .option("--since <version>", "Only the changes after this version; the whole Board when they are unavailable")
    .option("--checkpoint <id>", "The Board as this checkpoint saved it")
    .addHelpText("after", `
  cohub boards get plan.board
  cohub boards get plan.board --within s2
  cohub boards get plan.board --only board
  cohub boards get plan.board --only playback
  cohub boards get plan.board --since 12
  cohub boards get plan.board --checkpoint <checkpoint-id>`)
    .action(async (target: string, options: { only?: string; items?: string; within?: string; rect?: string; animations?: string; limit?: string; cursor?: string; since?: string; checkpoint?: string }) => {
      try {
        const only = list(options.only);
        if (only?.some((section) => !BOARD_GET_SECTIONS.includes(section))) throw new Error(`--only takes ${BOARD_GET_SECTIONS.join(", ")}, or a combination.`);
        const sections = only ? new Set(only) : null;
        if (options.checkpoint) {
          const unsupported = (["rect", "limit", "cursor", "since"] as const).filter((name) => options[name] !== undefined);
          if (unsupported.length) throw new Error(`--checkpoint cannot be combined with ${unsupported.map((name) => `--${name}`).join(", ")}.`);
          const spaceId = await resolveSpace(boards);
          const saved = await createClient().space(spaceId).checkpoints(options.checkpoint).board(await boardTarget(spaceId, target));
          return outJson(selectCheckpointBoard(saved, { sections, items: list(options.items), within: options.within, animations: list(options.animations) }));
        }
        const input: BoardReadInput = {
          ...(only ? { only: only.filter((section): section is NonNullable<BoardReadInput["only"]>[number] => section === "items" || section === "animations") } : {}),
          ...(list(options.items) ? { items: list(options.items) } : {}),
          ...(options.within ? { within: options.within } : {}),
          ...(options.rect ? { rect: parseRect(options.rect) } : {}),
          ...(list(options.animations) ? { animations: list(options.animations) } : {}),
          ...(options.limit ? { limit: parseNumber(options.limit, "--limit", { min: 1, integer: true }) } : {}),
          ...(options.cursor ? { cursor: options.cursor } : {}),
          ...(options.since ? { since: parseNumber(options.since, "--since", { min: 0, integer: true }) } : {}),
        };
        const result = await (await boardClient(boards, target)).get(input);
        if (!sections) return outJson(result);
        outJson({
          id: result.id,
          title: result.title,
          version: result.version,
          updatedAt: result.updatedAt,
          playback: result.playback,
          ...(sections.has("board") ? { board: result.board } : {}),
          ...(sections.has("items") && result.items ? { items: result.items } : {}),
          ...(sections.has("animations") && result.animations ? { animations: result.animations } : {}),
          ...(result.next ? { next: result.next } : {}),
        });
      } catch (cause) {
        handleHttp(cause);
      }
    });

  withJson(boards.command("apply <board> [patch]")
    .description("Merge a patch into the Board: fields merge, null deletes")
    .option("-i, --input <file>", "Patch JSON; - for stdin")
    .option("--replace", "Make the document equal to the input instead of merging; a Board with items needs --base-version")
    .option("--cascade", "Also delete children and tracks of deleted items, and tracks of deleted Board scripts")
    .option("--dry-run", "Validate without writing")
    .option("--base-version <n>", "Fail if the Board moved past this version")
    .option("--mutation-id <id>", "Stable id; retries never apply twice"))
    .addHelpText("after", `
  cohub boards apply plan.board '{"items":{"t1":{"type":"text","props":{"text":"Hi","fontSize":48}}}}'
  cohub boards apply plan.board '{"items":{"t1":{"position":{"x":200}}}}'
  cohub boards apply plan.board '{"items":{"t1":null}}'
  cohub boards preset rise --targets a,b --animation intro | cohub boards apply plan.board -i -`)
    .action(async (target: string, inline: string | undefined, options: JsonOptions & { input?: string; replace?: boolean; cascade?: boolean; dryRun?: boolean; baseVersion?: string; mutationId?: string }) => {
      try {
        const spaceId = await resolveSpace(boards);
        const board = await boardClient(boards, target, spaceId);
        const read = await readPatch(inline, options.input, BOARD_TRANSACTION_INPUT_MAX_BYTES);
        let baseVersion = options.baseVersion === undefined ? undefined : parseNumber(options.baseVersion, "--base-version", { min: 0, integer: true });
        if (options.replace && !options.dryRun && baseVersion === undefined) {
          const current = await board.get({ only: ["items"], limit: 1 });
          if (Object.keys(current.items ?? {}).length)
            throw new Error(`--replace deletes everything the input leaves out of "${current.title ?? current.id}" (${current.id}, version ${current.version}). Pass --base-version ${current.version} to replace it.`);
          baseVersion = current.version;
        }
        const patch = await settleBoardPatch(spaceId, read, async (items) =>
          options.replace ? {} : board.get({ only: ["items"], items }).then((result) => result.items ?? {}, () => null));
        const result = await board.apply(patch, {
          ...(options.replace ? { replace: true } : {}),
          ...(options.cascade ? { cascade: true } : {}),
          ...(options.dryRun ? { dryRun: true } : {}),
          ...(baseVersion === undefined ? {} : { baseVersion }),
          ...(options.mutationId ? { mutationId: options.mutationId } : {}),
        });
        if (jsonRequested(options)) return outJson(result);
        showApplied(result);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  withJson(boards.command("history <board>")
    .description("List Board versions, or restore one")
    .option("--before <version>", "Versions older than this")
    .option("--limit <n>", "Number of versions", "20")
    .option("--restore <version>", "Return the Board to this version as a new write"))
    .addHelpText("after", `
  cohub boards history plan.board
  cohub boards history plan.board --restore 12`)
    .action(async (target: string, options: JsonOptions & { before?: string; limit?: string; restore?: string }) => {
      try {
        const board = await boardClient(boards, target);
        if (options.restore !== undefined) {
          const result = await board.restore(parseNumber(options.restore, "--restore", { min: 0, integer: true }));
          if (jsonRequested(options)) return outJson(result);
          return showApplied(result);
        }
        const page = await board.history({
          ...(options.before ? { before: parseNumber(options.before, "--before", { min: 1, integer: true }) } : {}),
          limit: parseNumber(options.limit ?? "20", "--limit", { min: 1, max: 500, integer: true }),
        });
        if (jsonRequested(options)) return outJson(page);
        table(page.transactions.map((transaction) => ({
          version: transaction.version,
          at: transaction.createdAt,
          actor: transaction.source?.via ?? transaction.actorId,
          items: Object.keys(transaction.after?.items ?? {}).length,
          animations: new Set([...Object.keys(transaction.after?.animations ?? {}), ...Object.keys(transaction.after?.tracks ?? {})]).size,
        })), [
          { key: "version", label: "Version" },
          { key: "at", label: "At" },
          { key: "actor", label: "By" },
          { key: "items", label: "Items" },
          { key: "animations", label: "Animations" },
        ]);
        if (page.nextBefore) console.log(`  More: --before ${page.nextBefore}`);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  withJson(boards.command("diff <board>")
    .description("List what changed between two versions, element by element")
    .requiredOption("--from <version>", "The version to compare from")
    .option("--to <version>", "The version to compare to; the latest by default"))
    .addHelpText("after", `
Before rewriting a Board with apply --replace, see what others changed since the version you read:
  cohub boards diff plan.board --from 41
  cohub boards diff plan.board --from 41 --to 44 --json`)
    .action(async (target: string, options: JsonOptions & { from: string; to?: string }) => {
      try {
        const board = await boardClient(boards, target);
        const result = await board.diff(
          parseNumber(options.from, "--from", { min: 0, integer: true }),
          options.to === undefined ? undefined : parseNumber(options.to, "--to", { min: 1, integer: true }),
        );
        if (jsonRequested(options)) return outJson(result);
        const by = new Map<string, number>();
        for (const { kind } of result.versions) by.set(kind, (by.get(kind) ?? 0) + 1);
        ok(`v${result.from} → v${result.to}: ${result.changes.length} element${result.changes.length === 1 ? "" : "s"} changed in ${result.versions.length} version${result.versions.length === 1 ? "" : "s"}${by.size ? ` (${[...by].map(([kind, count]) => `${count} by ${kind}`).join(", ")})` : ""}`);
        const show = (value: unknown) => {
          const text = value === undefined ? "∅" : JSON.stringify(value);
          return text.length > 60 ? `${text.slice(0, 57)}…` : text;
        };
        for (const change of result.changes) {
          const sign = change.change === "added" ? "+" : change.change === "removed" ? "-" : "~";
          const name = change.kind === "board" ? "board" : `${change.kind} ${change.id}${change.type ? ` (${change.type})` : ""}`;
          console.log(`  ${sign} ${name}`);
          for (const field of change.fields.slice(0, 12)) console.log(`      ${field.path}: ${show(field.from)} → ${show(field.to)}`);
          if (change.fields.length > 12) console.log(`      … ${change.fields.length - 12} more fields; --json lists them all`);
        }
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards.command("schema [target]")
    .description("Print JSON Schema for a part of a Board")
    .option("--field <path>", "Print one field, e.g. props.decoration or props.geometry")
    .addHelpText("after", `
Without a target: units, item types, colors and every animatable property.
With a target: its fields and what they mean; script also lists the module API.
Targets: ${BOARD_SCHEMA_TARGETS.join(", ")}
  cohub boards schema
  cohub boards schema frame --field props.decoration
  cohub boards schema script`)
    .action((target: string | undefined, options: { field?: string }) => {
      try {
        if (options.field && !target) throw new Error("--field needs a schema target, e.g. schema frame --field props.decoration.");
        if (!target) return outJson({ ...boardSchemaOverview(), presets: listBoardPresets() });
        const schema = boardJsonSchema(target);
        if (!schema) throw new Error(`Unknown target ${target}; expected ${BOARD_SCHEMA_TARGETS.join(", ")}.`);
        if (options.field) return outJson(boardSchemaField(schema.schema, options.field));
        outJson(target === "script" ? { ...schema, api: BOARD_SCRIPT_API } : schema);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards.command("preset <name>")
    .description("Print tracks for a preset motion as a patch for apply")
    .requiredOption("--targets <ids>", "Comma-separated item ids")
    .option("--animation <id>", "Wrap the tracks in this animation; omit to get bare tracks")
    .option("--at <time>", "Start of the first target", "0")
    .option("--stagger <time>", "Delay added per target", "0")
    .option("--duration <time>", "Length of each target's motion")
    .option("--ease <ease>", "CSS easing, e.g. ease-out or cubic-bezier(.2,.8,.2,1)")
    .addHelpText("after", `
Presets: ${BOARD_PRESET_NAMES.join(", ")}
  cohub boards preset rise --targets a,b,c --animation intro --stagger 120ms | cohub boards apply plan.board -i -
  cohub boards preset float --targets ship | jq -c '{animations:{idle:.}}' | cohub boards apply plan.board -i -`)
    .action((name: string, options: { targets: string; animation?: string; at: string; stagger: string; duration?: string; ease?: string }) => {
      try {
        if (!isBoardPresetName(name)) throw new Error(`Unknown preset ${name}; expected ${BOARD_PRESET_NAMES.join(", ")}.`);
        const targets = list(options.targets);
        if (!targets) throw new Error("--targets needs at least one item id.");
        const tracks = boardPresetTracks(name, {
          targets,
          at: parseBoardTime(options.at, "--at"),
          stagger: parseBoardTime(options.stagger, "--stagger"),
          ...(options.duration ? { duration: parseBoardTime(options.duration, "--duration") } : {}),
          ...(options.ease ? { ease: options.ease } : {}),
        });
        outJson(options.animation ? { animations: { [options.animation]: { tracks } } } : { tracks });
      } catch (cause) {
        handleHttp(cause);
      }
    });

  registerBoardExampleCommands(boards);
  registerExportCommand(boards);
  registerSimulateCommand(boards);
  registerProfileCommand(boards);
  registerBoardAuthoringCommands(boards);
  registerPlaybackCommands(boards);

  withJson(boards.command("watch <board>")
    .description("Stream Board changes and playback as they happen"))
    .action(async (target: string, options: JsonOptions) => {
      try {
        const spaceId = await resolveSpace(boards);
        const client = createRealtimeClient();
        const board = await client.space(spaceId).boards.open(await boardTarget(spaceId, target));
        const boardId = board.id;
        if (!jsonRequested(options)) process.stderr.write(`Watching Board ${boardId}…\n`);
        const offConnection = client.onConnection((state) => {
          if (jsonRequested(options)) process.stdout.write(`${JSON.stringify({ type: "connection", ...state })}\n`);
          else process.stderr.write(`${state.state}${state.state === "reconnecting" && state.attempt ? ` (attempt ${state.attempt})` : ""}\n`);
        });
        const offBoard = board.subscribe({
          event(event) {
            if (jsonRequested(options)) {
              process.stdout.write(`${JSON.stringify(event)}\n`);
              return;
            }
            if (event.type === "board.changed") {
              const { changed } = event.payload;
              process.stdout.write(`version ${event.payload.version}  ${[changed.board ? "board" : "", ...changed.items, ...changed.animations].filter(Boolean).join(", ")}\n`);
            } else if (event.type === "board.playback.changed") {
              const { playback } = event.payload;
              process.stdout.write(playback ? `${playback.status}  ${playback.animationId}  ${formatBoardTime(Math.round(playback.position))}\n` : "stopped\n");
            }
          },
        });
        process.once("SIGINT", () => {
          offBoard();
          offConnection();
          process.exit(0);
        });
      } catch (cause) {
        handleHttp(cause);
      }
    });

  return boards;
}

const PREROLL_HELP = `Hold the first frame until every watching screen has loaded it, at most this long (default and limit ${BOARD_PLAYBACK_PREROLL_MAX_MS / 1000}s)`;

function preroll(value: string | true | undefined): { preroll?: number } {
  if (!value) return {};
  const ms = value === true ? BOARD_PLAYBACK_PREROLL_MAX_MS : parseBoardTime(value, "--preroll");
  if (ms > BOARD_PLAYBACK_PREROLL_MAX_MS) throw new Error(`--preroll is at most ${BOARD_PLAYBACK_PREROLL_MAX_MS / 1000}s.`);
  return { preroll: ms };
}

async function withRealtimeBoard<T>(boards: Command, target: string, use: (board: BoardClient) => Promise<T>): Promise<T> {
  const spaceId = await resolveSpace(boards);
  const client = createRealtimeClient();
  try {
    return await use(await client.space(spaceId).boards.open(await boardTarget(spaceId, target)));
  } finally {
    await client.disconnect().catch(() => undefined);
  }
}

function showViewers(viewers: BoardViewer[]): void {
  if (!viewers.length) {
    ok("Nobody is watching");
    return;
  }
  table(
    viewers.map(({ actorName, connectionId, playback }) => ({
      viewer: printable(actorName.replace(/\s+/g, " ")) || connectionId.slice(0, 8),
      playback: !playback ? "-" : playback.ready ? "ready" : `loading ${playback.pending}`,
      camera: !playback ? "-" : playback.following ? "follows" : "away",
      sound: !playback ? "-" : [playback.muted ? "muted" : "on", playback.late ? `${formatBoardTime(playback.late)} late` : ""].filter(Boolean).join(", "),
      page: playback?.hidden ? "hidden" : "shown",
    })),
    [
      { key: "viewer", label: "Viewer" },
      { key: "playback", label: "Playback" },
      { key: "camera", label: "Camera" },
      { key: "sound", label: "Sound" },
      { key: "page", label: "Page" },
    ],
  );
}

function registerPlaybackCommands(boards: Command): void {
  const run = async (
    target: string,
    options: JsonOptions & { preroll?: string | true },
    command: (board: BoardClient, roll: { preroll?: number }) => Promise<BoardPlaybackSnapshot | null>,
  ) => {
    try {
      const roll = preroll(options.preroll);
      const playback = roll.preroll
        ? await withRealtimeBoard(boards, target, (board) => command(board, roll))
        : await command(await boardClient(boards, target), roll);
      if (jsonRequested(options)) return outJson({ playback });
      showPlayback(playback);
    } catch (cause) {
      handleHttp(cause);
    }
  };

  withJson(boards.command("play <board> <animation>")
    .description("Play an animation for everyone viewing the Board")
    .option("--at <time>", "Start position, e.g. 2.5s")
    .option("--speed <factor>", "Playback speed, up to 4")
    .option("--seed <seed>", "Seed for procedural effects")
    .option("--preroll [max]", PREROLL_HELP))
    .addHelpText("after", `
  cohub boards play plan.board lecture
  cohub boards play plan.board lecture --at 2.5s --speed 1.5
  cohub boards play plan.board reveal --preroll`)
    .action((target: string, animation: string, options: JsonOptions & { at?: string; speed?: string; seed?: string; preroll?: string | true }) =>
      run(target, options, (board, roll) => board.play(animation, {
        ...(options.at ? { position: parseBoardTime(options.at, "--at") } : {}),
        ...(options.speed ? { timeScale: parseNumber(options.speed, "--speed", { min: Number.EPSILON, max: 4 }) } : {}),
        ...(options.seed ? { seed: options.seed } : {}),
        ...roll,
      })));

  withJson(boards.command("pause <board>").description("Pause playback")).action((target: string, options: JsonOptions) => run(target, options, (board) => board.pause()));
  withJson(boards.command("resume <board>").description("Resume paused playback")).action((target: string, options: JsonOptions) => run(target, options, (board) => board.resume()));
  withJson(boards.command("seek <board> <time>").description("Move the playhead, e.g. 12.5s").option("--preroll [max]", PREROLL_HELP))
    .action((target: string, time: string, options: JsonOptions & { preroll?: string | true }) =>
      run(target, options, (board, roll) => board.seek(parseBoardTime(time), roll)));
  withJson(boards.command("next <board>").description("Continue past the marker a presentation holds at")).action((target: string, options: JsonOptions) => run(target, options, (board) => board.next()));
  withJson(boards.command("stop <board>").description("Stop playback")).action((target: string, options: JsonOptions) => run(target, options, (board) => board.stop()));

  withJson(boards.command("viewers <board>").description("List the screens on the Board and how each plays the shared playback"))
    .addHelpText("after", `
Listens for about 2.5s. Playback shows whether a screen has loaded what is in view and the
next second of sound; Sound shows if it is muted and how much of a voice's start it lost.
  cohub boards play plan.board reveal --preroll && cohub boards viewers plan.board`)
    .action(async (target: string, options: JsonOptions) => {
      try {
        const viewers = await withRealtimeBoard(boards, target, (board) => board.viewers());
        if (jsonRequested(options)) return outJson({ viewers });
        showViewers(viewers);
      } catch (cause) {
        handleHttp(cause);
      }
    });
}
