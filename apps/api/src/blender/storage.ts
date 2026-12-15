import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { createPresignedGetObjectUrl, createPresignedPutObjectUrl } from "../object-presign.js";
import { type FileVersion, readVersion } from "./files.js";

export const MAX_OUTPUT = 2 * 1024 ** 3;
const PART = 64 * 1024 ** 2;

export class RenderStorage {
  private client: S3Client;
  constructor(private readonly settings: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string }) {
    const { endpoint, region, accessKeyId, secretAccessKey } = settings;
    if (new URL(endpoint).protocol !== "https:") throw new Error("Private HTTPS render storage required");
    this.client = new S3Client({ endpoint, region, credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED" });
  }

  private object(Key: string) {
    return { Bucket: this.settings.bucket, Key };
  }

  private async exists(key: string, bytes: number) {
    try {
      const head = await this.client.send(new HeadObjectCommand(this.object(key)));
      return head.ContentLength === bytes;
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) return false;
      throw error;
    }
  }

  async stage(root: string, space: string, files: FileVersion[], check: () => Promise<void>) {
    const manifest = [];
    for (const file of files) {
      const parts = await readVersion(root, file.path, async (handle, version) => {
        if (version.stamp !== file.stamp || version.bytes !== file.bytes) throw new Error("Source changed");
        const chunks = [];
        for (let start = 0; start < file.bytes; start += PART) {
          await check();
          const bytes = Math.min(PART, file.bytes - start);
          const data = Buffer.allocUnsafe(bytes);
          for (let offset = 0; offset < bytes;) {
            const { bytesRead } = await handle.read(data, offset, bytes - offset, start + offset);
            if (!bytesRead) throw new Error("Truncated input");
            offset += bytesRead;
          }
          const digest = createHash("sha256").update(data).digest("hex");
          const key = `blender/${space}/parts/${digest}`;
          if (!await this.exists(key, bytes)) await this.client.send(new PutObjectCommand({ ...this.object(key), Body: data }));
          chunks.push({ key, bytes, digest });
        }
        return chunks;
      });
      manifest.push({ path: file.path, parts });
    }
    return manifest.map(({ path, parts }) => ({ path, parts: parts.map(({ key, ...part }) => ({ ...part, url: this.download(key) })) }));
  }

  private download(key: string) {
    return createPresignedGetObjectUrl(this.settings, key).downloadUrl;
  }

  async issue(prefix: string, input: object) {
    const output = createPresignedPutObjectUrl(this.settings, `${prefix}/output`, undefined, undefined, undefined, { forbidOverwrite: true });
    const progress = createPresignedPutObjectUrl(this.settings, `${prefix}/progress`);
    const command = `${prefix}/manifest`;
    await this.client.send(new PutObjectCommand({ ...this.object(command), Body: JSON.stringify({ ...input, output, progress }) }));
    return this.download(command);
  }

  async progress(prefix: string): Promise<unknown> {
    try {
      const response = await this.client.send(new GetObjectCommand({ ...this.object(`${prefix}/progress`), Range: "bytes=0-1023" }));
      if (!response.Body) throw new Error("Missing progress body");
      return JSON.parse(await response.Body.transformToString());
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) return null;
      throw error;
    }
  }

  async collect(prefix: string, file: string, bytes: number, digest: string) {
    const result = await this.client.send(new GetObjectCommand({ ...this.object(`${prefix}/output`), Range: `bytes=0-${MAX_OUTPUT}` }));
    if (!result.Body || result.ContentLength !== bytes || bytes > MAX_OUTPUT) throw new Error("Invalid render size");
    const hash = createHash("sha256");
    await pipeline(result.Body.transformToWebStream(), async function* (stream) {
      for await (const chunk of stream) {
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(file, { flags: "wx", mode: 0o644 }));
    const info = await stat(file);
    if (info.size !== bytes || digest !== hash.digest("hex")) throw new Error("Render checksum mismatch");
    return info;
  }

  async clear(prefix: string) {
    await Promise.all(["manifest", "progress", "output"].map((name) => this.client.send(new DeleteObjectCommand(this.object(`${prefix}/${name}`)))));
  }
}
