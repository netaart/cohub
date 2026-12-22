import type {
  BoardDepth,
  BoardItem,
  BoardPatch,
  BoardScript,
  BoardScriptMode,
  BoardVec2,
} from "@cohub/protocol";
import type { BoardCameraOverride } from "./animation.js";

export type BoardScriptCamera = BoardCameraOverride;

export type BoardScriptView = {
  camera: { x: number; y: number; zoom: number; pitch?: number; bearing?: number };
  width: number;
  height: number;
  safeRect: { x: number; y: number; width: number; height: number };
};

export type BoardScriptAnchor = {
  item: string;
  point?: BoardVec2;
};

export type BoardScriptSceneOptions = {
  space?: "world" | "screen";
  anchor?: BoardScriptAnchor;
  shot?: boolean;
};

export type BoardScriptEvent = {
  type: string;
  target?: string;
  relatedTarget?: string;
  relatedOwner?: string;
  point?: BoardVec2;
  pointerId?: number;
  pointerType?: string;
  buttons?: number;
  key?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  data?: unknown;
  depth?: number;
  peer?: BoardScriptPeerInfo | null;
  remote?: boolean;
};

export type BoardScriptPeerInfo = { id: string; actorId: string; name: string; color: string };

export type BoardScriptPeer = BoardScriptPeerInfo & {
  point: BoardVec2 | null;
  pointerType: "mouse" | "pen" | "touch" | null;
  pressed: boolean;
};

export type BoardScriptChangeSource = "user" | "script" | "remote";

export type BoardScriptTool = "select" | "hand" | "text" | "shape" | "draw" | "arrow" | "frame";

export type BoardScriptGesture = {
  id: string;
  tool: "draw" | "shape" | "frame" | "arrow";
  phase: "start" | "update" | "end" | "cancel";
  points: BoardVec2[];
  item?: string;
};

export const BOARD_SCRIPT_SENSES = ["motion", "gamepad", "microphone", "camera", "location"] as const;
export type BoardScriptSense = (typeof BOARD_SCRIPT_SENSES)[number];
export type BoardScriptSenseState = "on" | "ask" | "denied" | "unavailable";

export type BoardScriptEnv = {
  mode: BoardScriptMode;
  pointer: "fine" | "coarse";
  orientation: "portrait" | "landscape";
  angle: number;
  reducedMotion: boolean;
  locale: string | null;
  senses: Record<BoardScriptSense, BoardScriptSenseState>;
  ready: boolean;
};

type Xyz = { x: number | null; y: number | null; z: number | null };

export type BoardScriptBrowserEvents = {
  "browser:devicemotion": {
    acceleration: Xyz | null;
    accelerationIncludingGravity: Xyz | null;
    rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null;
    interval: number;
    t: number;
  };
  "browser:deviceorientation": BoardScriptDeviceOrientation;
  "browser:deviceorientationabsolute": BoardScriptDeviceOrientation;
  "browser:gamepads": {
    pads: Array<{
      index: number;
      id: string;
      mapping: string;
      connected: boolean;
      timestamp: number;
      buttons: Array<{ pressed: boolean; touched: boolean; value: number }>;
      axes: number[];
    }>;
  };
  "browser:position": {
    coords: {
      latitude: number;
      longitude: number;
      accuracy: number;
      altitude: number | null;
      altitudeAccuracy: number | null;
      heading: number | null;
      speed: number | null;
    };
    timestamp: number;
  };
  "browser:audio": { samples: Float32Array; sampleRate: number; t: number };
  "browser:video": { frame: ImageBitmap; width: number; height: number; t: number };
};

export type BoardScriptDeviceOrientation = {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  absolute: boolean;
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
  t: number;
};

export type BoardScriptBrowserEvent = keyof BoardScriptBrowserEvents;

export type BoardScriptHostEvents = BoardScriptBrowserEvents & {
  viewchange: BoardScriptView;
  envchange: BoardScriptEnv;
  selectionchange: { ids: string[]; total: number };
  transformend: { ids: string[]; operation: "move" | "resize" | "rotate" | "arrow"; cancelled: boolean };
  change: { added: string[]; changed: string[]; removed: string[]; source: BoardScriptChangeSource };
  gesture: BoardScriptGesture;
  peerschange: BoardScriptPeer[];
  "model:loaded": { id: string };
};

export type BoardScriptEventOf<Type extends string> = BoardScriptEvent & {
  type: Type;
} & (Type extends keyof BoardScriptHostEvents ? { data: BoardScriptHostEvents[Type] } : unknown);

export type BoardScriptFrame = {
  t: number;
  dt: number;
  width: number;
  height: number;
  seed: string;
  params: BoardScript["params"];
  state: Record<string, unknown>;
};

export type BoardScriptItemPatch = Partial<
  Pick<BoardItem, "position" | "scale" | "rotation" | "opacity" | "style" | "z">
> & {
  size?: { width?: number; height?: number };
  props?: Record<string, unknown>;
  depth?: Partial<Omit<BoardDepth, "tilt" | "bend">> & { tilt?: Partial<BoardDepth["tilt"]>; bend?: Partial<BoardDepth["bend"]> };
};
export type BoardScriptHit = ({
  x: number;
  y: number;
  width: number;
  height: number;
} | { target: "self" } | { item: string }) & {
  label?: string;
  cursor?: string;
  tools?: BoardScriptTool[];
  over?: boolean;
};
export type BoardScriptSnapshot = {
  state: Record<string, unknown>;
  time: number;
  random: number;
  configuration?: string;
  effects?: Pick<BoardScriptOutput, "patches" | "world" | "screen" | "anchor" | "shot" | "hits" | "uniforms" | "passes" | "camera">;
};
export type BoardScriptParameter = {
  type: "number" | "boolean" | "string" | "color";
  label?: string;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
};

export type BoardScriptOutput = {
  parameters?: Record<string, BoardScriptParameter>;
  patches: Record<string, Record<string, unknown>>;
  camera?: BoardScriptCamera;
  world: Record<string, unknown>;
  screen: Record<string, unknown>;
  anchor?: BoardScriptAnchor;
  shot?: boolean;
  hits: Record<string, BoardScriptHit>;
  listens: string[];
  animated: boolean;
  draws?: boolean;
  updating?: boolean;
  frameRate?: number;
  pixelated?: boolean;
  shader?: BoardShader;
  bend?: { glsl: string };
  uniforms?: BoardShaderUniformValues;
  passes?: BoardShaderPassStates;
  version: number;
  sceneVersion?: number;
};

export type BoardScriptTextInput = {
  text: string;
  fontSize?: number;
  fontWeight?: number;
  font?: string;
  lineHeight?: number;
  width?: number;
};

export type BoardScriptPreload = { src: string; width?: number; height?: number };

export type BoardScriptContext = {
  readonly self: {
    readonly id: string;
    readonly base: BoardItem | null;
    present(patch: BoardScriptItemPatch | null): void;
  };
  readonly params: BoardScript["params"];
  readonly targets: Readonly<Record<string, string>>;
  emit(target: string, type: string, data?: unknown): Promise<void>;
  broadcast(type: string, data?: unknown): Promise<void>;
  readonly peers: readonly BoardScriptPeer[];
  readonly items: Readonly<Record<string, BoardItem>>;
  readonly state: Record<string, unknown>;
  readonly frame: BoardScriptFrame;
  readonly view: BoardScriptView | null;
  readonly env: BoardScriptEnv;
  random(): number;
  on<Type extends string>(type: Type, handler: (event: BoardScriptEventOf<Type>) => void): () => void;
  onFrame(handler: (frame: BoardScriptFrame) => void): () => void;
  onDispose(handler: () => void): void;
  invalidate(): void;
  get(id: string): BoardItem | undefined;
  present(id: "camera", patch: BoardScriptCamera | null): void;
  present(id: string, patch: BoardScriptItemPatch | null): void;
  scene(
    items: Record<string, unknown>,
    options?: BoardScriptSceneOptions,
  ): void;
  hitRegions(hits: Record<string, BoardScriptHit>): void;
  commit(patch: BoardPatch): Promise<boolean>;
  layoutText(text: BoardScriptTextInput): Promise<{ width: number; height: number }>;
  preload(images: readonly (string | BoardScriptPreload)[]): Promise<{ loaded: number; failed: number }>;
  uniforms(values: BoardShaderUniformValues): void;
  passes(states: BoardShaderPassStates): void;
  capabilities: {
    has(name: string): boolean;
    call(name: string, input?: unknown): Promise<unknown>;
  };
};

export type BoardScriptModule = {
  parameters?: Record<string, BoardScriptParameter>;
  default?:
    | ((context: BoardScriptContext) => void)
    | ((context: BoardScriptContext) => () => void);
  draw?: (context: CanvasRenderingContext2D, frame: BoardScriptFrame) => void;
  shader?: BoardShader;
  bend?: { glsl: string };
  animated?: boolean;
  frameRate?: number;
  pixelated?: boolean;
};

export const BOARD_SHADER_LAYERS = ["below", "above", "filter"] as const;
export const BOARD_SHADER_BLENDS = ["normal", "add", "screen", "multiply"] as const;
export const BOARD_SHADER_UNIFORM_TYPES = ["float", "vec2", "vec3", "vec4", "int"] as const;

export type BoardShaderPass = {
  glsl: string;
  sprites?: number;
  texel?: number;
  blend?: (typeof BOARD_SHADER_BLENDS)[number];
  layer?: (typeof BOARD_SHADER_LAYERS)[number];
  name?: string;
  enabled?: boolean;
};

export type BoardShader = {
  layer?: (typeof BOARD_SHADER_LAYERS)[number];
  surfaces?: boolean;
  uniforms?: Record<string, string>;
  state?: {
    width: number;
    height: number;
    glsl: string;
    precision?: "byte" | "half";
    bounds?: { x: number; y: number; width: number; height: number };
  };
  passes: BoardShaderPass[];
};

export type BoardShaderUniformValues = Record<string, number | readonly number[]>;
export type BoardShaderPassStates = Record<string, boolean>;
