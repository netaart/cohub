import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { PREVIEW_RELAY_PARAM } from "@cohub/protocol/relay";
import { Hono, type Context } from "hono";
import { setCookie } from "hono/cookie";
import { fileRangeResponse } from "../lib/file-range.js";
import type { PreviewSessionPrincipal } from "../preview-sessions.js";
import type {
  resolveSpaceFileDownload,
  spaceFsJsonError,
  streamSpaceFile,
} from "../space-fs-backend.js";

const PREVIEW_SESSION_COOKIE = "__preview_session";

export type PreviewRouterDependencies = {
  previewHostnames: () => readonly string[];
  previewSessionTtlSeconds: number;
  getPreviewSessionPrincipal: (context: Context) => PreviewSessionPrincipal | null;
  hasPreviewSessionPermission: (
    principal: PreviewSessionPrincipal,
    permission: "file.view",
    spaceId: string,
  ) => boolean;
  requireValidId: (value: string | null | undefined) => boolean;
  machineSpacePreviewToken?: typeof import("../machine-preview.js").machineSpacePreviewToken;
  resolveSpaceFileDownload: typeof resolveSpaceFileDownload;
  spaceFsJsonError: typeof spaceFsJsonError;
  streamSpaceFile: typeof streamSpaceFile;
  verifyPreviewSessionToken: (token: string) => PreviewSessionPrincipal | null;
};

function normalizeNextPath(input: string | undefined, spaceId: string) {
  if (!input?.startsWith("/s/")) return null;
  let url: URL;
  try {
    url = new URL(input, "https://preview.local");
  } catch {
    return null;
  }
  if (url.origin !== "https://preview.local") return null;
  const prefix = `/s/${spaceId}/`;
  if (!url.pathname.startsWith(prefix)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function createPreviewRouter(dependencies: PreviewRouterDependencies) {
  const router = new Hono();

  function isPreviewHost(host: string | undefined) {
    const normalized = host?.split(":")[0]?.toLowerCase();
    return Boolean(
      normalized && dependencies.previewHostnames().some(
        (hostname) => normalized === hostname.trim().toLowerCase(),
      ),
    );
  }

  function previewOnly(context: Context) {
    if (isPreviewHost(context.req.header("host"))) return null;
    return context.json({ message: "not found" }, 404);
  }

  function setPreviewSessionCookie(
    context: Context,
    token: string,
    session: PreviewSessionPrincipal,
  ) {
    const remainingSeconds = Math.max(1, session.exp - Math.floor(Date.now() / 1_000));
    setCookie(context, PREVIEW_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "None",
      partitioned: true,
      path: `/s/${session.spaceId}/`,
      maxAge: Math.min(dependencies.previewSessionTtlSeconds, remainingSeconds),
    });
  }

  router.post("/__session", (context) => {
    const denied = previewOnly(context);
    if (denied) return denied;

    const token = context.req.header("authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
    const session = dependencies.verifyPreviewSessionToken(token);
    if (!session) return context.json({ message: "unauthorized" }, 401);
    if (!dependencies.hasPreviewSessionPermission(session, "file.view", session.spaceId)) {
      return context.json({ message: "forbidden" }, 403);
    }

    setPreviewSessionCookie(context, token, session);
    context.header("Cache-Control", "private, no-store");
    return context.body(null, 204);
  });

  router.get("/__session", (context) => {
    const denied = previewOnly(context);
    if (denied) return denied;

    const token = context.req.query("token") ?? "";
    const session = dependencies.verifyPreviewSessionToken(token);
    if (!session) return context.json({ message: "unauthorized" }, 401);
    const next = normalizeNextPath(context.req.query("next"), session.spaceId);
    if (!next) return context.json({ message: "invalid preview target" }, 400);

    setPreviewSessionCookie(context, token, session);
    return context.redirect(next, 302);
  });

  router.get("/s/:spaceId/*", async (context) => {
    const denied = previewOnly(context);
    if (denied) return denied;

    const spaceId = context.req.param("spaceId");
    if (!spaceId || !dependencies.requireValidId(spaceId)) {
      return context.json({ message: "space not found" }, 404);
    }

    const rawQueryToken = context.req.query("token");
    const queryToken = rawQueryToken?.trim() ?? "";
    const querySession = rawQueryToken === undefined
      ? null
      : dependencies.verifyPreviewSessionToken(queryToken);
    if (rawQueryToken !== undefined && !querySession) {
      return context.json({ message: "unauthorized" }, 401);
    }
    const session = querySession ?? dependencies.getPreviewSessionPrincipal(context);
    if (!session) return context.json({ message: "unauthorized" }, 401);
    if (session.spaceId !== spaceId) return context.json({ message: "forbidden" }, 403);
    if (!dependencies.hasPreviewSessionPermission(session, "file.view", spaceId)) {
      return context.json({ message: "forbidden" }, 403);
    }

    const rawPath = context.req.path.slice(`/s/${spaceId}/`.length);
    let path: string;
    try {
      path = decodeURIComponent(rawPath);
    } catch {
      return context.json({ message: "invalid path" }, 400);
    }
    if (querySession) setPreviewSessionCookie(context, queryToken, querySession);

    try {
      const ttl = session.exp - Math.floor(Date.now() / 1000);
      const relayToken = context.req.query(PREVIEW_RELAY_PARAM) === undefined && ttl > 0
        ? await dependencies.machineSpacePreviewToken?.(session.userUuid, spaceId, context.req.header("host") ?? "", ttl)
        : null;
      if (relayToken) {
        const url = new URL(context.req.url);
        url.searchParams.delete("token");
        url.searchParams.set(PREVIEW_RELAY_PARAM, relayToken);
        context.header("Cache-Control", "private, no-store");
        context.header("Referrer-Policy", "no-referrer");
        return context.redirect(`/m/${url.pathname.slice("/s/".length)}${url.search}`, 302);
      }
      const download = await dependencies.resolveSpaceFileDownload(spaceId, path, {
        visibility: "full",
      });
      const headers = {
        "cache-control": "no-store",
        "content-security-policy":
          "sandbox allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals",
        "x-content-type-options": "nosniff",
      };
      if (download.kind === "local") return fileRangeResponse(context, download, headers);

      const info = await dependencies.streamSpaceFile(spaceId, path, { visibility: "full" });
      return fileRangeResponse(context, {
        ...info,
        open: (start, length) => Readable.toWeb(
          createReadStream(info.target, { start, end: start + length - 1 }),
        ) as ReadableStream<Uint8Array>,
      }, headers);
    } catch (error) {
      const { status, body } = dependencies.spaceFsJsonError(error);
      return context.json(body, status as never);
    }
  });

  return router;
}
