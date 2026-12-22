import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, stat, lstat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import { SANDBOXD_VERSION } from "../binary-pins.js";

export { SANDBOXD_VERSION };

const BINARY_NAME = "cohub-sandboxd";
const binaryName = (goos: string) => goos === "windows" ? `${BINARY_NAME}.exe` : BINARY_NAME;

// Public CDN prefix hosting the release archives (the repo is private, so the
// GitHub Release assets are not publicly downloadable). Overridable for staging
// or self-hosting.
const cdnBaseUrl = (): string =>
  (process.env.COHUB_SANDBOXD_CDN_BASE_URL?.trim() || "https://public.cohub.live/sandboxd").replace(/\/+$/, "");

const DOWNLOAD_TIMEOUT_MS = 120_000;
const LOCK_STALE_MS = 5 * 60 * 1000;

// Map Node's platform/arch to the Go GOOS/GOARCH used in release asset names.
const GOOS_BY_PLATFORM: Record<string, string> = { darwin: "darwin", linux: "linux", win32: "windows" };
const GOARCH_BY_ARCH: Record<string, string> = { x64: "amd64", arm64: "arm64" };

export class SandboxdDownloadError extends Error {
  override name = "SandboxdDownloadError";
}

type Target = { goos: string; goarch: string };

const resolveTarget = (): Target => {
  const goos = GOOS_BY_PLATFORM[process.platform];
  const goarch = GOARCH_BY_ARCH[process.arch];
  if (!goos || !goarch) {
    throw new SandboxdDownloadError(
      `Unsupported platform ${process.platform}/${process.arch}. Set COHUB_SANDBOXD_BIN to a locally built binary.`,
    );
  }
  return { goos, goarch };
};

const cacheRoot = (): string => join(homedir(), ".cache", "cohub", "sandboxd");
const cacheDir = (version: string): string => join(cacheRoot(), version);
/** Whether the CLI downloaded this binary, rather than the user pointing at their own. */
export const isDownloadedSandboxd = (path: string): boolean => path.startsWith(`${cacheRoot()}${sep}`);
const cachedBinaryPath = (version: string, target: Target): string => join(cacheDir(version), binaryName(target.goos));
const archiveName = (version: string, target: Target): string =>
  `${BINARY_NAME}_${version}_${target.goos}_${target.goarch}.tar.gz`;

const isExecutableFile = async (path: string): Promise<boolean> => {
  const info = await lstat(path).catch(() => null);
  return Boolean(info?.isFile());
};

const isSafeArchiveFile = async (path: string): Promise<boolean> => {
  const info = await lstat(path).catch(() => null);
  return Boolean(info?.isFile() && info.nlink === 1);
};

const sha256File = async (path: string): Promise<string> => {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
};

// Run `fn` under a single AbortController whose timeout spans the entire body
// read (not just the response headers), and normalize any network / timeout
// failure into a user-readable SandboxdDownloadError.
const withTimeout = async <T>(what: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    return await fn(controller.signal);
  } catch (err) {
    if (err instanceof SandboxdDownloadError) throw err;
    if (controller.signal.aborted) {
      throw new SandboxdDownloadError(`${what} timed out after ${DOWNLOAD_TIMEOUT_MS / 1000}s`);
    }
    throw new SandboxdDownloadError(`${what} failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
};

// Download a URL straight to disk. The timeout covers the full stream, so a
// stalled body can never hang indefinitely.
const downloadToFile = (url: string, accept: string, destPath: string): Promise<void> =>
  withTimeout(`Download of ${url}`, async (signal) => {
    const response = await fetch(url, { signal, headers: { accept } });
    if (!response.ok) throw new SandboxdDownloadError(`Download failed (${response.status}) for ${url}`);
    if (!response.body) throw new SandboxdDownloadError(`Empty response body for ${url}`);
    // Cast: Node's web-stream typings diverge from the DOM lib bundled by tsc.
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(destPath));
  });

// Fetch a small text resource (the checksum manifest) under the same timeout.
const fetchText = (url: string, accept: string): Promise<string> =>
  withTimeout(`Download of ${url}`, async (signal) => {
    const response = await fetch(url, { signal, headers: { accept } });
    if (!response.ok) throw new SandboxdDownloadError(`Download failed (${response.status}) for ${url}`);
    return (await response.text()).trim();
  });

// Every published release ships the binary alongside its LICENSE and NOTICE.
export function validSandboxdArchiveEntries(entries: string[], goos: string): boolean {
  const expected = [binaryName(goos), "LICENSE", "NOTICE"];
  return (
    entries.length === expected.length &&
    expected.every((entry) => entries.includes(entry))
  );
}

// Git for Windows puts GNU tar on PATH, which treats `C:\...` as a remote host.
// Use the system bsdtar (Windows 10+) instead.
const tarCommand = (): string => {
  if (process.platform !== "win32") return "tar";
  if (!process.env.SystemRoot) throw new SandboxdDownloadError("SystemRoot is not set; cannot locate tar.exe");
  return join(process.env.SystemRoot, "System32", "tar.exe");
};

// Reject unexpected paths before extracting the checksum-verified release.
const listTarGz = (archivePath: string, verbose = false): Promise<string[]> =>
  new Promise((res, rej) => {
    const child = spawn(tarCommand(), [verbose ? "-tvzf" : "-tzf", archivePath], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", rej);
    child.on("close", (code) =>
      code === 0
        ? res(stdout.split("\n").map((line) => line.trim()).filter(Boolean))
        : rej(new SandboxdDownloadError(`tar listing failed: ${stderr.trim() || `exit ${code}`}`)),
    );
  });

export async function validateSandboxdArchive(archivePath: string, goos: string): Promise<string[]> {
  const entries = await listTarGz(archivePath);
  if (!validSandboxdArchiveEntries(entries, goos)) {
    throw new SandboxdDownloadError(`Unexpected sandbox archive contents: ${entries.join(", ") || "(empty)"}`);
  }
  const details = await listTarGz(archivePath, true);
  if (details.length !== entries.length || details.some((line) => !line.startsWith("-") || /(?: link to | -> | == )/.test(line))) {
    throw new SandboxdDownloadError("Sandbox archive must contain only regular files");
  }
  return entries;
}

// Extract the verified `.tar.gz` using the system tar (universally present on
// macOS and Linux), keeping the CLI free of native archive dependencies.
const extractTarGz = (archivePath: string, cwd: string): Promise<void> =>
  new Promise((res, rej) => {
    const child = spawn(tarCommand(), ["-xzf", archivePath, "-C", cwd], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", rej);
    child.on("close", (code) =>
      code === 0 ? res() : rej(new SandboxdDownloadError(`tar extraction failed: ${stderr.trim() || `exit ${code}`}`)),
    );
  });

// Cross-process lock via atomic mkdir, mirroring the CLI self-update lock so two
// concurrent `runtime up` invocations don't download the same archive twice.
const withLock = async <T>(version: string, fn: () => Promise<T>): Promise<T> => {
  const lockPath = join(cacheDir(version), ".download.lock");
  await mkdir(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 600; attempt += 1) {
    try {
      await mkdir(lockPath);
      try {
        return await fn();
      } finally {
        await rm(lockPath, { recursive: true, force: true });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const info = await stat(lockPath).catch(() => null);
      if (info && Date.now() - info.mtimeMs > LOCK_STALE_MS) {
        await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
        continue;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new SandboxdDownloadError("Timed out waiting for the sandboxd download lock");
};

const downloadAndVerify = async (version: string, target: Target): Promise<string> => {
  const name = archiveName(version, target);
  const archiveUrl = `${cdnBaseUrl()}/${version}/${name}`;
  const checksumUrl = `${archiveUrl}.sha256`;

  const tempDir = await mkdtemp(join(tmpdir(), "cohub-sandboxd-"));
  try {
    const archivePath = join(tempDir, name);

    // Fetch archive to disk (timeout covers the full body stream).
    await downloadToFile(archiveUrl, "application/gzip", archivePath);

    // Fetch and verify checksum. The .sha256 file is `<hash>  <filename>`.
    const checksumText = await fetchText(checksumUrl, "text/plain");
    const expected = checksumText.split(/\s+/)[0]?.toLowerCase();
    if (!expected || !/^[0-9a-f]{64}$/.test(expected)) {
      throw new SandboxdDownloadError(`Invalid checksum manifest for ${name}`);
    }
    const actual = (await sha256File(archivePath)).toLowerCase();
    if (actual !== expected) {
      throw new SandboxdDownloadError(`Checksum mismatch for ${name} (expected ${expected}, got ${actual})`);
    }

    const entries = await validateSandboxdArchive(archivePath, target.goos);
    await extractTarGz(archivePath, tempDir);
    for (const entry of entries) {
      if (!(await isSafeArchiveFile(join(tempDir, entry)))) {
        throw new SandboxdDownloadError(`Unsafe sandbox archive entry: ${entry}`);
      }
    }
    const extractedBinary = join(tempDir, binaryName(target.goos));
    if (!(await isSafeArchiveFile(extractedBinary))) {
      throw new SandboxdDownloadError(`Archive ${name} did not contain ${binaryName(target.goos)}`);
    }

    // Atomically move into the version cache (fall back to copy across devices).
    const dest = cachedBinaryPath(version, target);
    await mkdir(dirname(dest), { recursive: true });
    await rename(extractedBinary, dest).catch(async (err) => {
      if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
      await copyFile(extractedBinary, dest);
    });
    await chmod(dest, 0o755);
    return dest;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
};

export type EnsureSandboxdOptions = {
  version?: string;
  onStatus?: (message: string) => void;
};

// Resolve a runnable sandboxd binary path, downloading (once, cached) if needed.
// COHUB_SANDBOXD_BIN always takes precedence for local development and offline use.
export const ensureSandboxdBinary = async (options: EnsureSandboxdOptions = {}): Promise<string> => {
  const override = process.env.COHUB_SANDBOXD_BIN?.trim();
  if (override) {
    if (!(await isExecutableFile(override))) {
      throw new SandboxdDownloadError(`COHUB_SANDBOXD_BIN=${override} is not a file`);
    }
    return override;
  }

  const version = options.version?.trim() || SANDBOXD_VERSION;
  const target = resolveTarget();
  const cached = cachedBinaryPath(version, target);
  if (await isExecutableFile(cached)) return cached;

  return withLock(version, async () => {
    // Re-check inside the lock: another process may have finished downloading.
    if (await isExecutableFile(cached)) return cached;
    options.onStatus?.(`Downloading sandbox runtime ${version} (${target.goos}/${target.goarch})`);
    const path = await downloadAndVerify(version, target);
    options.onStatus?.("Sandbox runtime ready");
    return path;
  });
};
