import * as z from "zod";

export const BLENDER_RENDER = "blender.render";

const path = z.string().min(1).max(512).refine((value) =>
  !/[\\\p{Cc}:]/u.test(value) && value.split("/").every((part) =>
    part && !part.startsWith(".") && part.trim() === part && part.length <= 200),
  "Use a relative Space path without hidden directories or traversal",
);
const frame = z.number().int().min(0).max(1_048_574);

export const blenderRenderSchema = z.object({
  scene: path.refine((name) => name.endsWith(".blend"), "Expected a .blend file"),
  assets: z.array(path).max(256).default([]),
  first: frame.default(1),
  last: frame.optional(),
  samples: z.number().int().min(1).max(4096).optional(),
  output: path.refine((name) => /\.(png|mp4)$/.test(name), "Expected a .png or .mp4 destination").optional(),
}).strict().superRefine(({ scene, assets, first, last, output }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (last !== undefined && (last <= first || last - first >= 2400)) fail("Specify 2 to 2400 ascending frames");
  if (output && !output.endsWith(last === undefined ? ".png" : ".mp4")) fail("Use PNG for a frame or MP4 for an animation");
  const names = [scene, ...assets].sort();
  if (new Set(names).size !== names.length || (output && names.includes(output))) fail("Input and output paths must be distinct");
});

export type BlenderRenderInput = z.input<typeof blenderRenderSchema>;
export type BlenderRenderSpec = z.output<typeof blenderRenderSchema>;
