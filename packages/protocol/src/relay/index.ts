/**
 * Wire protocol between the Cohub relay and a machine's sandboxd. One WebSocket per machine
 * carries every peer stream (HTTP requests and bridged WebSockets) for the Spaces it serves.
 * The frame shapes follow alma-relay protocol 3 (MIT); see docs/relay.md.
 */

export const RELAY_PROTOCOL = 1;
export const RELAY_AUDIENCE = "cohub-relay";
/** Audience of the tokens the relay signs when it reports a machine's state to the API. */
export const RELAY_CALLBACK_AUDIENCE = "cohub-relay-callback";
/** Machines and the relay authenticate to the API in their own headers, never as a user's Bearer. */
export const MACHINE_CREDENTIAL_HEADER = "x-machine-credential";
export const RELAY_CALLBACK_HEADER = "x-relay-token";
/** On a run's output stream: `running`, or `ended` when the run had ended as the stream began. */
export const MACHINE_RUN_STATE_HEADER = "x-cohub-run-state";

export const RELAY_BINARY = {
  responseChunk: 1,
  requestBody: 2,
  socketBinary: 3,
  socketText: 4,
} as const;
export type RelayBinaryKind = (typeof RELAY_BINARY)[keyof typeof RELAY_BINARY];

/** Bytes of one stream the machine may send before the relay acknowledges them. */
export const RELAY_STREAM_WINDOW = 1024 * 1024;
/** Bytes of one request body the relay sends ahead of the machine's `hack`s. */
export const RELAY_BODY_WINDOW = 4 * 1024 * 1024;
/** Largest payload of one binary frame. */
export const RELAY_SLICE = 256 * 1024;
export const RELAY_MAX_ID_BYTES = 255;

export const RELAY_CLOSE = {
  replaced: 4000,
  unauthorized: 4401,
  revoked: 4403,
} as const;

/** The subprotocols of a live screen: its own, and one that carries the token after this prefix. */
export const DISPLAY_LIVE_PROTOCOL = "cohub-display";
export const DISPLAY_LIVE_TOKEN = "cohub-token.";

/**
 * `folders:read` lists the folders a machine allows, and `runs:read` reads a run's output; they belong
 * to a token for the machine, not a Space.
 */
export const RELAY_SCOPES = ["preview:space", "ports:public", "files:read", "files:write", "session", "display:read", "display:input", "folders:read", "folders:browse", "settings:write", "runs:read", "transfer:read", "transfer:write"] as const;
export type RelayScope = (typeof RELAY_SCOPES)[number];

export type RelayMachineClaims = {
  aud: typeof RELAY_AUDIENCE;
  kind: "machine";
  sub: string;
  /** The sandboxd process holding this token; only the current instance's runs orders count. */
  instance?: string;
  exp: number;
};

export type RelayPeerClaims = {
  aud: typeof RELAY_AUDIENCE;
  kind: "peer";
  /** Who the peer acts for: a user id, or `agent` for the Cohub Harness. */
  sub: string;
  mid: string;
  /** The Space the token opens; empty for the machine itself. */
  space: string;
  scope: RelayScope[];
  /** Binds a file link to one path and, for reads, to the file version it was issued for. */
  path?: string;
  version?: string;
  /** Binds a `runs:read` token to one run. */
  run?: string;
  exp: number;
};

/**
 * What the API can ask of a machine's connection: `evict` ends it for good, `reconnect` makes the
 * machine dial again, `sync` makes it refetch its Spaces, `runs` makes it fetch what to run or stop.
 */
export type RelayControlAction = "evict" | "reconnect" | "sync" | "runs";

/** The API asking the relay to act on a machine's connection. */
export type RelayControlClaims = {
  aud: typeof RELAY_AUDIENCE;
  kind: "control";
  sub: string;
  exp: number;
};

export type RelayPin = { path: string; version?: string };

/** Carries a machine Space's preview token from the API to the relay on the preview host. Its presence keeps the API from redirecting again. */
export const PREVIEW_RELAY_PARAM = "__cohub_relay";
export type PreviewTarget = { space: string; binding: string };
export type RelayPreviewClaims = {
  aud: typeof RELAY_AUDIENCE;
  kind: "preview";
  sub: string;
  mid: string;
  host: string;
  target: PreviewTarget;
  exp: number;
};

export type RelayClaims = RelayMachineClaims | RelayPeerClaims | RelayControlClaims | RelayPreviewClaims;

/** What a machine reports about each Space it was asked to serve, under the binding it serves. */
export type RelayServing = { spaceId: string; error?: string; binding?: string }[];

/** A watcher batch of one Space (`fs.changed`, `ports.changed`), sent on to the API. */
export type RelayEvent = { space: string; type: string; payload: unknown };

export type RelayHeaders = Record<string, string | string[]>;

export type RelayFrame =
  | { t: "registered"; proto: number; window: number }
  | { t: "sync" }
  | { t: "runs" }
  | { t: "serving"; spaces: RelayServing }
  | { t: "events"; events: RelayEvent[] }
  | { t: "hreq"; id: string; space: string; scope: RelayScope[]; method: string; path: string; headers: Record<string, string>; stream?: true; pin?: RelayPin }
  | { t: "hreqend"; id: string }
  | { t: "hack"; id: string; n: number }
  | { t: "hres"; id: string; status: number; headers: RelayHeaders }
  | { t: "hend"; id: string }
  | { t: "herr"; id: string; message: string }
  | { t: "hcancel"; id: string }
  | { t: "ack"; id: string; n: number }
  /** With an empty `space` it opens a WebSocket to one of the machine's ports, and `headers` are the browser's. */
  | { t: "wopen"; id: string; space: string; scope: RelayScope[]; path: string; headers?: Record<string, string> }
  | { t: "wopened"; id: string; protocol?: string }
  | { t: "werr"; id: string; message: string }
  | { t: "wclose"; id: string; code?: number; reason?: string };

export type RelayBinaryFrame = { kind: RelayBinaryKind; id: string; payload: Uint8Array };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeRelayBinaryFrame(kind: RelayBinaryKind, id: string, payload: Uint8Array): Uint8Array {
  const idBytes = encoder.encode(id);
  if (idBytes.byteLength === 0 || idBytes.byteLength > RELAY_MAX_ID_BYTES) throw new Error(`Relay stream id must be 1-${RELAY_MAX_ID_BYTES} bytes`);
  const frame = new Uint8Array(2 + idBytes.byteLength + payload.byteLength);
  frame[0] = kind;
  frame[1] = idBytes.byteLength;
  frame.set(idBytes, 2);
  frame.set(payload, 2 + idBytes.byteLength);
  return frame;
}

export function decodeRelayBinaryFrame(frame: Uint8Array): RelayBinaryFrame | null {
  if (frame.byteLength < 2) return null;
  const kind = (frame[0] ?? 0) as RelayBinaryKind;
  if (kind < RELAY_BINARY.responseChunk || kind > RELAY_BINARY.socketText) return null;
  const idLength = frame[1] ?? 0;
  if (idLength === 0 || frame.byteLength < 2 + idLength) return null;
  return {
    kind,
    id: decoder.decode(frame.subarray(2, 2 + idLength)),
    payload: frame.subarray(2 + idLength),
  };
}

export function parseRelayFrame(text: string): RelayFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || typeof (value as { t?: unknown }).t !== "string") return null;
  return value as RelayFrame;
}

export function relayScopesAllow(scopes: readonly string[], scope: RelayScope): boolean {
  return scopes.includes(scope);
}
