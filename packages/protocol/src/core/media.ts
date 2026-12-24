// OSS-backed hosts keep OSS processing: cold video frames take ~0.2s there against 1–3s on Cloudflare.

export type MediaFit = "cover" | "contain" | "width";
export type MediaSize = { width: number; height: number };
export type MediaSource = { url: string; type: "image" | "video" };

export type MediaHost = {
  transform: "oss" | "cloudflare";
  metaHeaders?: boolean;
};

const MEDIA_HOSTS: ReadonlyMap<string, MediaHost> = new Map([
  ["router-files.neta.art", { transform: "oss", metaHeaders: true }],
  ["oss.talesofai.com", { transform: "oss" }],
  ["public.cohub.live", { transform: "oss", metaHeaders: true }],
  ["public.cohub.run", { transform: "oss" }],
  ["sessions.cohub.live", { transform: "oss", metaHeaders: true }],
  ["works.cohub.live", { transform: "oss", metaHeaders: true }],
  ["works.cohub.run", { transform: "oss" }],
  ["cca.neta.art", { transform: "cloudflare" }],
  ["static.neta.art", { transform: "cloudflare" }],
  ["pages-r2.neta.art", { transform: "cloudflare" }],
]);

const parseHttpsUrl = (url: string) => {
  if (!/^https:\/\//i.test(url)) return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export function mediaHost(url: string): MediaHost | undefined {
  const parsed = parseHttpsUrl(url);
  return parsed ? MEDIA_HOSTS.get(parsed.hostname) : undefined;
}

/** Fixed variant edges keep CDN cache hits high; pick one with `mediaVariantSize`. */
export const MEDIA_VARIANT_SIZES = [192, 384, 768, 1536] as const;
export const MEDIA_VARIANT_MAX = 1536;
export type MediaVariantSize = (typeof MEDIA_VARIANT_SIZES)[number];

/** Smallest variant covering `pixels` device pixels, capped at the largest. */
export function mediaVariantSize(pixels: number): MediaVariantSize {
  return MEDIA_VARIANT_SIZES.find((size) => size >= pixels) ?? MEDIA_VARIANT_MAX;
}

const VARIANT_QUALITY = 82;
const FRAME_GUESS_MAX = 768;

type Frame = { edge: number; fit: MediaFit; natural?: MediaSize | null; aspect?: number | null };

type ImageFormat = "auto" | "webp";

type Adapter = {
  image: (url: string, edge: number, fit: MediaFit, quality: number, format: ImageFormat) => string | null;
  frame: (url: string, frame: Frame) => string | null;
  sizeFrame: (url: string) => string | null;
  frameLimit: number;
  fitsFrames: boolean;
  imageInfoUrl: (url: string) => string | null;
  readImageInfo: (body: unknown) => MediaInfo;
  source: (url: string) => MediaSource | null;
};

function fitted(natural: MediaSize, edge: number, fit: MediaFit): MediaSize {
  const bound = fit === "cover" ? Math.min(natural.width, natural.height) : fit === "width" ? natural.width : Math.max(natural.width, natural.height);
  const scale = Math.min(1, edge / bound);
  return { width: Math.max(1, Math.round(natural.width * scale)), height: Math.max(1, Math.round(natural.height * scale)) };
}

const guessedBox = (edge: number, fit: MediaFit) => (fit === "cover" ? edge * 2 : edge);

const aspectSize = (aspect: number, edge: number): MediaSize =>
  aspect >= 1 ? { width: edge, height: edge / aspect } : { width: edge * aspect, height: edge };

const OSS_PROCESS_PATTERN = /[?&]x-oss-process=/;

/** Append an OSS process to `url`, keeping its query and hash. */
export function ossProcessUrl(url: string, process: string): string {
  if (/^(data|blob):/i.test(url) || OSS_PROCESS_PATTERN.test(url)) return url;
  const hashIndex = url.indexOf("#");
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : "";
  return `${base}${base.includes("?") ? "&" : "?"}x-oss-process=${process}${hash}`;
}

const ossProcess = (url: string, process: string) => (OSS_PROCESS_PATTERN.test(url) ? null : ossProcessUrl(url, process));

const OSS_RESIZE: Record<MediaFit, (edge: number) => string> = {
  cover: (edge) => `m_mfit,w_${edge},h_${edge}`,
  contain: (edge) => `m_lfit,w_${edge},h_${edge}`,
  width: (edge) => `w_${edge}`,
};

const oss: Adapter = {
  fitsFrames: false,
  image: (url, edge, fit, quality) => ossProcess(url, `image/resize,${OSS_RESIZE[fit](edge)}/quality,q_${quality}/format,webp`),
  frame: (url, { edge, fit, natural, aspect }) => {
    // OSS stretches frames given both edges and enlarges small videos.
    const shape = natural ?? (aspect ? aspectSize(aspect, FRAME_GUESS_MAX) : null);
    const width = shape ? fitted(shape, edge, fit).width : Math.min(guessedBox(edge, fit), FRAME_GUESS_MAX);
    return ossProcess(url, `video/snapshot,t_0,f_jpg,w_${width},m_fast`);
  },
  sizeFrame: (url) => ossProcess(url, "video/snapshot,t_0,f_jpg,w_0,h_0,m_fast"),
  frameLimit: Number.POSITIVE_INFINITY,
  imageInfoUrl: (url) => ossProcess(url, "image/info"),
  readImageInfo: (body) => {
    const fields = body as Record<string, { value?: unknown } | undefined>;
    return { width: positive(fields.ImageWidth?.value), height: positive(fields.ImageHeight?.value), bytes: positive(fields.FileSize?.value) };
  },
  // Only the process parameter is cut, so the rest of the URL (signed queries included) stays byte-for-byte.
  source: (url) => {
    const match = /([?&])x-oss-process=([^&#]*)/.exec(url);
    if (!match) return null;
    const [segment, separator, process = ""] = match;
    const head = url.slice(0, match.index);
    const tail = url.slice(match.index + segment.length);
    // A leading `?` passes to the next parameter, if any.
    const source = separator === "?" && tail.startsWith("&") ? `${head}?${tail.slice(1)}` : head + tail;
    return { url: source, type: process.startsWith("video/") ? "video" : "image" };
  },
};

const CLOUDFLARE_DERIVED = /^\/cdn-cgi\/(image|media)\/[^/]+(\/.*)$/;

function cdnCgi(url: string, kind: "image" | "media", options: string): string | null {
  const { origin, pathname, search } = new URL(url);
  return pathname.startsWith("/cdn-cgi/") ? null : `${origin}/cdn-cgi/${kind}/${options}${pathname}${search}`;
}

function cloudflareBox(edge: number, fit: MediaFit, natural?: MediaSize | null, limit = Number.POSITIVE_INFINITY) {
  if (natural) return `width=${Math.min(fitted(natural, edge, fit).width, limit)}`;
  if (fit === "width") return `width=${Math.min(edge, limit)}`;
  const box = Math.min(guessedBox(edge, fit), limit);
  return `width=${box},height=${box}`;
}

const CLOUDFLARE_FRAME_MAX = 2000;

const cloudflare: Adapter = {
  fitsFrames: true,
  image: (url, edge, fit, quality, format) =>
    cdnCgi(url, "image", `${cloudflareBox(edge, fit)},fit=scale-down,quality=${quality},format=${format},onerror=redirect`),
  frame: (url, { edge, fit, natural }) =>
    cdnCgi(url, "media", `mode=frame,time=0s,${cloudflareBox(edge, fit, natural, CLOUDFLARE_FRAME_MAX)},fit=scale-down,format=jpg`),
  sizeFrame: (url) =>
    cdnCgi(url, "media", `mode=frame,time=0s,width=${CLOUDFLARE_FRAME_MAX},height=${CLOUDFLARE_FRAME_MAX},fit=scale-down,format=jpg`),
  frameLimit: CLOUDFLARE_FRAME_MAX,
  imageInfoUrl: (url) => cdnCgi(url, "image", "format=json"),
  readImageInfo: (body) => {
    const original = (body as { original?: Record<string, unknown> }).original;
    return { width: positive(original?.width), height: positive(original?.height), bytes: positive(original?.file_size) };
  },
  source: (url) => {
    const parsed = new URL(url);
    const match = CLOUDFLARE_DERIVED.exec(parsed.pathname);
    return match ? { url: `${parsed.origin}${match[2]}${parsed.search}${parsed.hash}`, type: match[1] === "media" ? "video" : "image" } : null;
  },
};

const ADAPTERS = { oss, cloudflare } as const;

function adapterFor(url: string): Adapter | null {
  const host = mediaHost(url);
  return host ? ADAPTERS[host.transform] : null;
}

const isGif = (url: string) => /\.gif$/i.test(new URL(url).pathname);

function resizedImageUrl(url: string, edge: number, fit: MediaFit, quality: number, format: ImageFormat): string | null {
  const adapter = adapterFor(url);
  // A converted GIF may lose its animation.
  return adapter && !isGif(url) ? adapter.image(url, edge, fit, quality, format) : null;
}

export function imageVariantUrl(url: string, size: MediaVariantSize, fit: MediaFit = "contain"): string | null {
  return resizedImageUrl(url, size, fit, VARIANT_QUALITY, "auto");
}

export type VideoFrameOptions = {
  fit?: MediaFit;
  natural?: MediaSize | null;
  aspect?: number | null;
};

export function videoFrameUrl(url: string, size: MediaVariantSize, options: VideoFrameOptions = {}): string | null {
  return adapterFor(url)?.frame(url, { ...options, edge: size, fit: options.fit ?? "contain" }) ?? null;
}

export function fitsVideoFrames(url: string): boolean {
  return adapterFor(url)?.fitsFrames ?? false;
}

export function variantSource(url: string): MediaSource | null {
  return adapterFor(url)?.source(url) ?? null;
}

/** How chat images are stored: what clients prepare before upload and what the server converts to. */
export const STORED_IMAGE = { maxEdge: 1984, quality: 86 } as const;

export const MODEL_IMAGE = { maxEdge: 1280, quality: 75 } as const;

export function modelImageUrl(url: string): string {
  return resizedImageUrl(url, MODEL_IMAGE.maxEdge, "contain", MODEL_IMAGE.quality, "webp") ?? url;
}

export type MediaInfo = {
  width?: number;
  height?: number;
  durationMs?: number;
  frameCount?: number;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  mimeType?: string;
  bytes?: number;
};

function positive(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0
    ? number
    : undefined;
}

function sameOriginUrl(value: string | null, origin: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === origin ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function compact(info: MediaInfo): MediaInfo {
  return Object.fromEntries(
    Object.entries(info).filter(([, value]) => value !== undefined),
  ) as MediaInfo;
}

export type MediaFacts = { width: number; height: number; durationMs?: number };

export const MEDIA_FACTS_LIMITS = { edge: 65_535, durationMs: 7 * 24 * 60 * 60 * 1000 } as const;

const within = (value: number | undefined, max: number) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= max;

export function mediaFacts(facts: Partial<MediaFacts> | null | undefined): MediaFacts | null {
  const { width, height, durationMs } = facts ?? {};
  if (!within(width, MEDIA_FACTS_LIMITS.edge) || !within(height, MEDIA_FACTS_LIMITS.edge)) return null;
  return { width: width as number, height: height as number, ...(within(durationMs, MEDIA_FACTS_LIMITS.durationMs) ? { durationMs } : {}) };
}

export function mediaFactsMetadata({ width, height, durationMs }: MediaFacts): Record<string, string> {
  return { width: String(width), height: String(height), ...(durationMs ? { duration: String(durationMs / 1000) } : {}) };
}

/** Media facts from response headers; `x-oss-meta-*` need CORS exposure in browsers. */
export function mediaInfoFromHeaders(headers: Headers, url: string): MediaInfo {
  const origin = new URL(url).origin;
  const meta = (name: string) => headers.get(`x-oss-meta-${name}`);
  const seconds = positive(meta("duration"));
  const frameCount = positive(meta("nb-frames"));
  return compact({
    width: positive(meta("width")),
    height: positive(meta("height")),
    durationMs: seconds ? Math.round(seconds * 1000) : undefined,
    frameCount: frameCount ? Math.round(frameCount) : undefined,
    firstFrameUrl: sameOriginUrl(meta("first-frame"), origin),
    lastFrameUrl: sameOriginUrl(meta("last-frame"), origin),
    mimeType: headers.get("content-type")?.split(";")[0]?.trim() || undefined,
    bytes: positive(headers.get("content-length")),
  });
}

export function mergeMediaInfo(primary: MediaInfo, fallback: MediaInfo): MediaInfo {
  return compact({ ...fallback, ...compact(primary) });
}

function hasDimensions(info: MediaInfo) {
  return info.width !== undefined && info.height !== undefined;
}

type ProbeOptions = {
  type: "image" | "video" | "audio";
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
};

async function probeHeaders(url: string, options: ProbeOptions) {
  const fetcher = options.fetch ?? globalThis.fetch;
  const response = await fetcher(url, { method: "HEAD", signal: options.signal });
  return response.ok ? mediaInfoFromHeaders(response.headers, url) : {};
}

async function probeImageInfo(url: string, options: ProbeOptions): Promise<MediaInfo> {
  const adapter = adapterFor(url);
  const infoUrl = adapter?.imageInfoUrl(url);
  if (!adapter || !infoUrl) return {};
  const fetcher = options.fetch ?? globalThis.fetch;
  const response = await fetcher(infoUrl, { signal: options.signal });
  return response.ok ? compact(adapter.readImageInfo(await response.json())) : {};
}

export async function probeMediaInfo(
  url: string,
  options: ProbeOptions,
): Promise<MediaInfo> {
  const host = mediaHost(url);
  if (!host) return {};
  let info: MediaInfo = {};
  const attempt = async (strategy: () => Promise<MediaInfo>) => {
    try {
      info = mergeMediaInfo(info, await strategy());
    } catch {
      // Best effort: keep what earlier strategies found.
    }
  };
  if (host.metaHeaders) await attempt(() => probeHeaders(url, options));
  if (options.type === "image" && !hasDimensions(info)) {
    await attempt(() => probeImageInfo(url, options));
  }
  return info;
}

function jpegSize(bytes: Uint8Array, length: number): MediaSize | null | undefined {
  if (length >= 2 && (bytes[0] !== 0xff || bytes[1] !== 0xd8)) return null;
  let index = 2;
  while (index + 9 <= length) {
    if (bytes[index] !== 0xff) return null;
    const marker = bytes[index + 1] as number;
    if (marker === 0xff) {
      index += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((bytes[index + 5] as number) << 8) | (bytes[index + 6] as number);
      const width = ((bytes[index + 7] as number) << 8) | (bytes[index + 8] as number);
      return width && height ? { width, height } : null;
    }
    index += 2 + (((bytes[index + 2] as number) << 8) | (bytes[index + 3] as number));
  }
  return length >= bytes.length ? null : undefined;
}

const FRAME_HEADER_BYTES = 64 * 1024;

export async function probeVideoFrameSize(
  url: string,
  options: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<Pick<MediaInfo, "width" | "height">> {
  const adapter = adapterFor(url);
  const frame = adapter?.sizeFrame(url);
  if (!adapter || !frame) return {};
  const fetcher = options.fetch ?? globalThis.fetch;
  const response = await fetcher(frame, {
    headers: { Range: `bytes=0-${FRAME_HEADER_BYTES - 1}` },
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const header = new Uint8Array(FRAME_HEADER_BYTES);
  let length = 0;
  let size: MediaSize | null | undefined;
  const reader = response.body?.getReader();
  while (reader && size === undefined) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, header.length - length);
    header.set(value.subarray(0, take), length);
    length += take;
    size = jpegSize(header, length);
  }
  await reader?.cancel().catch(() => undefined);
  if (!size || Math.max(size.width, size.height) >= adapter.frameLimit) return {};
  return size;
}

export async function probeMediaSize(
  url: string,
  type: "image" | "video",
  options: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {},
): Promise<MediaSize | null> {
  const info = await probeMediaInfo(url, { ...options, type });
  const { width, height } = info.width || type !== "video" ? info : await probeVideoFrameSize(url, options).catch(() => info);
  return width && height ? { width, height } : null;
}
