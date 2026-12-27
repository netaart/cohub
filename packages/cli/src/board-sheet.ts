import type { SKRSContext2D } from "@napi-rs/canvas";
import type { BoardExportFrame } from "./board-export.js";
import { formatBoardTime } from "./board-time.js";

export const BOARD_SHEET_MAX_FRAMES = 64;
const WIDTH = 1920;
const GAP = 12;
const LABEL = 28;

export type BoardSheet = {
  add(frame: Pick<BoardExportFrame, "bytes" | "width" | "height" | "time">): Promise<void>;
  encode(format: "png" | "jpeg" | "webp", quality?: number): { bytes: Uint8Array; width: number; height: number };
};

export async function createBoardSheet(count: number): Promise<BoardSheet> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  let context: SKRSContext2D | null = null;
  let columns = 1;
  let tile = { width: 0, height: 0 };
  let index = 0;
  return {
    async add(frame) {
      if (!context) {
        columns = Math.max(1, Math.min(count, Math.ceil(Math.sqrt((count * frame.height * 1.6) / frame.width))));
        const width = Math.min(frame.width, Math.floor((WIDTH - GAP * (columns + 1)) / columns));
        tile = { width, height: Math.max(1, Math.round((width * frame.height) / frame.width)) };
        const rows = Math.ceil(count / columns);
        context = createCanvas(GAP + columns * (tile.width + GAP), rows * (tile.height + LABEL) + GAP).getContext("2d");
        context.fillStyle = "#1b1d1f";
        context.fillRect(0, 0, context.canvas.width, context.canvas.height);
        context.font = "16px 'Geist Mono Variable', monospace";
        context.textBaseline = "middle";
      }
      const x = GAP + (index % columns) * (tile.width + GAP);
      const y = Math.floor(index / columns) * (tile.height + LABEL);
      context.fillStyle = "#e9ebee";
      context.fillText(frame.time === null ? String(index + 1) : formatBoardTime(frame.time), x, y + LABEL / 2 + 1);
      const scale = Math.min(tile.width / frame.width, tile.height / frame.height);
      context.drawImage(await loadImage(frame.bytes), x, y + LABEL, frame.width * scale, frame.height * scale);
      index++;
    },
    encode(format, quality = 0.92) {
      if (!context) throw new Error("The sheet has no frames.");
      const { canvas } = context;
      const bytes = format === "png" ? canvas.toBuffer("image/png") : format === "jpeg" ? canvas.toBuffer("image/jpeg", Math.round(quality * 100)) : canvas.toBuffer("image/webp", Math.round(quality * 100));
      return { bytes, width: canvas.width, height: canvas.height };
    },
  };
}
