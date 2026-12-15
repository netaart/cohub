import type { Command } from "commander";
import { createClient } from "../client.js";
import { handleHttp, json, jsonRequested } from "../output.js";
import { resolveSpace, resolveSpacePath } from "../space.js";

export function registerBlender(program: Command) {
  const blender = program.command("blender").description("GPU rendering for Blender projects in a Space");
  blender.command("render <scene>")
    .description("Queue a Cycles GPU render in the selected Space; returns a task ID")
    .option("--frame <number>", "Render one frame as PNG (default 1)")
    .option("--frames <first-last>", "Render an inclusive frame range as silent MP4")
    .option("--samples <number>", "Override the scene's Cycles samples")
    .option("--asset <path>", "Include a referenced Space file (repeatable)", (v: string, paths: string[]) => [...paths, v], [])
    .option("-o, --output <path>", "New Space file; parent directory must exist")
    .option("--request-id <uuid>", "Reuse this ID when retrying a submission")
    .option("--json", "Output as JSON")
    .action(async (scene: string, opts: { frame?: string; frames?: string; samples?: string; asset: string[]; output?: string; requestId?: string; json?: boolean }) => {
      try {
        if (opts.frame !== undefined && opts.frames !== undefined) throw new Error("Choose --frame or --frames");
        const range = opts.frames?.match(/^(\d+)-(\d+)$/);
        if (opts.frames !== undefined && !range) throw new Error("Use --frames FIRST-LAST");
        const spaceId = await resolveSpace(blender);
        const path = (file: string) => resolveSpacePath(spaceId, file);
        const result = await createClient().tasks.renderBlender(spaceId, {
          scene: await path(scene),
          assets: await Promise.all(opts.asset.map(path)),
          first: Number(range?.[1] ?? opts.frame ?? 1),
          last: range ? Number(range[2]) : undefined,
          samples: opts.samples === undefined ? undefined : Number(opts.samples),
          output: opts.output === undefined ? undefined : await path(opts.output),
        }, opts.requestId);
        if (jsonRequested(opts)) return json(result);
        console.log(`Blender task: ${result.taskRunId}\ncohub tasks get ${result.taskRunId} --json`);
      } catch (error) {
        handleHttp(error);
      }
    });
}
