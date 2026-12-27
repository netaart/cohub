import type { Command } from "commander";
import {
  type BoardChapter,
  type BoardRegionDirection,
  type BoardVec2,
  boardFrameRegions,
  boardPathTrack,
  boardPlacePatch,
  boardRegionStep,
  boardSequencePatch,
  buildBoardScene,
  createBoardAnimationSampler,
} from "@neta-art/cohub/board";
import type { BoardTimelineCheck } from "@neta-art/cohub/board/render";
import { readBoardJsonObject } from "../../board-command-support.js";
import { loadBoardDocument, loadPatchedBoardDocument } from "../../board-document.js";
import { settleBoardMediaDurations } from "../../board-media.js";
import { formatBoardTime, parseBoardTime, parseBoardTimes } from "../../board-time.js";
import { handleHttp, json as outJson, jsonRequested, table } from "../../output.js";
import { resolveSpace } from "../../space.js";

const DIRECTIONS: readonly BoardRegionDirection[] = ["left", "right", "up", "down"];

function printTimelineCheck(animation: string, { from, to, frames, findings, omitted }: BoardTimelineCheck) {
  const total = findings.length + omitted;
  console.log(`${animation} · ${formatBoardTime(from)}–${formatBoardTime(to)} · ${frames} frames · ${total ? `${total} finding${total === 1 ? "" : "s"}` : "no findings"}`);
  if (!total) return;
  const time = (ms: number) => formatBoardTime(Math.round(ms / 10) * 10);
  table(findings.map(({ code, item, start, end, detail }) => ({ code, item, time: end > start ? `${time(start)}–${time(end)}` : time(start), detail })), [
    { key: "code", label: "Finding" },
    { key: "item", label: "Item" },
    { key: "time", label: "Time" },
    { key: "detail", label: "Detail" },
  ]);
  if (omitted) console.log(`  ${omitted} more; narrow with --from, --to or --items.`);
}

export function registerBoardAuthoringCommands(boards: Command) {
  boards
    .command("inspect <board>")
    .description("Check a whole animation for visible faults, or measure items; changes nothing")
    .option("--animation <id>", "Check this animation frame by frame; with --at, measure items at those times")
    .option("--at <times>", "Measure at a time, comma-separated times, or start:end:step (up to 100 samples)")
    .option("--from <time>", "Start the check here")
    .option("--to <time>", "End the check here")
    .option("--items <ids>", "Limit the check or measurements to comma-separated item ids")
    .option("--patch <patch>", "Inspect the Board as if this patch were applied: JSON, a file, or - for stdin; saves nothing")
    .option("--view <widthxheight>", "Screen lifted items are measured on, looking straight at each (default: 1600x900)")
    .option("--json", "Output as JSON")
    .addHelpText("after", `
With --animation alone, plays all of it without drawing and lists what a viewer would
notice, each with its time: text resting across the edge of the shot, jumps no keyframe
asks for, a track that snaps when it takes over from another, loops that do not close,
fast flashing, overlapping or clipped text and low contrast. Steps, hard cuts and camera
cuts are taken as meant. Findings are hints; what scripts and shaders draw is not checked.
Without --animation, measures the static document. Measurements always print JSON.
Bounds use world units with x/y at the top left; worldBounds includes rotation.
Items lifted with depth add depth: the root carrying them, the face that shows,
how much larger they look, and seenBounds, the area of the Board they cover as seen.
Measurements leave out camera cropping.
  cohub boards inspect lesson.board --animation lecture
  cohub boards inspect lesson.board --animation lecture --at 1s,5s --items title`)
    .action(async (target: string, options: { animation?: string; at?: string; from?: string; to?: string; items?: string; patch?: string; view?: string; json?: boolean }) => {
      try {
        const view = options.view ? parseBoardViewSize(options.view) : undefined;
        const check = Boolean(options.animation && options.at === undefined);
        if (!check && (options.from || options.to)) throw new Error("--from and --to bound the check of an --animation; drop --at, or use --at start:end:step.");
        const range = { ...(options.from ? { from: parseBoardTime(options.from, "--from") } : {}), ...(options.to ? { to: parseBoardTime(options.to, "--to") } : {}) };
        const spaceId = await resolveSpace(boards);
        const document = await loadPatchedBoardDocument(spaceId, target, options.patch);
        const times = parseBoardTimes(options.at ?? "0", "--at", 100);
        const sampler = options.animation ? createBoardAnimationSampler(document, options.animation) : null;
        const [{ resolveBundledFonts }, { checkBoardTimeline, createNodeBoardRenderer, inspectBoardItems }] = await Promise.all([
          import("../../board-export.js"),
          import("../../board-kernel.js"),
        ]);
        const renderer = await createNodeBoardRenderer({ fonts: resolveBundledFonts() });
        try {
          const ids = options.items ? new Set(options.items.split(",").map((id) => id.trim())) : null;
          if (check) {
            const animation = options.animation as string;
            const result = checkBoardTimeline(document, animation, { ...range, ...(ids ? { items: ids } : {}) });
            const coverage = "Native items and camera tracks; excludes what scripts and shaders draw or move.";
            if (jsonRequested(options)) return outJson({ mode: "check", animation, coverage, ...result });
            return printTimelineCheck(animation, result);
          }
          outJson({
            mode: sampler ? "animation" : "static",
            animation: options.animation ?? null,
            coverage: "Native layout in world coordinates; excludes camera cropping and script-drawn content.",
            samples: times.map((time) => ({
              time,
              ...inspectBoardItems(sampler?.at(time).scene ?? buildBoardScene(document), ids ?? undefined, { view, board: document.board }),
            })),
          });
        } finally {
          renderer.destroy();
        }
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards
    .command("frames <board>")
    .description("List the frames viewers step through, in order, and where each arrow leads")
    .option("--json", "Output as JSON")
    .addHelpText("after", `
Order follows placement: rows top to bottom, each left to right. Move a frame to
change where it falls. A plain (decoration: none) frame with a label is a page;
without one, the frames inside it count. Frames inside pages do not. Left and right continue in reading order past a row's end.
Viewers step with N, the arrow keys and swipes; #focus=<frame>&present presents.`)
    .action(async (target: string, options: { json?: boolean }) => {
      try {
        const { document } = await loadBoardDocument(await resolveSpace(boards), target);
        const regions = boardFrameRegions(buildBoardScene(document));
        const frames = regions.map((region, index) => ({
          index: index + 1,
          id: region.id,
          label: region.label ?? null,
          rect: region.rect,
          ...Object.fromEntries(DIRECTIONS.map((direction) => [direction, boardRegionStep(regions, region, direction)?.id ?? null])),
        }));
        if (jsonRequested(options)) return outJson({ frames });
        table(frames, [
          { key: "index", label: "#" },
          { key: "id", label: "ID" },
          { key: "label", label: "Label", format: (value) => (value as string | null) ?? "" },
          ...DIRECTIONS.map((direction) => ({ key: direction, label: direction[0]?.toUpperCase() + direction.slice(1), format: (value: unknown) => (value as string | null) ?? "–" })),
        ]);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards
    .command("sequence <board>")
    .description("Compile chapters to an apply-ready animation patch; does not write")
    .requiredOption("-i, --input <file>", "JSON with a chapters array; use - for stdin")
    .requiredOption("--animation <id>", "Parent animation id; recompiling replaces its tracks")
    .addHelpText("after", `
Chapters are animations written from time 0, played in order:
  {"chapters": [{"animation": "intro", "frame": "s1", "pause": true}, {"animation": "proof", "frame": "s2", "gap": 500}]}
frame shows only that frame during its chapter and focuses the camera on it; gap waits
before the chapter; pause holds at its end until next; label names its marker.
Regenerate after changing a chapter. The parent animation is rebuilt each time, dropping
tracks added to it; put camera moves in the chapters, which keep theirs.
  cohub boards sequence plan.board --animation lecture -i chapters.json | cohub boards apply plan.board -i -`)
    .action(async (target: string, options: { input: string; animation: string }) => {
      try {
        const input = await readBoardJsonObject(options.input);
        if (
          !Array.isArray(input.chapters) ||
          input.chapters.some(
            (chapter) => !chapter || typeof chapter !== "object" || typeof chapter.animation !== "string",
          )
        )
          throw new Error("Input needs a chapters array with animation IDs.");
        const { document } = await loadBoardDocument(await resolveSpace(boards), target);
        outJson(boardSequencePatch(document, options.animation, input.chapters as BoardChapter[]));
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards
    .command("place <board>")
    .description("Put items or animations on a timeline as clips; prints a patch for apply, does not write")
    .requiredOption("--animation <id>", "Animation to place them in; created when missing")
    .requiredOption("--targets <ids>", "Comma-separated item or animation ids, laid end to end")
    .option("--at <time>", "Where the first one starts", "0")
    .option("--duration <time>", "Length of each; defaults to what is left of the media or animation, else 3s")
    .option("--from <time>", "Where media or an animation starts playing in its own time", "0")
    .option("--rate <number>", "Playback speed of media and animations", "1")
    .option("--together", "Start them all at --at instead of one after another")
    .addHelpText("after", `
Each target is shown only during its clip (a visible track); video, audio and
animations also play (a props.time or time track), and sound in exports while
their time moves forward. Placing a target that is already on the timeline moves it.
  cohub boards place cut.board --animation cut --targets intro,talk,outro | cohub boards apply cut.board -i -
  cohub boards place cut.board --animation cut --targets music --at 0 --duration 30s --from 12s`)
    .action(async (target: string, options: { animation: string; targets: string; at: string; duration?: string; from: string; rate: string; together?: boolean }) => {
      try {
        const targets = options.targets.split(",").map((id) => id.trim()).filter(Boolean);
        if (!targets.length) throw new Error("--targets needs at least one id.");
        const rate = Number(options.rate);
        if (!Number.isFinite(rate) || rate <= 0) throw new Error("--rate must be a positive number.");
        const spaceId = await resolveSpace(boards);
        const { document: loaded } = await loadBoardDocument(spaceId, target);
        const durations = options.duration ? {} : await settleBoardMediaDurations(spaceId, loaded, targets);
        const document = { ...loaded, items: { ...loaded.items, ...durations } };
        const patch = boardPlacePatch(document, options.animation, targets, {
          at: parseBoardTime(options.at, "--at"),
          from: parseBoardTime(options.from, "--from"),
          rate,
          ...(options.duration ? { duration: parseBoardTime(options.duration, "--duration") } : {}),
          together: options.together,
        });
        const items = Object.fromEntries(Object.entries(durations).map(([id, item]) => [id, { props: { snapshot: { durationMs: (item.props as { snapshot?: { durationMs?: number } }).snapshot?.durationMs } } }]));
        outJson(Object.keys(items).length ? { ...patch, items } : patch);
      } catch (cause) {
        handleHttp(cause);
      }
    });

  boards
    .command("path <target>")
    .description("Sample a polyline into a position track; does not write")
    .requiredOption("-i, --input <file>", "JSON with points, duration (ms), optional at, samples and orient")
    .addHelpText("after", `
orient turns the target along the path.
  echo '{"points":[{"x":0,"y":0},{"x":400,"y":120},{"x":800,"y":0}],"duration":2000,"orient":true}' | cohub boards path ship -i -`)
    .action(async (target: string, options: { input: string }) => {
      try {
        const input = await readBoardJsonObject(options.input);
        if (!Array.isArray(input.points) || input.points.some((point) => !point || typeof point !== "object"))
          throw new Error("Input needs a points array.");
        if (typeof input.duration !== "number") throw new Error("Input needs duration in milliseconds.");
        if (input.orient !== undefined && typeof input.orient !== "boolean") throw new Error("orient must be boolean.");
        outJson(
          boardPathTrack(target, input.points as BoardVec2[], {
            duration: input.duration,
            ...(input.at === undefined ? {} : { at: Number(input.at) }),
            ...(input.samples === undefined ? {} : { samples: Number(input.samples) }),
            orient: input.orient as boolean | undefined,
          }),
        );
      } catch (cause) {
        handleHttp(cause);
      }
    });
}

function parseBoardViewSize(value: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(value.trim());
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!match || !(width > 0 && height > 0 && width <= 16384 && height <= 16384)) throw new Error("--view takes widthxheight in pixels, e.g. 1600x900.");
  return { width, height };
}
