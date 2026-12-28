import * as z from "zod";

const unit = z.number().min(0).max(1);

export const DISPLAY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export const displayIdSchema = z.string().regex(DISPLAY_ID_PATTERN);
export const DISPLAY_WINDOW_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
export const displayWindowIdSchema = z.string().regex(DISPLAY_WINDOW_ID_PATTERN);

export const DISPLAYS_MAX = 16;
export const DISPLAY_NAME_MAX = 200;
export const DISPLAY_DIMENSION_MAX = 16_384;

export const DISPLAY_SYSTEM_ACTIONS = ["back", "home", "recents", "notifications", "quickSettings", "lock"] as const;
export type DisplaySystemAction = (typeof DISPLAY_SYSTEM_ACTIONS)[number];
export const DISPLAY_PERMISSIONS = ["screenRecording", "accessibility", "phoneControl"] as const;
export type DisplayPermission = (typeof DISPLAY_PERMISSIONS)[number];
export const DISPLAY_PLATFORMS = ["macos", "windows", "linux", "android"] as const;
export type DisplayPlatform = (typeof DISPLAY_PLATFORMS)[number];
export const DISPLAY_POINTER_ACTIONS = ["down", "move", "up", "cancel"] as const;
export const DISPLAY_KEY_ACTIONS = ["down", "up", "press"] as const;
export const DISPLAY_BUTTONS = ["primary", "secondary", "middle"] as const;
export const DISPLAY_KINDS = ["screen", "agent"] as const;
export type DisplayKind = (typeof DISPLAY_KINDS)[number];
/** What gives way when the link is slow: sharp keeps the resolution, smooth the frame rate. */
export const DISPLAY_QUALITIES = ["auto", "sharp", "smooth"] as const;
export type DisplayQuality = (typeof DISPLAY_QUALITIES)[number];

/** What the machine's pointer looks like; a viewer draws the same shape at its own pointer. */
export const DISPLAY_CURSOR_SHAPES = [
  "default",
  "text",
  "pointer",
  "grab",
  "grabbing",
  "move",
  "crosshair",
  "wait",
  "progress",
  "notAllowed",
  "ewResize",
  "nsResize",
  "nwseResize",
  "neswResize",
  "help",
] as const;
export type DisplayCursorShape = (typeof DISPLAY_CURSOR_SHAPES)[number];

export const DISPLAY_CLIPBOARD_MAX = 64 * 1024;

const knownNames = <T extends string>(names: readonly T[], max: number) =>
  z
    .array(z.string().max(32))
    .max(max)
    .transform((values) => values.filter((value): value is T => (names as readonly string[]).includes(value)));

const knownName = <T extends string>(names: readonly T[]) =>
  z
    .string()
    .max(32)
    .transform((value): T | undefined => ((names as readonly string[]).includes(value) ? (value as T) : undefined));

export const displayViewerSchema = z.object({
  userId: z.string().min(1).max(64),
  control: z.boolean().optional(),
});
export type DisplayViewer = z.infer<typeof displayViewerSchema>;

export const DISPLAY_LABEL_MAX = 120;

export const displayActivitySchema = z.object({
  sessionId: z.string().min(1).max(64).optional(),
  turnId: z.string().min(1).max(64).optional(),
  label: z.string().max(DISPLAY_LABEL_MAX).optional(),
});
export type DisplayActivity = z.infer<typeof displayActivitySchema>;

export const displayHandoverInfoSchema = z.object({
  reason: z.string().max(DISPLAY_LABEL_MAX),
  sessionId: z.string().min(1).max(64).optional(),
  turnId: z.string().min(1).max(64).optional(),
});
export type DisplayHandoverInfo = z.infer<typeof displayHandoverInfoSchema>;

export const DISPLAY_RECORDING_ID_PATTERN = /^[0-9A-Za-z_-]{1,64}$/;

export const displayRecorderSchema = z.object({
  userId: z.string().min(1).max(64).optional(),
  sessionId: z.string().min(1).max(64).optional(),
  turnId: z.string().min(1).max(64).optional(),
});
export type DisplayRecorder = z.infer<typeof displayRecorderSchema>;

export const displayRecordingSchema = z.object({
  id: z.string().regex(DISPLAY_RECORDING_ID_PATTERN).optional(),
  since: z.number().int().min(0).optional(),
  paused: z.boolean().optional(),
  auto: z.boolean().optional(),
});
export type DisplayRecording = z.infer<typeof displayRecordingSchema>;

export const displayInfoSchema = z.object({
  id: displayIdSchema,
  name: z.string().max(DISPLAY_NAME_MAX),
  width: z.number().int().min(0).max(DISPLAY_DIMENSION_MAX),
  height: z.number().int().min(0).max(DISPLAY_DIMENSION_MAX),
  stream: z.boolean(),
  capture: z.boolean(),
  input: z.boolean(),
  system: knownNames(DISPLAY_SYSTEM_ACTIONS, 16).optional(),
  desktop: z.boolean().optional(),
  platform: knownName(DISPLAY_PLATFORMS).optional(),
  tree: z.boolean().optional(),
  focus: z.boolean().optional(),
  needs: knownNames(DISPLAY_PERMISSIONS, 8).optional(),
  kind: knownName(DISPLAY_KINDS).optional(),
  apps: z.boolean().optional(),
  changes: z.boolean().optional(),
  viewers: z.array(displayViewerSchema).max(16).optional(),
  activity: displayActivitySchema.optional(),
  held: z.boolean().optional(),
  handover: displayHandoverInfoSchema.optional(),
  recording: displayRecordingSchema.optional(),
  record: z.boolean().optional(),
  windows: z.boolean().optional(),
  quality: z.boolean().optional(),
  /** Keeps the pointer out of the picture and reports its shape instead. */
  pointer: z.boolean().optional(),
  /** Reads and sets the machine's clipboard. */
  clipboard: z.boolean().optional(),
});
export type DisplayInfo = z.infer<typeof displayInfoSchema>;

export const displayFocusSchema = z.object({
  bounds: z.tuple([unit, unit, unit, unit]),
  password: z.boolean().optional(),
});
export type DisplayFocus = z.infer<typeof displayFocusSchema>;

export const displaysSnapshotSchema = z.object({
  displays: z.array(displayInfoSchema).max(DISPLAYS_MAX),
});
export type DisplaysSnapshot = z.infer<typeof displaysSnapshotSchema>;

export type DisplayVirtualState = "available" | "running";
export type DisplayList = { displays: DisplayInfo[]; virtual?: DisplayVirtualState };

export const DISPLAY_VIRTUAL_SIZE_PATTERN = /^\d{3,4}x\d{3,4}$/;
export const displayVirtualStartSchema = z.object({
  size: z.string().regex(DISPLAY_VIRTUAL_SIZE_PATTERN).optional(),
});
export type DisplayVirtualStart = z.infer<typeof displayVirtualStartSchema>;

export const DISPLAY_ELEMENT_ROLES = [
  "window", "dialog", "group", "list", "listItem", "text", "heading", "image", "button", "link",
  "textField", "checkbox", "radio", "switch", "slider", "tab", "menu", "menuItem", "web", "other",
] as const;
export type DisplayElementRole = (typeof DISPLAY_ELEMENT_ROLES)[number];
export const DISPLAY_ELEMENT_STATES = ["focused", "selected", "checked", "disabled", "editable", "password", "scrollable", "expanded"] as const;
export type DisplayElementState = (typeof DISPLAY_ELEMENT_STATES)[number];
export const DISPLAY_ELEMENT_ACTIONS = ["click", "longPress", "focus", "setText", "scrollForward", "scrollBackward"] as const;
export type DisplayElementAction = (typeof DISPLAY_ELEMENT_ACTIONS)[number];

export const DISPLAY_ELEMENT_REF_PATTERN = /^e\d{1,9}\.\d{1,5}$/;
export const DISPLAY_TREE_DEFAULT_ELEMENTS = 300;
export const DISPLAY_TREE_MAX_ELEMENTS = 1_000;
export const DISPLAY_TREE_MAX_DEPTH = 64;
export const DISPLAY_ELEMENT_TEXT_MAX = 500;

export const displayElementSchema = z.object({
  ref: z.string().regex(DISPLAY_ELEMENT_REF_PATTERN),
  depth: z.number().int().min(0).max(DISPLAY_TREE_MAX_DEPTH),
  role: z
    .string()
    .max(32)
    .transform((role): DisplayElementRole => ((DISPLAY_ELEMENT_ROLES as readonly string[]).includes(role) ? (role as DisplayElementRole) : "other")),
  name: z.string().max(DISPLAY_ELEMENT_TEXT_MAX).optional(),
  value: z.string().max(DISPLAY_ELEMENT_TEXT_MAX).optional(),
  bounds: z.tuple([unit, unit, unit, unit]),
  states: knownNames(DISPLAY_ELEMENT_STATES, 16).optional(),
  actions: knownNames(DISPLAY_ELEMENT_ACTIONS, 16).optional(),
});
export type DisplayElement = z.infer<typeof displayElementSchema>;

export const displayTreeParamsSchema = z.object({
  maxElements: z.number().int().min(1).max(DISPLAY_TREE_MAX_ELEMENTS).optional(),
  compact: z.boolean().optional(),
  window: displayWindowIdSchema.optional(),
});
export type DisplayTreeParams = z.infer<typeof displayTreeParamsSchema>;

export const displayTreeSchema = z.object({
  app: z.string().max(255).optional(),
  width: z.number().int().min(0).max(DISPLAY_DIMENSION_MAX),
  height: z.number().int().min(0).max(DISPLAY_DIMENSION_MAX),
  elements: z.array(displayElementSchema).max(DISPLAY_TREE_MAX_ELEMENTS),
  truncated: z.boolean().optional(),
});
export type DisplayTree = z.infer<typeof displayTreeSchema>;

export const DISPLAY_INPUT_MAX_EVENTS = 512;
export const DISPLAY_INPUT_MAX_TEXT = 4_096;
export const DISPLAY_INPUT_MAX_KEY = 64;
export const DISPLAY_INPUT_MAX_SCHEDULE_MS = 60_000;
export const DISPLAY_SCROLL_MAX = 10;

const delta = z.number().min(-DISPLAY_SCROLL_MAX).max(DISPLAY_SCROLL_MAX);
const at = z.number().int().min(0).max(DISPLAY_INPUT_MAX_SCHEDULE_MS).optional();

export const displayInputEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pointer"),
    action: z.enum(DISPLAY_POINTER_ACTIONS),
    x: unit,
    y: unit,
    button: z.enum(DISPLAY_BUTTONS).optional(),
    t: at,
  }),
  z.object({
    type: z.literal("scroll"),
    x: unit,
    y: unit,
    dx: delta.optional(),
    dy: delta.optional(),
    t: at,
  }),
  z.object({
    type: z.literal("key"),
    action: z.enum(DISPLAY_KEY_ACTIONS),
    key: z.string().min(1).max(DISPLAY_INPUT_MAX_KEY),
    t: at,
  }),
  z.object({
    type: z.literal("text"),
    text: z.string().min(1).max(DISPLAY_INPUT_MAX_TEXT),
    t: at,
  }),
  z.object({
    type: z.literal("system"),
    action: z.enum(DISPLAY_SYSTEM_ACTIONS),
    t: at,
  }),
  z.object({
    type: z.literal("element"),
    ref: z.string().regex(DISPLAY_ELEMENT_REF_PATTERN),
    action: z.enum(DISPLAY_ELEMENT_ACTIONS),
    text: z.string().max(DISPLAY_INPUT_MAX_TEXT).optional(),
    t: at,
  }),
]);
export type DisplayInputEvent = z.infer<typeof displayInputEventSchema>;

export const displayInputBatchSchema = z
  .object({
    events: z.array(displayInputEventSchema).min(1).max(DISPLAY_INPUT_MAX_EVENTS),
  })
  .superRefine(({ events }, ctx) => {
    let last = 0;
    events.forEach((event, index) => {
      if (event.type === "scroll" && !event.dx && !event.dy) {
        ctx.addIssue({ code: "custom", path: ["events", index], message: "scroll needs dx or dy" });
      }
      if (event.type === "element" && (event.action === "setText") !== (event.text !== undefined)) {
        ctx.addIssue({ code: "custom", path: ["events", index, "text"], message: "text goes with setText only" });
      }
      if (event.t === undefined) return;
      if (event.t < last) ctx.addIssue({ code: "custom", path: ["events", index, "t"], message: "t must ascend" });
      last = event.t;
    });
  });
export type DisplayInputBatch = z.infer<typeof displayInputBatchSchema>;

export const DISPLAY_CAPTURE_DEFAULT_MAX_SIZE = 1_920;

export const displayCaptureParamsSchema = z.object({
  format: z.enum(["jpeg", "png"]).optional(),
  quality: z.number().int().min(1).max(100).optional(),
  maxSize: z.number().int().min(1).max(DISPLAY_DIMENSION_MAX).optional(),
  window: displayWindowIdSchema.optional(),
});
export type DisplayCaptureParams = z.infer<typeof displayCaptureParamsSchema>;

export type DisplayCapture = {
  mimeType: "image/jpeg" | "image/png";
  data: string;
  width: number;
  height: number;
};

export const DISPLAY_SESSION_OFFER_MAX = 64 * 1024;

export const displaySessionRequestSchema = z.object({
  offer: z.string().min(1).max(DISPLAY_SESSION_OFFER_MAX),
  control: z.boolean().optional(),
});
export type DisplaySessionRequest = z.infer<typeof displaySessionRequestSchema>;

export type DisplaySession = {
  sessionId: string;
  answer: string;
};

export const DISPLAY_CONTROL_CHANNEL = "control";
export const DISPLAY_INPUT_CHANNEL = "input";
export const DISPLAY_PING_INTERVAL_MS = 5_000;

export const DISPLAY_SESSION_CLOSE_REASONS = [
  "closed",
  "display_ended",
  "connect_timeout",
  "idle",
  "failed",
  "expired",
  "shutdown",
] as const;
export type DisplaySessionCloseReason = (typeof DISPLAY_SESSION_CLOSE_REASONS)[number];

export const DISPLAY_POINTER_KINDS = ["move", "click", "type", "scroll"] as const;
export type DisplayPointerKind = (typeof DISPLAY_POINTER_KINDS)[number];

export type DisplayAgentPointer = {
  sessionId?: string;
  x: number;
  y: number;
  kind: DisplayPointerKind;
  seq: number;
};

export type DisplayCursor = { userId: string; x: number; y: number };

export type DisplayScreenCursor = {
  x: number;
  y: number;
  shape: DisplayCursorShape;
  visible: boolean;
};

export type DisplayClipboard = { text: string };

export const DISPLAY_CURSOR_INTERVAL_MS = 33;

export type DisplayControlMessage =
  | {
      type: "ready";
      display: DisplayInfo;
      control: boolean;
      focus?: DisplayFocus;
      cursor?: DisplayScreenCursor;
      clipboard?: DisplayClipboard;
    }
  | { type: "display"; display: DisplayInfo }
  | { type: "focus"; focus?: DisplayFocus }
  | { type: "agent"; pointer?: DisplayAgentPointer }
  | { type: "cursors"; cursors: DisplayCursor[] }
  | { type: "screenCursor"; cursor?: DisplayScreenCursor }
  | { type: "clipboard"; clipboard?: DisplayClipboard }
  | { type: "pong"; id: number }
  | { type: "closed"; reason: DisplaySessionCloseReason | (string & {}) }
  | { type: "error"; code: string; message: string };

export type DisplayViewerMessage =
  | { type: "ping"; id: number }
  | { type: "keyframe" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "quality"; quality: DisplayQuality }
  | { type: "cursor"; x?: number; y?: number }
  | { type: "clipboard"; clipboard: DisplayClipboard };

export const DISPLAY_WINDOWS_MAX = 200;

export const displayWindowSchema = z.object({
  id: displayWindowIdSchema,
  app: z.string().max(255).optional(),
  title: z.string().max(DISPLAY_ELEMENT_TEXT_MAX).optional(),
  bounds: z.tuple([unit, unit, unit, unit]),
  focused: z.boolean().optional(),
});
export type DisplayWindow = z.infer<typeof displayWindowSchema>;
export type DisplayWindows = { windows: DisplayWindow[] };

export function normalizeDisplayPoint(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const unit = (value: number, extent: number) => Math.min(1, Math.max(0, extent > 1 ? value / (extent - 1) : 0));
  return { x: unit(x, width), y: unit(y, height) };
}

export function splitDisplayText(text: string, max = DISPLAY_INPUT_MAX_TEXT): string[] {
  const pieces: string[] = [];
  let piece = "";
  for (const char of text) {
    if (piece.length + char.length > max) {
      pieces.push(piece);
      piece = "";
    }
    piece += char;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

export type DisplayErrorResponse = {
  status: 400 | 404 | 409 | 429 | 501 | 503 | 504;
  code: string;
  message: string;
};

const DISPLAY_RPC_ERRORS: Record<string, Pick<DisplayErrorResponse, "status" | "code">> = {
  BAD_REQUEST: { status: 400, code: "invalid_request" },
  NOT_FOUND: { status: 404, code: "display_not_found" },
  UNAVAILABLE: { status: 409, code: "display_unavailable" },
  PREEMPTED: { status: 409, code: "display_preempted" },
  BUSY: { status: 429, code: "display_busy" },
  UNSUPPORTED_METHOD: { status: 501, code: "display_unsupported" },
  TIMEOUT: { status: 504, code: "display_timeout" },
};

export function displayRpcError(rpcErrorCode: string, message: string): DisplayErrorResponse | null {
  const mapped = DISPLAY_RPC_ERRORS[rpcErrorCode];
  if (!mapped) return null;
  return {
    ...mapped,
    message: mapped.code === "display_unsupported" ? "This machine runs an older sandbox: restart the sandbox, or update the Cohub runtime." : message,
  };
}
